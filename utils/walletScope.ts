import { useWalletStore } from '@/store/walletStore';

// Only the pre-upgrade wallet inherits the old unscoped activity keys.
export function walletScope() {
  const { address, original } = useWalletStore.getState();
  return original && address ? '' : ':' + (address?.toLowerCase() ?? 'disconnected');
}
