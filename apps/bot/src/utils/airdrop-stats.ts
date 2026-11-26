import { prisma } from 'fattips-database';
import { TOKEN_MINTS } from 'fattips-shared';

const TOKEN_SYMBOLS: Record<string, string> = {
  [TOKEN_MINTS.SOL]: 'SOL',
  [TOKEN_MINTS.USDC]: 'USDC',
  [TOKEN_MINTS.USDT]: 'USDT',
};

/**
 * Format a token amount for display: trim trailing zeros instead of always
 * padding to a fixed number of decimals.
 */
function formatWonAmount(amount: number): string {
  if (amount >= 1) return amount.toLocaleString('en-US', { maximumFractionDigits: 4 });
  if (amount >= 0.0001) return amount.toLocaleString('en-US', { maximumFractionDigits: 6 });
  return amount.toExponential(2);
}

export interface AirdropWinnings {
  /** Number of airdrops the user joined/claimed. */
  claims: number;
  /** Human-readable token totals, e.g. "1.5 SOL · 20 USDC". Empty if nothing paid out yet. */
  breakdown: string;
}

/**
 * Aggregate a user's airdrop winnings by token mint.
 *
 * Tokens are kept separate because a raw sum across SOL/USDC/USDT would mix
 * units. Participant rows start at shareAmount 0 and only receive their final
 * share at settlement, so pending or failed airdrops contribute nothing.
 */
export async function getAirdropWinnings(userId: string): Promise<AirdropWinnings> {
  const participations = await prisma.airdropParticipant.findMany({
    where: { userId },
    select: {
      shareAmount: true,
      airdrop: { select: { tokenMint: true } },
    },
  });

  const totals = new Map<string, number>();
  for (const participation of participations) {
    const mint = participation.airdrop.tokenMint;
    totals.set(mint, (totals.get(mint) ?? 0) + Number(participation.shareAmount));
  }

  const breakdown = Object.entries(TOKEN_SYMBOLS)
    .map(([mint, symbol]) => ({ symbol, amount: totals.get(mint) ?? 0 }))
    .filter(({ amount }) => amount > 0)
    .map(({ symbol, amount }) => `${formatWonAmount(amount)} ${symbol}`)
    .join(' · ');

  return { claims: participations.length, breakdown };
}
