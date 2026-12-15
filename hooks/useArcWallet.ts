import { useCallback, useEffect, useRef, useState } from 'react';
import { restoreWalletSession } from '@/lib/wallet';
import { saveAddress } from '@/utils/storage';
import { useWalletStore } from '@/store/walletStore';

export function useArcWallet() {
  const [bootError, setBootError] = useState(false);
  const generation = useRef(0);
  const initWallet = useCallback(() => {
    const ticket = ++generation.current;
    setBootError(false);
    const timeout = setTimeout(() => {
      if (generation.current === ticket) setBootError(true);
    }, 8000);
    void restoreWalletSession().then(address => {
      if (generation.current !== ticket) return;
      if (address) void saveAddress(address).catch(() => undefined);
      setBootError(false);
      useWalletStore.getState().setLoaded(true);
    }).catch(() => {
      if (generation.current === ticket) setBootError(true);
    }).finally(() => clearTimeout(timeout));
  }, []);
  useEffect(() => {
    initWallet();
    return () => { generation.current++; };
  }, [initWallet]);
  return { bootError, initWallet };
}
