// Placeholder for shared utilities
export const TOKEN_MINTS = {
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
};

export function formatAmount(amount: number, decimals: number = 9): string {
  return (amount / Math.pow(10, decimals)).toFixed(decimals);
}

// Export Solana constants
export * from './constants/solana';

// Export shared activity constants
export * from './constants/activity';

// Export Redis pub/sub
export { redisPubSub, REDIS_CHANNELS } from './redis';

// Export Redis-based activity service
export { redisActivityService, RedisActivityService } from './activity';

// Export AirdropPoolService
export { AirdropPoolService } from './airdrop-pool';
