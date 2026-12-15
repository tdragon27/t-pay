import { AppState } from 'react-native';
import { ARC_TESTNET_DEFAULTS } from '@/constants/chains';
import { SUPPORTED_ARC_TESTNET_TOKENS } from '@/constants/tokens';
import { readArcTokenBalancesBatch } from '@/lib/viemClient';
import { useWalletStore, type TokenBalanceMap } from '@/store/walletStore';
import { formatTokenAmount } from '@/utils/format';
import { createSharedPoller } from '@/utils/sharedPoller';
import { loadArcTokenBalanceCache, saveArcTokenBalanceCache } from './arcTokenBalanceCacheService';
import { subscribeWalletRefresh } from './walletRefreshEvents';

const keyFor = (address: string) => `${ARC_TESTNET_DEFAULTS.CHAIN_ID}:${address.toLowerCase()}`;
const isCurrent = (key: string) => {
  const address = useWalletStore.getState().address;
  return Boolean(address && keyFor(address) === key);
};

async function syncBalance(key: string) {
  if (!isCurrent(key)) return;
  const address = useWalletStore.getState().address!;
  const { setAllTokenBalances, setBalance, setBalanceLoading } = useWalletStore.getState();
  if (Object.values(useWalletStore.getState().tokenBalances).every((item) => item.raw == null)) {
    const cached = await loadArcTokenBalanceCache(address);
    if (!isCurrent(key)) return;
    if (cached) {
      setAllTokenBalances(cached);
      if (cached.USDC.raw != null) setBalance(cached.USDC.raw, cached.USDC.formatted);
    }
  }
  const previous = useWalletStore.getState().tokenBalances;
  // Refresh in the background without replacing a known amount with a spinner.
  setBalanceLoading(Object.values(previous).some((item) => item.raw == null));
  setAllTokenBalances(Object.fromEntries(SUPPORTED_ARC_TESTNET_TOKENS.map((token) => [token.symbol, {
    ...previous[token.symbol], isLoading: previous[token.symbol].raw == null,
  }])) as TokenBalanceMap);
  try {
    const result = await readArcTokenBalancesBatch(address, SUPPORTED_ARC_TESTNET_TOKENS, 4_000);
    if (!isCurrent(key)) return;
    const next = Object.fromEntries(SUPPORTED_ARC_TESTNET_TOKENS.map((token) => {
      const raw = result.balances[token.symbol];
      const cached = previous[token.symbol];
      return [token.symbol, raw !== undefined ? {
        symbol: token.symbol, raw, formatted: formatTokenAmount(raw, token.decimals, token.displayDecimals),
        isLoading: false, error: null, updatedAt: Date.now(),
      } : {
        ...cached, isLoading: false, error: result.errors[token.symbol] || 'Balance unavailable',
        formatted: cached.raw == null ? '\u2014' : cached.formatted,
      }];
    })) as TokenBalanceMap;
    setAllTokenBalances(next);
    if (next.USDC.raw != null) setBalance(next.USDC.raw, next.USDC.formatted);
    void saveArcTokenBalanceCache(address, next).catch(() => undefined);
  } catch {
    if (!isCurrent(key)) return;
    setAllTokenBalances(Object.fromEntries(SUPPORTED_ARC_TESTNET_TOKENS.map((token) => [token.symbol, {
      ...previous[token.symbol], isLoading: false,
      formatted: previous[token.symbol].raw == null ? '\u2014' : previous[token.symbol].formatted,
      error: 'Balance refresh failed. Check your connection and retry.',
    }])) as TokenBalanceMap);
  } finally {
    if (isCurrent(key)) setBalanceLoading(false);
  }
}

const poller = createSharedPoller(syncBalance, 30_000);
let users = 0;
let dispose: (() => void) | undefined;

export function retainArcBalanceSync(address: string) {
  if (users++ === 0) {
    poller.setActive(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const appState = AppState.addEventListener('change', (state) => poller.setActive(state === 'active'));
    const unsubscribe = subscribeWalletRefresh((event) => {
      const current = useWalletStore.getState().address;
      if (event === 'settled' && current) poller.invalidate(keyFor(current));
    });
    dispose = () => { appState.remove(); unsubscribe(); };
  }
  const release = poller.retain(keyFor(address));
  return () => {
    release();
    if (--users === 0) { dispose?.(); dispose = undefined; }
  };
}

export function refreshArcBalance(address: string) {
  return poller.refresh(keyFor(address));
}
