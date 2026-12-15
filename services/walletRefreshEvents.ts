export type WalletRefreshEvent = 'activity' | 'settled';
const listeners = new Set<(event: WalletRefreshEvent) => void>();

export function subscribeWalletRefresh(listener: (event: WalletRefreshEvent) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function emitWalletRefresh(event: WalletRefreshEvent = 'activity') {
  // UI refresh must never change the outcome of an already settled payment.
  for (const listener of listeners) {
    try { listener(event); } catch { /* Keep notifying other consumers. */ }
  }
}
