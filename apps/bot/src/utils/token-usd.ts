import { PriceService, TOKEN_MINTS } from 'fattips-solana';

const PRICE_CACHE_TTL_MS = 60_000;
const PRICE_TIMEOUT_MS = 4_000;

export const TOKEN_SYMBOLS: Record<string, string> = {
  [TOKEN_MINTS.SOL]: 'SOL',
  [TOKEN_MINTS.USDC]: 'USDC',
  [TOKEN_MINTS.USDT]: 'USDT',
};

let priceService: PriceService | null = null;
const priceCache = new Map<string, { price: number; fetchedAt: number }>();

function getPriceService(): PriceService {
  if (!priceService) {
    priceService = new PriceService(process.env.JUPITER_API_URL, process.env.JUPITER_API_KEY);
  }
  return priceService;
}

export function getTokenSymbol(mint: string): string {
  return TOKEN_SYMBOLS[mint] ?? `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

/**
 * Current USD price for a token mint. Stablecoins are treated as $1 so a
 * Jupiter outage never hides a total; everything else is cached briefly.
 */
export async function getUsdPrice(mint: string): Promise<number | null> {
  if (!TOKEN_SYMBOLS[mint]) return null;
  if (mint === TOKEN_MINTS.USDC || mint === TOKEN_MINTS.USDT) return 1;

  const cached = priceCache.get(mint);
  if (cached && Date.now() - cached.fetchedAt < PRICE_CACHE_TTL_MS) {
    return cached.price;
  }

  const tokenPrice = await Promise.race([
    getPriceService().getTokenPrice(mint),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), PRICE_TIMEOUT_MS).unref()),
  ]);
  if (!tokenPrice || tokenPrice.price <= 0) return null;

  priceCache.set(mint, { price: tokenPrice.price, fetchedAt: Date.now() });
  return tokenPrice.price;
}

export async function estimateUsdValue(mint: string, amount: number): Promise<number | null> {
  const price = await getUsdPrice(mint);
  if (price === null) return null;
  return amount * price;
}

/**
 * Format a USD estimate for display, e.g. `~$12.34` or `~<$0.01`.
 * Returns null when no estimate is available.
 */
export function formatUsdEstimate(usdValue: number | null): string | null {
  if (usdValue === null) return null;
  if (usdValue > 0 && usdValue < 0.01) return '~<$0.01';
  return `~$${usdValue.toFixed(2)}`;
}
