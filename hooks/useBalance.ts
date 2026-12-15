import { useCallback, useEffect } from 'react';
import { useWalletStore } from '@/store/walletStore';
import { refreshArcBalance, retainArcBalanceSync } from '@/services/arcBalanceSyncService';

export function useBalance() {
  const address = useWalletStore((state) => state.address);
  const tokenBalances = useWalletStore((state) => state.tokenBalances);
  useEffect(() => {
    if (address) return retainArcBalanceSync(address);
  }, [address]);
  const refetch = useCallback(async () => {
    if (address) await refreshArcBalance(address);
  }, [address]);
  const failed = Object.values(tokenBalances).filter((item) => item.error);
  const fetchError = failed.length ? `Unable to refresh ${failed.map((item) => item.symbol).join(', ')}. Cached balances may be out of date.` : null;
  return { refetch, fetchError, tokenBalances };
}
