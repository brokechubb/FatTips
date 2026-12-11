import { redisActivityService } from 'fattips-shared';

interface MemoryActivity {
  lastActive: number;
  timestamps: number[];
}

export class ActivityService {
  // Fallback in-memory cache for when Redis is unavailable
  private memoryCache: Map<string, Map<string, MemoryActivity>> = new Map();

  /**
   * Record a user's activity in a channel
   * Writes to both Redis (primary) and memory cache (fallback)
   */
  async recordActivity(userId: string, channelId: string, messageId?: string): Promise<void> {
    const now = Date.now();
    if (!this.memoryCache.has(channelId)) {
      this.memoryCache.set(channelId, new Map());
    }
    const channelMap = this.memoryCache.get(channelId)!;
    const entry = channelMap.get(userId) ?? { lastActive: now, timestamps: [] };
    entry.lastActive = now;
    entry.timestamps.push(now);
    channelMap.set(userId, entry);

    // Try to write to Redis for cross-instance sharing
    try {
      await redisActivityService.recordActivity(userId, channelId, messageId);
    } catch {
      console.warn('Redis activity write failed, using memory cache only');
    }
  }

  /**
   * Get users active in the last X minutes
   * Tries Redis first, falls back to memory cache
   */
  async getActiveUsers(channelId: string, minutes: number = 15): Promise<string[]> {
    // Try Redis first for cross-instance data
    try {
      const redisUsers = await redisActivityService.getActiveUsers(channelId, minutes);
      if (redisUsers.length > 0) {
        return redisUsers;
      }
    } catch {
      console.warn('Redis activity read failed, using memory cache');
    }

    const cutoff = Date.now() - minutes * 60 * 1000;
    const channelMap = this.memoryCache.get(channelId);
    if (!channelMap) return [];

    return [...channelMap.entries()]
      .filter(([, entry]) => entry.lastActive >= cutoff)
      .map(([userId]) => userId);
  }

  /**
   * Get active users with their qualifying message counts in the window.
   * Counts weight rain winner selection toward genuinely active chatters.
   */
  async getActiveChatters(
    channelId: string,
    minutes: number = 15
  ): Promise<Array<{ userId: string; messageCount: number }>> {
    try {
      const counts = await redisActivityService.getActivityCounts(channelId, minutes);
      if (counts.size > 0) {
        return [...counts.entries()].map(([userId, messageCount]) => ({ userId, messageCount }));
      }
    } catch {
      console.warn('Redis activity count read failed, using memory cache');
    }

    const cutoff = Date.now() - minutes * 60 * 1000;
    const channelMap = this.memoryCache.get(channelId);
    if (!channelMap) return [];

    return [...channelMap.entries()]
      .map(([userId, entry]) => ({
        userId,
        messageCount: entry.timestamps.filter((timestamp) => timestamp >= cutoff).length,
      }))
      .filter((entry) => entry.messageCount > 0);
  }

  /**
   * Cleanup old entries (primarily for memory cache)
   */
  async cleanup(): Promise<void> {
    const cutoff = Date.now() - 60 * 60 * 1000; // Keep 1 hour

    for (const [channelId, userMap] of this.memoryCache.entries()) {
      for (const [userId, entry] of userMap.entries()) {
        entry.timestamps = entry.timestamps.filter((timestamp) => timestamp >= cutoff);
        if (entry.timestamps.length === 0) {
          userMap.delete(userId);
        } else {
          entry.lastActive = entry.timestamps[entry.timestamps.length - 1];
        }
      }
      if (userMap.size === 0) {
        this.memoryCache.delete(channelId);
      }
    }

    // Also cleanup Redis
    try {
      await redisActivityService.cleanup(60);
    } catch (error) {
      console.warn('Redis cleanup failed:', error);
    }
  }
}

export const activityService = new ActivityService();

// Start periodic cleanup (every 5 minutes)
setInterval(() => activityService.cleanup(), 5 * 60 * 1000);
