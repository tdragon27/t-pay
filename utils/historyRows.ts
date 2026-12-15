import type { CachedTransaction } from './storage';
import type { PendingTx } from '../services/pendingTxService';
import type { UnifiedActivityItem } from '../services/activityService';
import { exactTransactionAmount, mergeCachedTransactions, timestampMillis, transactionStatusRank } from './transactionHistory';

export type HistoryFilter = 'all' | 'send' | 'receive' | 'bridge' | 'swap' | 'invoice' | 'split' | 'recurring' | 'market' | 'request' | 'batch';
export interface HistoryRow {
  id: string;
  type: HistoryFilter;
  hash: string;
  amount: string;
  counterparty?: string;
  contactName?: string;
  status: string;
  timestamp: number;
  source: 'cache' | 'pending' | 'activity';
  exactAmount?: boolean;
}

export function buildHistoryRows(cached: CachedTransaction[], pending: PendingTx[], activity: UnifiedActivityItem[]) {
  const cachedByHash = new Map<string, CachedTransaction[]>();
  for (const tx of mergeCachedTransactions(cached, [])) {
    const key = tx.hash.toLowerCase();
    cachedByHash.set(key, [...(cachedByHash.get(key) ?? []), tx]);
  }
  const rows: HistoryRow[] = [...cachedByHash.values()].map((transfers) => {
    const tx = transfers[0];
    return {
      id: tx.hash, hash: tx.hash, type: tx.type,
      amount: transfers.map((item) => `${transfers.length > 1 ? `${item.type === 'send' ? 'Sent' : 'Received'} ` : ''}${exactTransactionAmount(item)} ${item.token ?? 'USDC'}`).join(' / '),
      exactAmount: transfers.every((item) => item.amountBaseUnits != null),
      counterparty: tx.type === 'send' ? tx.to : tx.from,
      status: tx.status, timestamp: timestampMillis(tx.timestamp), source: 'cache',
    };
  });
  rows.push(...pending.map((tx): HistoryRow => ({
    id: tx.txHash, hash: tx.txHash, type: tx.type,
    amount: tx.metadata?.amount != null ? `${tx.metadata.amount} ${tx.metadata.token ?? 'USDC'}` : tx.label,
    counterparty: String(tx.metadata?.to ?? ''), status: tx.status,
    timestamp: timestampMillis(tx.createdAt), source: 'pending',
  })));
  rows.push(...activity.map((item): HistoryRow => ({
    id: item.id, hash: item.txHash ?? item.id,
    type: item.sourceFeature === 'fx' ? 'swap' : item.sourceFeature === 'merchant' ? 'invoice' : item.sourceFeature === 'passport' ? 'market' : item.sourceFeature,
    amount: item.amount ? `${item.amount} ${item.token ?? 'USDC'}` : item.label,
    counterparty: item.counterparty, status: item.status,
    timestamp: timestampMillis(item.timestamp), source: 'activity',
  })));
  const merged = new Map<string, HistoryRow>();
  for (const row of rows) {
    const key = row.hash.startsWith('0x') ? row.hash.toLowerCase() : row.id;
    const previous = merged.get(key);
    if (!previous) { merged.set(key, row); continue; }
    const winner = transactionStatusRank(row.status) > transactionStatusRank(previous.status)
      || (transactionStatusRank(row.status) === transactionStatusRank(previous.status) && row.timestamp >= previous.timestamp) ? row : previous;
    const precise = previous.exactAmount ? previous : row.exactAmount ? row : null;
    merged.set(key, { ...winner, ...(precise ? { amount: precise.amount, exactAmount: true } : {}) });
  }
  return [...merged.values()].sort((a, b) => b.timestamp - a.timestamp);
}
