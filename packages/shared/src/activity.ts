import IORedis from 'ioredis';

const redisHost = process.env.REDIS_HOST || 'redis';
const redisPort = parseInt(process.env.REDIS_PORT || '6379');

/**
 * Redis-based activity tracking service
 * Shares activity data between bot and API via Redis
 */
export class RedisActivityService {
  private redis: IORedis;
  private readonly KEY_PREFIX = 'activity:channel:';
  private readonly USER_KEY_PREFIX = 'activity:user:';
  private readonly DEFAULT_EXPIRY = 60 * 60; // 1 hour in seconds

  constructor() {
    this.redis = new IORedis({
      host: redisHost,
      port: redisPort,
      retryStrategy: (times: number) => Math.min(times * 100, 3000),
    });

    this.redis.on('error', (err: Error) => {
      console.error('Redis activity service error:', err.message);
    });
  }

  /**
   * Record a user's activity in a channel
   * Uses Redis sorted set with timestamp as score for efficient time-based queries
   */
  async recordActivity(userId: string, channelId: string, messageId?: string): Promise<void> {
    const key = `${this.KEY_PREFIX}${channelId}`;
    const timestamp = Date.now();

    try {
      // Add user to sorted set with timestamp as score
      await this.redis.zadd(key, timestamp, userId);
      // Set expiry on the key to auto-cleanup old data
      await this.redis.expire(key, this.DEFAULT_EXPIRY);

      if (messageId) {
        // Store each qualifying message so counts can be windowed accurately
        const userKey = this.userKey(channelId, userId);
        const cutoff = timestamp - this.DEFAULT_EXPIRY * 1000;
        await this.redis
          .multi()
          .zadd(userKey, timestamp, messageId)
          .zremrangebyscore(userKey, '-inf', cutoff)
          .expire(userKey, this.DEFAULT_EXPIRY)
          .exec();
      }
    } catch (error) {
      console.error('Error recording activity to Redis:', error);
    }
  }

  /**
   * Get users active in the last X minutes
   * Returns user IDs sorted by most recent activity first
   */
  async getActiveUsers(channelId: string, minutes: number = 15): Promise<string[]> {
    const key = `${this.KEY_PREFIX}${channelId}`;
    const cutoff = Date.now() - minutes * 60 * 1000;

    try {
      // Get all users with score (timestamp) >= cutoff
      // Sorted set returns by score ascending, so we reverse for most recent first
      const users = await this.redis.zrevrangebyscore(key, '+inf', cutoff);
      return users;
    } catch (error) {
      console.error('Error getting active users from Redis:', error);
      return [];
    }
  }

  /**
   * Get qualifying message counts per active user in the last X minutes.
   * Users recorded before per-message tracking count as one message.
   */
  async getActivityCounts(channelId: string, minutes: number = 15): Promise<Map<string, number>> {
    const activeUsers = await this.getActiveUsers(channelId, minutes);
    const counts = new Map<string, number>();
    if (activeUsers.length === 0) return counts;

    const cutoff = Date.now() - minutes * 60 * 1000;

    try {
      const pipeline = this.redis.pipeline();
      for (const userId of activeUsers) {
        pipeline.zcount(this.userKey(channelId, userId), cutoff, '+inf');
      }
      const results = await pipeline.exec();

      activeUsers.forEach((userId, index) => {
        const result = results?.[index];
        const count = result && result[0] === null ? Number(result[1]) : 0;
        counts.set(userId, count > 0 ? count : 1);
      });
    } catch (error) {
      console.error('Error getting activity counts from Redis:', error);
      // Still return the active users rather than dropping them
      for (const userId of activeUsers) counts.set(userId, 1);
    }

    return counts;
  }

  private userKey(channelId: string, userId: string): string {
    return `${this.USER_KEY_PREFIX}${channelId}:${userId}`;
  }

  /**
   * Get activity count for a channel
   */
  async getActivityCount(channelId: string, minutes: number = 15): Promise<number> {
    const key = `${this.KEY_PREFIX}${channelId}`;
    const cutoff = Date.now() - minutes * 60 * 1000;

    try {
      return await this.redis.zcount(key, cutoff, '+inf');
    } catch (error) {
      console.error('Error getting activity count from Redis:', error);
      return 0;
    }
  }

  /**
   * Clean up old entries manually (Redis expiry handles most cleanup)
   */
  async cleanup(maxAgeMinutes: number = 60): Promise<void> {
    const cutoff = Date.now() - maxAgeMinutes * 60 * 1000;
    const pattern = `${this.KEY_PREFIX}*`;

    try {
      const keys = await this.redis.keys(pattern);
      for (const key of keys) {
        await this.redis.zremrangebyscore(key, '-inf', cutoff);
      }
    } catch (error) {
      console.error('Error cleaning up activity data:', error);
    }
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

// Singleton instance
export const redisActivityService = new RedisActivityService();
