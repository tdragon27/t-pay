import { formatUnits } from 'viem';
import type { CachedTransaction } from './storage';

export function transactionEventKey(tx: CachedTransaction) {
  return `${tx.hash.toLowerCase()}:${tx.logIndex ?? `${tx.token ?? 'USDC'}:${tx.type}`}`;
}

export function exactTransactionAmount(tx: CachedTransaction) {
  if (tx.amountBaseUnits != null && tx.tokenDecimals != null) {
    try { return formatUnits(BigInt(tx.amountBaseUnits), tx.tokenDecimals); } catch { /* Legacy cache. */ }
  }
  return tx.value;
}

export function mergeCachedTransactions(fresh: CachedTransaction[], older: CachedTransaction[]) {
  const refreshedHashes = new Set(fresh.map((tx) => tx.hash.toLowerCase()));
  const seen = new Set<string>();
  return [...fresh, ...older.filter((tx) => !refreshedHashes.has(tx.hash.toLowerCase()))]
    .filter((tx) => {
      const key = transactionEventKey(tx);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.timestamp - a.timestamp);
}

export function timestampMillis(timestamp: number) {
  return timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp;
}

export function transactionStatusRank(status?: string) {
  if (['confirmed', 'success', 'paid', 'failed', 'cancelled', 'expired'].includes(status ?? '')) return 6;
  if (status === 'pending') return 5;
  if (status === 'submitted') return 4;
  if (status === 'submitting') return 3;
  if (status === 'awaiting_user_confirmation') return 2;
  return 0;
}

export function transactionStatusLabel(status: string) {
  if (['confirmed', 'success', 'paid'].includes(status)) return 'Confirmed';
  if (['pending', 'submitted', 'submitting'].includes(status)) return 'Pending';
  if (status === 'failed') return 'Failed';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'expired') return 'Expired';
  return status;
}
