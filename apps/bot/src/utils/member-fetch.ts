import { Collection, Guild, GuildMember } from 'discord.js';

const FETCH_CHUNK_SIZE = 100;

/**
 * Fetch guild members by ID in chunks (Discord caps member fetches at 100).
 * Failed chunks are skipped; callers treat missing members as ineligible.
 */
export async function fetchMembersByIds(
  guild: Guild,
  userIds: string[]
): Promise<Collection<string, GuildMember>> {
  const members = new Collection<string, GuildMember>();

  for (let i = 0; i < userIds.length; i += FETCH_CHUNK_SIZE) {
    const chunk = userIds.slice(i, i + FETCH_CHUNK_SIZE);
    try {
      const fetched = await guild.members.fetch({ user: chunk, limit: FETCH_CHUNK_SIZE });
      fetched.forEach((member, id) => members.set(id, member));
    } catch {
      // Skip this chunk; the caller filters out members it could not resolve
    }
  }

  return members;
}
