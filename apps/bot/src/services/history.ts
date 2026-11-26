import { Connection, ParsedTransactionWithMeta, PublicKey, TokenBalance } from '@solana/web3.js';
import { prisma, Transaction } from 'fattips-database';
import { TOKEN_MINTS } from 'fattips-solana';
import { logger } from '../utils/logger';
import { estimateUsdValue, formatUsdEstimate, getTokenSymbol } from '../utils/token-usd';

const SOLANA_EXPLORER_ACCOUNT_URL = 'https://solscan.io/account';
const SOLANA_EXPLORER_TX_URL = 'https://solscan.io/tx';
const LAMPORTS_PER_SOL = 1_000_000_000;
const DUST_THRESHOLD = 1e-6;

export interface HistoryEntry {
  signature: string;
  direction: 'sent' | 'received';
  /** e.g. "Sent tip to <@123>" or "Received SOL from `abcd…wxyz`". */
  label: string;
  /** e.g. "0.5 SOL". */
  amountText: string;
  /** e.g. "$12.34" (recorded) or "~$12.34" (current-price estimate). */
  usdText: string | null;
  timestamp: Date;
}

export interface WalletHistory {
  walletAddress: string;
  entries: HistoryEntry[];
}

interface TokenAccountInfo {
  owner: string;
  mint: string;
}

let connection: Connection | null = null;

function getConnection(): Connection {
  if (!connection) {
    connection = new Connection(process.env.SOLANA_RPC_URL!, 'confirmed');
  }
  return connection;
}

function formatHistoryAmount(amount: number): string {
  if (amount === 0) return '0';
  if (amount < 0.000001) return amount.toExponential(2);

  const fixed = amount < 1 ? amount.toFixed(6) : amount.toFixed(4);
  if (!fixed.includes('.')) return fixed;
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

function shortenAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

function tokenUiAmount(balance: TokenBalance): number {
  const parsed = Number(balance.uiTokenAmount.uiAmountString);
  return Number.isFinite(parsed) ? parsed : (balance.uiTokenAmount.uiAmount ?? 0);
}

async function resolveDbUsdText(row: Transaction, amount: number): Promise<string | null> {
  const recorded = Number(row.amountUsd);
  if (Number.isFinite(recorded) && recorded > 0) {
    return `$${recorded.toFixed(2)}`;
  }

  return formatUsdEstimate(await estimateUsdValue(row.tokenMint, amount));
}

async function buildDbEntry(
  row: Transaction,
  userId: string,
  timestamp: Date
): Promise<HistoryEntry> {
  const isSender = row.fromId === userId;
  const direction: 'sent' | 'received' = isSender ? 'sent' : 'received';
  const amount = Number(row.amountToken);

  let label: string;
  switch (row.txType) {
    case 'TIP':
      if (isSender) {
        label = row.toId ? `Sent tip to <@${row.toId}>` : 'Sent tip';
      } else {
        label = row.fromId ? `Received tip from <@${row.fromId}>` : 'Received tip';
      }
      break;
    case 'WITHDRAWAL': {
      const address = row.toAddress ?? row.toId ?? '';
      label = address ? `Withdrew to \`${shortenAddress(address)}\`` : 'Withdrew';
      break;
    }
    case 'DEPOSIT':
      label = row.fromId && row.fromId !== 'SYSTEM' ? `Deposit from <@${row.fromId}>` : 'Deposit';
      break;
    case 'AIRDROP_CLAIM':
      label = isSender ? 'Airdrop payout' : 'Airdrop win';
      break;
    default:
      label = isSender ? 'Sent' : 'Received';
  }

  return {
    signature: row.signature.split(':')[0],
    direction,
    label,
    amountText: `${formatHistoryAmount(amount)} ${getTokenSymbol(row.tokenMint)}`,
    usdText: await resolveDbUsdText(row, amount),
    timestamp,
  };
}

async function buildDbEntries(
  rows: Transaction[],
  userId: string,
  timestamp: Date
): Promise<HistoryEntry[]> {
  const relevant = rows.filter((row) => row.fromId === userId || row.toId === userId);
  if (relevant.length === 0) return [];

  const isSender = relevant[0].fromId === userId;

  // Batch tips/rains share one on-chain transaction but have one DB row per
  // recipient. Collapse the sender's view into a single history entry.
  if (isSender && relevant.length > 1) {
    const totalAmount = relevant.reduce((sum, row) => sum + Number(row.amountToken), 0);
    const recordedUsd = relevant.reduce((sum, row) => sum + Number(row.amountUsd), 0);
    const usdText =
      recordedUsd > 0
        ? `$${recordedUsd.toFixed(2)}`
        : formatUsdEstimate(await estimateUsdValue(relevant[0].tokenMint, totalAmount));

    return [
      {
        signature: relevant[0].signature.split(':')[0],
        direction: 'sent',
        label: `Sent tips to ${relevant.length} users`,
        amountText: `${formatHistoryAmount(totalAmount)} ${getTokenSymbol(relevant[0].tokenMint)}`,
        usdText,
        timestamp,
      },
    ];
  }

  return Promise.all(relevant.map((row) => buildDbEntry(row, userId, timestamp)));
}

function collectTokenAccounts(tx: ParsedTransactionWithMeta): Map<string, TokenAccountInfo> {
  const accounts = new Map<string, TokenAccountInfo>();
  const accountKeys = tx.transaction.message.accountKeys;

  const add = (balance: TokenBalance): void => {
    if (!balance.owner) return;
    const address = accountKeys[balance.accountIndex]?.pubkey.toBase58();
    if (address) accounts.set(address, { owner: balance.owner, mint: balance.mint });
  };

  for (const balance of tx.meta?.preTokenBalances ?? []) add(balance);
  for (const balance of tx.meta?.postTokenBalances ?? []) add(balance);

  return accounts;
}

/**
 * Map mint -> addresses that sent/received with the wallet in this transaction.
 */
function collectCounterparties(
  tx: ParsedTransactionWithMeta,
  walletAddress: string,
  tokenAccounts: Map<string, TokenAccountInfo>
): Map<string, Set<string>> {
  const counterparties = new Map<string, Set<string>>();

  const add = (mint: string, other: string): void => {
    if (other === walletAddress) return;
    const addresses = counterparties.get(mint) ?? new Set<string>();
    addresses.add(other);
    counterparties.set(mint, addresses);
  };

  for (const instruction of tx.transaction.message.instructions) {
    if (!('parsed' in instruction)) continue;

    const parsed = instruction.parsed as { type?: string; info?: Record<string, unknown> };
    const info = parsed?.info;
    if (!info) continue;

    const source = typeof info.source === 'string' ? info.source : undefined;
    const destination = typeof info.destination === 'string' ? info.destination : undefined;
    if (!source || !destination) continue;

    if (instruction.program === 'system' && parsed.type === 'transfer') {
      if (source === walletAddress) add(TOKEN_MINTS.SOL, destination);
      else if (destination === walletAddress) add(TOKEN_MINTS.SOL, source);
    } else if (
      instruction.program === 'spl-token' &&
      (parsed.type === 'transfer' || parsed.type === 'transferChecked')
    ) {
      const sourceAccount = tokenAccounts.get(source);
      const destinationAccount = tokenAccounts.get(destination);
      if (!sourceAccount || !destinationAccount) continue;

      if (sourceAccount.owner === walletAddress) {
        add(sourceAccount.mint, destinationAccount.owner);
      } else if (destinationAccount.owner === walletAddress) {
        add(sourceAccount.mint, sourceAccount.owner);
      }
    }
  }

  return counterparties;
}

function formatCounterparty(direction: 'sent' | 'received', addresses?: Set<string>): string {
  if (!addresses || addresses.size === 0) return '';

  const preposition = direction === 'sent' ? 'to' : 'from';
  if (addresses.size === 1) {
    return ` ${preposition} \`${shortenAddress([...addresses][0])}\``;
  }
  return ` ${preposition} ${addresses.size} accounts`;
}

async function buildOnChainEntries(
  tx: ParsedTransactionWithMeta,
  signature: string,
  timestamp: Date,
  walletAddress: string
): Promise<HistoryEntry[]> {
  const meta = tx.meta;
  if (!meta || meta.err) return [];

  const accountKeys = tx.transaction.message.accountKeys;
  const tokenAccounts = collectTokenAccounts(tx);
  const counterparties = collectCounterparties(tx, walletAddress, tokenAccounts);

  const changes: Array<{ mint: string; amount: number }> = [];

  // SOL change (exclude the transaction fee when the wallet paid it)
  const walletIndex = accountKeys.findIndex((key) => key.pubkey.toBase58() === walletAddress);
  if (walletIndex >= 0) {
    let delta = (meta.postBalances[walletIndex] - meta.preBalances[walletIndex]) / LAMPORTS_PER_SOL;
    const isFeePayer = accountKeys[0]?.pubkey.toBase58() === walletAddress;
    if (delta < 0 && isFeePayer) delta += meta.fee / LAMPORTS_PER_SOL;

    if (Math.abs(delta) >= DUST_THRESHOLD) {
      changes.push({ mint: TOKEN_MINTS.SOL, amount: delta });
    }
  }

  // SPL token changes, grouped by mint
  const beforeByAccount = new Map<number, { mint: string; amount: number }>();
  for (const balance of meta.preTokenBalances ?? []) {
    if (balance.owner === walletAddress) {
      beforeByAccount.set(balance.accountIndex, {
        mint: balance.mint,
        amount: tokenUiAmount(balance),
      });
    }
  }

  const tokenDeltas = new Map<string, number>();
  const seenAccounts = new Set<number>();
  for (const balance of meta.postTokenBalances ?? []) {
    if (balance.owner !== walletAddress) continue;

    const before = beforeByAccount.get(balance.accountIndex)?.amount ?? 0;
    tokenDeltas.set(
      balance.mint,
      (tokenDeltas.get(balance.mint) ?? 0) + (tokenUiAmount(balance) - before)
    );
    seenAccounts.add(balance.accountIndex);
  }

  for (const [accountIndex, balance] of beforeByAccount) {
    if (!seenAccounts.has(accountIndex)) {
      tokenDeltas.set(balance.mint, (tokenDeltas.get(balance.mint) ?? 0) - balance.amount);
    }
  }

  for (const [mint, amount] of tokenDeltas) {
    if (Math.abs(amount) >= DUST_THRESHOLD) {
      changes.push({ mint, amount });
    }
  }

  const entries: HistoryEntry[] = [];
  for (const { mint, amount } of changes) {
    const direction: 'sent' | 'received' = amount > 0 ? 'received' : 'sent';
    const symbol = getTokenSymbol(mint);
    const usdText = formatUsdEstimate(await estimateUsdValue(mint, Math.abs(amount)));

    entries.push({
      signature,
      direction,
      label: `${direction === 'sent' ? 'Sent' : 'Received'} ${symbol}${formatCounterparty(
        direction,
        counterparties.get(mint)
      )}`,
      amountText: `${formatHistoryAmount(Math.abs(amount))} ${symbol}`,
      usdText,
      timestamp,
    });
  }

  return entries;
}

async function getDbOnlyHistory(userId: string, limit: number): Promise<HistoryEntry[]> {
  const rows = await prisma.transaction.findMany({
    where: { OR: [{ fromId: userId }, { toId: userId }] },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  const rowsBySignature = new Map<string, Transaction[]>();
  for (const row of rows) {
    const base = row.signature.split(':')[0];
    const group = rowsBySignature.get(base) ?? [];
    group.push(row);
    rowsBySignature.set(base, group);
  }

  const entries: HistoryEntry[] = [];
  for (const group of rowsBySignature.values()) {
    entries.push(...(await buildDbEntries(group, userId, group[0].createdAt)));
  }
  return entries;
}

/**
 * Wallet history from the chain, enriched with FatTips metadata (labels and
 * recorded USD values) where a matching database row exists. Transactions sent
 * or received outside the bot are picked up from the on-chain deltas.
 */
export async function getWalletHistory(
  userId: string,
  walletAddress: string,
  limit: number
): Promise<WalletHistory> {
  let signatures: Awaited<ReturnType<Connection['getSignaturesForAddress']>>;

  try {
    signatures = await getConnection().getSignaturesForAddress(
      new PublicKey(walletAddress),
      { limit },
      'confirmed'
    );
  } catch (error) {
    logger.error('Failed to fetch on-chain history; falling back to DB history:', error);
    return { walletAddress, entries: await getDbOnlyHistory(userId, limit) };
  }

  if (signatures.length === 0) {
    return { walletAddress, entries: [] };
  }

  const dbRows = await prisma.transaction.findMany({
    where: {
      OR: signatures.flatMap(({ signature }) => [
        { signature },
        { signature: { startsWith: `${signature}:` } },
      ]),
    },
  });

  const rowsBySignature = new Map<string, Transaction[]>();
  for (const row of dbRows) {
    const base = row.signature.split(':')[0];
    const group = rowsBySignature.get(base) ?? [];
    group.push(row);
    rowsBySignature.set(base, group);
  }

  const entries: HistoryEntry[] = [];

  for (const info of signatures) {
    const timestamp = info.blockTime ? new Date(info.blockTime * 1000) : new Date();
    const rows = rowsBySignature.get(info.signature);

    if (rows?.some((row) => row.fromId === userId || row.toId === userId)) {
      entries.push(...(await buildDbEntries(rows, userId, timestamp)));
      continue;
    }

    if (info.err) continue;

    try {
      const tx = await getConnection().getParsedTransaction(info.signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      });
      if (!tx) continue;

      entries.push(...(await buildOnChainEntries(tx, info.signature, timestamp, walletAddress)));
    } catch (error) {
      logger.error(`Failed to parse transaction ${info.signature}:`, error);
    }
  }

  return { walletAddress, entries: entries.slice(0, limit) };
}

export function getWalletExplorerUrl(walletAddress: string): string {
  return `${SOLANA_EXPLORER_ACCOUNT_URL}/${walletAddress}`;
}

export function renderHistoryEntry(entry: HistoryEntry): string {
  const arrow = entry.direction === 'sent' ? '📤' : '📥';
  const amount = entry.usdText ? `${entry.amountText} (${entry.usdText})` : entry.amountText;
  const date = entry.timestamp.toLocaleDateString();
  const time = entry.timestamp.toLocaleTimeString();

  return (
    `${arrow} **${entry.label}**\n` +
    `> ${amount}\n` +
    `> [View on Solscan](${SOLANA_EXPLORER_TX_URL}/${entry.signature}) • ${date} at ${time}`
  );
}
