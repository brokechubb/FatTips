import { EmbedBuilder } from 'discord.js';
import { ActiveReport } from '../services/active-users';

/** Keep the listing readable; Discord embed descriptions cap at 4096 chars. */
const MAX_LISTED_USERS = 50;

export function buildActiveEmbed(report: ActiveReport, prefix: string): EmbedBuilder {
  const isVoice = report.scope === 'voice';

  const embed = new EmbedBuilder()
    .setColor(report.totalEligible > 0 ? 0x00aaff : 0xffaa00)
    .setTitle(
      isVoice
        ? '🌧️ Who Is Active — Voice'
        : `🌧️ Who Is Active — #${report.channelName ?? 'channel'}`
    );

  const lines: string[] = [];

  if (report.totalEligible === 0) {
    lines.push(
      isVoice
        ? 'Nobody else is in voice right now.'
        : `Nobody has chatted here in the last ${report.windowMinutes} minutes.`
    );
    lines.push(
      isVoice
        ? 'Join a voice channel and everyone in it shows up here.'
        : `Activity counts for ${report.windowMinutes} minutes and needs at least two words — "gg" or a lone emoji doesn't count.`
    );
  } else {
    lines.push(
      isVoice
        ? `**${report.totalEligible}** ${
            report.totalEligible === 1 ? 'person' : 'people'
          } in voice:`
        : `**${report.totalEligible}** ${
            report.totalEligible === 1 ? 'person' : 'people'
          } active here (last ${report.windowMinutes} min):`
    );

    let listed = 0;
    let unlisted = 0;

    for (const group of report.groups) {
      if (group.eligible.length === 0) continue;

      const remainingSlots = MAX_LISTED_USERS - listed;
      if (remainingSlots <= 0) {
        unlisted += group.eligible.length;
        continue;
      }

      const shown = group.eligible.slice(0, remainingSlots);
      unlisted += group.eligible.length - shown.length;
      listed += shown.length;

      const mentions = shown
        .map((user) => `<@${user.userId}>${user.isViewer ? ' (you)' : ''}`)
        .join(' ');
      lines.push(isVoice ? `**${group.label}**\n${mentions}` : mentions);
    }

    if (unlisted > 0) lines.push(`…and **${unlisted}** more`);
  }

  embed.setDescription(lines.join('\n\n'));

  const withoutWallet = report.groups
    .flatMap((group) => group.eligible)
    .filter((user) => !user.hasWallet).length;
  if (withoutWallet > 0) {
    embed.addFields({
      name: '🆕 No wallet yet',
      value: `${withoutWallet} ${
        withoutWallet === 1 ? 'member gets' : 'members get'
      } a wallet automatically on their first rain.`,
      inline: true,
    });
  }

  if (report.gateRoleId) {
    embed.addFields({
      name: '🔒 Rain role',
      value:
        `Only <@&${report.gateRoleId}> can receive rain.` +
        (report.totalIneligible > 0
          ? ` ${report.totalIneligible} active ${
              report.totalIneligible === 1 ? 'member is' : 'members are'
            } hidden by the gate.`
          : ''),
      inline: true,
    });
  }

  if (report.rainEnabled) {
    embed.addFields({
      name: '🌧️ Rain them',
      value:
        `\`${prefix}rain $5 for 3\` — split $5 across 3 random winners\n` +
        `\`${prefix}rain vc $5 for 3\` — rain on your voice channel`,
    });
  } else {
    embed.addFields({
      name: '⛔ Rain disabled',
      value: 'An admin disabled rain in this server.',
    });
  }

  embed.setFooter({ text: 'Rain never targets the person who runs it.' });

  return embed;
}
