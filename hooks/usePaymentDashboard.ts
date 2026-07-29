import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useActivityFeed } from '@/hooks/useActivityFeed';
import {
  loadCachedMerchantInvoices,
  loadMerchantInvoices,
  type MerchantInvoice,
} from '@/services/merchantService';
import { loadPendingTxs, type PendingTx } from '@/services/pendingTxService';
import {
  loadCachedSplitBills,
  loadSplitBills,
  type SplitBill,
} from '@/services/splitBillService';
import type { UnifiedActivityItem } from '@/services/activityService';
import type { CachedTransaction } from '@/utils/storage';
import { buildActivePaymentItems, latestActivityPreview } from '@/utils/paymentDashboard';

interface UsePaymentDashboardOptions {
  address?: string | null;
  transactions?: CachedTransaction[];
  activeLimit?: number;
  activityLimit?: number;
}

export function usePaymentDashboard({
  address,
  transactions = [],
  activeLimit = 4,
  activityLimit = 2,
}: UsePaymentDashboardOptions) {
  const [splits, setSplits] = useState<SplitBill[]>([]);
  const [invoices, setInvoices] = useState<MerchantInvoice[]>([]);
  const [pendingTxs, setPendingTxs] = useState<PendingTx[]>([]);
  const [isLoading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshIdRef = useRef(0);
  const activity = useActivityFeed({ address, transactions, limit: 20 });

  const refreshDashboardData = useCallback(async () => {
    const refreshId = ++refreshIdRef.current;
    setLoading(true);

    try {
      const [cachedSplits, cachedInvoices, nextPending] = await Promise.all([
        loadCachedSplitBills().catch(() => [] as SplitBill[]),
        loadCachedMerchantInvoices().catch(() => [] as MerchantInvoice[]),
        loadPendingTxs().catch(() => [] as PendingTx[]),
      ]);
      if (refreshId !== refreshIdRef.current) return;

      setSplits(cachedSplits);
      setInvoices(cachedInvoices);
      setPendingTxs(nextPending);
      setError(null);
      setLoading(false);

      // Remote and onchain reconciliation updates the snapshot in the
      // background. It never holds the Home screen in a loading state.
      void Promise.all([
        loadSplitBills(),
        address
          ? loadMerchantInvoices({ merchantAddress: address, preferBackend: true })
          : Promise.resolve([] as MerchantInvoice[]),
      ]).then(([remoteSplits, remoteInvoices]) => {
        if (refreshId !== refreshIdRef.current) return;
        setSplits(remoteSplits);
        setInvoices(remoteInvoices);
      }).catch(() => {
        if (refreshId === refreshIdRef.current) {
          setError('Live payment sync is temporarily unavailable. Showing saved records.');
        }
      });
    } catch {
      if (refreshId === refreshIdRef.current) {
        setError('Unable to load saved payment activity.');
        setLoading(false);
      }
    }
  }, [address]);

  const refresh = useCallback(async () => {
    await Promise.all([refreshDashboardData(), activity.refresh()]);
  }, [activity.refresh, refreshDashboardData]);

  useEffect(() => {
    void refreshDashboardData();
    return () => {
      refreshIdRef.current += 1;
    };
  }, [refreshDashboardData]);

  const activePayments = useMemo(
    () => buildActivePaymentItems({ address, splits, invoices, pendingTxs, activityItems: activity.items, limit: activeLimit }),
    [address, splits, invoices, pendingTxs, activity.items, activeLimit],
  );

  const latestActivity = useMemo<UnifiedActivityItem[]>(
    () => latestActivityPreview(activity.items, activityLimit),
    [activity.items, activityLimit],
  );

  return {
    activePayments,
    latestActivity,
    activityItems: activity.items,
    splits,
    invoices,
    pendingTxs,
    isLoading,
    activityLoading: activity.isLoading,
    error: error ?? activity.error,
    refresh,
  };
}
