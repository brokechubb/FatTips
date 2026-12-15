import { Guild, GuildMember } from 'discord.js';
import { prisma } from 'fattips-database';
import { RAIN_ACTIVITY_WINDOW_MINUTES } from 'fattips-shared';
import { activityService } from './activity';
import { getGateSettings } from './guild-gate';
import { fetchMembersByIds } from '../utils/member-fetch';
import { logger } from '../utils/logger';

/**
 * "Who is active?" reports.
 *
 * Mirrors rain eligibility exactly: channel scope uses the same activity
 * window and message filter that channel rain draws from, voice scope uses
 * the members of your voice channels, and both apply the per-guild rain role
 * gate. The caller is included when active and marked as the viewer; rain
 * itself never targets the person who runs it.
 */

export interface ActiveUser {
  userId: string;
  displayName: string;
  hasWallet: boolean;
  /** True for the member who ran /active. */
  isViewer: boolean;
}

export interface ActiveGroup {
  label: string;
  eligible: ActiveUser[];
  /** Active humans hidden from the list because they lack the rain gate role. */
  ineligibleCount: number;
}

export interface ActiveReport {
  scope: 'channel' | 'voice';
  /** Text channel name for channel scope, null for voice scope. */
  channelName: string | null;
  groups: ActiveGroup[];
  windowMinutes: number;
  rainEnabled: boolean;
  gateRoleId: string | null;
  totalEligible: number;
  totalIneligible: number;
}

/** Look up which of these users already have a FatTips wallet. */
async function loadWalletIds(userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();

  try {
    const users = await prisma.user.findMany({
      where: { discordId: { in: userIds } },
      select: { discordId: true },
    });
    return new Set(users.map((user) => user.discordId));
  } catch (error) {
    logger.warn('Failed to load wallet status for active users:', error);
    return new Set();
  }
}

function passesGate(member: GuildMember, gateRoleId: string | null): boolean {
  return !gateRoleId || member.roles.cache.has(gateRoleId);
}

function toActiveUser(member: GuildMember, walletIds: Set<string>, viewerId: string): ActiveUser {
  return {
    userId: member.id,
    displayName: member.displayName,
    hasWallet: walletIds.has(member.id),
    isViewer: member.id === viewerId,
  };
}

/** Split resolved members into eligible users and gate-hidden members. */
async function buildGroup(
  label: string,
  members: GuildMember[],
  gateRoleId: string | null,
  viewerId: string
): Promise<ActiveGroup> {
  const eligibleMembers: GuildMember[] = [];
  let ineligibleCount = 0;

  for (const member of members) {
    if (passesGate(member, gateRoleId)) {
      eligibleMembers.push(member);
    } else {
      ineligibleCount++;
    }
  }

  const walletIds = await loadWalletIds(eligibleMembers.map((member) => member.id));
  const eligible = eligibleMembers
    .map((member) => toActiveUser(member, walletIds, viewerId))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  return { label, eligible, ineligibleCount };
}

function summarize(groups: ActiveGroup[]): Pick<ActiveReport, 'totalEligible' | 'totalIneligible'> {
  return {
    totalEligible: groups.reduce((sum, group) => sum + group.eligible.length, 0),
    totalIneligible: groups.reduce((sum, group) => sum + group.ineligibleCount, 0),
  };
}

/** Who has been chatting in this channel within the rain activity window. */
export async function buildChannelActiveReport(
  guild: Guild,
  channelId: string,
  channelName: string,
  viewerId: string
): Promise<ActiveReport> {
  const settings = await getGateSettings(guild.id);
  const activeIds = await activityService.getActiveUsers(channelId, RAIN_ACTIVITY_WINDOW_MINUTES);

  const members = await fetchMembersByIds(guild, activeIds);
  const humans: GuildMember[] = [];

  for (const id of activeIds) {
    const member = members.get(id);
    if (!member || member.user.bot) continue;
    humans.push(member);
  }

  const group = await buildGroup(`#${channelName}`, humans, settings.rainRoleId, viewerId);
  const groups = group.eligible.length > 0 || group.ineligibleCount > 0 ? [group] : [];

  return {
    scope: 'channel',
    channelName,
    groups,
    windowMinutes: RAIN_ACTIVITY_WINDOW_MINUTES,
    rainEnabled: settings.rainEnabled,
    gateRoleId: settings.rainRoleId,
    ...summarize(groups),
  };
}

/** Who is sitting in voice channels right now, grouped by channel. */
export async function buildVoiceActiveReport(
  guild: Guild,
  viewerId: string
): Promise<ActiveReport> {
  const settings = await getGateSettings(guild.id);

  // Gather voice states per channel first so members are fetched in one pass.
  const statesByChannel = new Map<string, string[]>();
  for (const [userId, state] of guild.voiceStates.cache) {
    if (!state.channelId) continue;
    const userIds = statesByChannel.get(state.channelId) ?? [];
    userIds.push(userId);
    statesByChannel.set(state.channelId, userIds);
  }

  const allUserIds = [...statesByChannel.values()].flat();
  const members = await fetchMembersByIds(guild, allUserIds);

  const groups: ActiveGroup[] = [];

  for (const [channelId, userIds] of statesByChannel) {
    const humans: GuildMember[] = [];
    for (const id of userIds) {
      const member = members.get(id);
      if (!member || member.user.bot) continue;
      humans.push(member);
    }
    if (humans.length === 0) continue;

    const channel =
      guild.channels.cache.get(channelId) ??
      (await guild.channels.fetch(channelId).catch(() => null));
    const label = channel?.name ?? 'Voice channel';

    const group = await buildGroup(label, humans, settings.rainRoleId, viewerId);
    if (group.eligible.length > 0 || group.ineligibleCount > 0) groups.push(group);
  }

  groups.sort((a, b) => a.label.localeCompare(b.label));

  return {
    scope: 'voice',
    channelName: null,
    groups,
    windowMinutes: RAIN_ACTIVITY_WINDOW_MINUTES,
    rainEnabled: settings.rainEnabled,
    gateRoleId: settings.rainRoleId,
    ...summarize(groups),
  };
}
