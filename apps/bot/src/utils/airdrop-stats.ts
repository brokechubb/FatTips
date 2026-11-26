import { prisma } from 'fattips-database';
import { TOKEN_MINTS } from 'fattips-shared';
import { estimateUsdValue, formatUsdEstimate, getTokenSymbol } from './token-usd';

const TOKEN_ORDER = [TOKEN_MINTS.SOL, TOKEN_MINTS.USDC, TOKEN_MINTS.USDT];

/**
 * Format a token amount for display: trim trailing zeros instead of always
 * padding to a fixed number of decimals.
 */
export function formatTokenTotalAmount(amount: number): string {
  if (amount >= 1) {
    return amount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (amount >= 0.0001) return amount.toLocaleString('en-US', { maximumFractionDigits: 6 });
  return amount.toExponential(2);
}

export interface TokenTotal {
  mint: string;
  symbol: string;
  amount: number;
  /** Current-price USD estimate, or null when no price is available. */
  usdValue: number | null;
}

export interface AirdropTotals {
  /** Number of airdrops created (settled) or won (claims). */
  count: number;
  /** Amounts grouped by token mint; empty when nothing has been paid out. */
  totals: TokenTotal[];
}

async function buildTotals(
  count: number,
  amountsByMint: Map<string, number>
): Promise<AirdropTotals> {
  const entries = [...amountsByMint.entries()].filter(([, amount]) => amount > 0);

  const totals = await Promise.all(
    entries.map(async ([mint, amount]) => ({
      mint,
      symbol: getTokenSymbol(mint),
      amount,
      usdValue: await estimateUsdValue(mint, amount),
    }))
  );

  totals.sort((a, b) => {
    const aIndex = TOKEN_ORDER.indexOf(a.mint);
    const bIndex = TOKEN_ORDER.indexOf(b.mint);
    return (
      (aIndex === -1 ? TOKEN_ORDER.length : aIndex) - (bIndex === -1 ? TOKEN_ORDER.length : bIndex)
    );
  });

  return { count, totals };
}

function addAmount(amounts: Map<string, number>, mint: string, amount: number): void {
  if (!Number.isFinite(amount) || amount === 0) return;
  amounts.set(mint, (amounts.get(mint) ?? 0) + amount);
}

/**
 * Airdrops created by the user that completed and actually distributed funds,
 * with the amounts grouped by token.
 *
 * RECLAIMED is included because it only means the leftover funds were reclaimed
 * after settlement — `amountClaimed` still holds what was paid to winners.
 */
export async function getAirdropCreatedTotals(creatorId: string): Promise<AirdropTotals> {
  const airdrops = await prisma.airdrop.findMany({
    where: { creatorId, status: { in: ['SETTLED', 'RECLAIMED'] } },
    select: { amountClaimed: true, tokenMint: true },
  });

  const amounts = new Map<string, number>();
  for (const airdrop of airdrops) {
    addAmount(amounts, airdrop.tokenMint, Number(airdrop.amountClaimed));
  }

  return buildTotals(airdrops.length, amounts);
}

/**
 * Airdrop winnings for a user grouped by token.
 *
 * Only TRANSFERRED participants count as wins: PENDING rows are claims that
 * lost an oversubscribed draw, are still active, or belong to a failed airdrop.
 * Tokens are kept separate because a raw sum across SOL/USDC/USDT would mix
 * units.
 */
export async function getAirdropWinnings(userId: string): Promise<AirdropTotals> {
  const participations = await prisma.airdropParticipant.findMany({
    where: { userId, status: 'TRANSFERRED' },
    select: {
      shareAmount: true,
      airdrop: { select: { tokenMint: true } },
    },
  });

  const amounts = new Map<string, number>();
  for (const participation of participations) {
    addAmount(amounts, participation.airdrop.tokenMint, Number(participation.shareAmount));
  }

  return buildTotals(participations.length, amounts);
}

/**
 * Render raw token totals as `18.86 SOL` / `18.86 SOL · 20 USDC`, without USD.
 * Used by leaderboards, where a single token is the common case.
 */
export function formatTokenAmountBreakdown(amountsByMint: Map<string, number>): string {
  return [...amountsByMint.entries()]
    .filter(([, amount]) => amount > 0)
    .sort(([aMint], [bMint]) => {
      const aIndex = TOKEN_ORDER.indexOf(aMint);
      const bIndex = TOKEN_ORDER.indexOf(bMint);
      return (
        (aIndex === -1 ? TOKEN_ORDER.length : aIndex) -
        (bIndex === -1 ? TOKEN_ORDER.length : bIndex)
      );
    })
    .map(([mint, amount]) => `${formatTokenTotalAmount(amount)} ${getTokenSymbol(mint)}`)
    .join(' · ');
}

/**
 * Render token totals as `**1.5 SOL** (~$300.00) · **20 USDC** (~$20.00)`.
 */
export function formatTokenTotals(totals: TokenTotal[]): string {
  return totals
    .map(({ amount, symbol, usdValue }) => {
      const usd = formatUsdEstimate(usdValue);
      return `**${formatTokenTotalAmount(amount)} ${symbol}**${usd ? ` (${usd})` : ''}`;
    })
    .join(' · ');
}
