import { useCallback, useEffect, useRef, useState } from 'react';
import { readArcTokenBalancesBatch } from '@/lib/viemClient';
import { SUPPORTED_ARC_TESTNET_TOKENS } from '@/constants/tokens';
import { formatTokenAmount } from '@/utils/format';
import { loadArcTokenBalanceCache, saveArcTokenBalanceCache } from '@/services/arcTokenBalanceCacheService';
import { useWalletStore, type TokenBalanceMap } from '@/store/walletStore';

const POLL_INTERVAL_MS = 30_000;
const FETCH_TIMEOUT_MS = 4_000;

function compactErrorMessage(error: unknown): string {
  const raw = (error as any)?.shortMessage || (error as any)?.message || String(error || 'Unknown error');
  const firstLine = raw.split('\n')[0]?.trim() || 'Unknown error';
  const lower = firstLine.toLowerCase();

  if (firstLine.includes('404')) return 'RPC endpoint returned 404';
  if (lower.includes('abort') || lower.includes('timed out')) return 'RPC request timed out';
  if (lower.includes('fetch failed') || lower.includes('network request failed')) return 'RPC request failed';
  return firstLine.length > 140 ? `${firstLine.slice(0, 137)}...` : firstLine;
}

function createLoadingSnapshot(previous: TokenBalanceMap): TokenBalanceMap {
  return SUPPORTED_ARC_TESTNET_TOKENS.reduce((acc, token) => {
    acc[token.symbol] = {
      ...previous[token.symbol],
      symbol: token.symbol,
      isLoading: true,
      error: null,
    };
    return acc;
  }, {} as TokenBalanceMap);
}

function createFailureSnapshot(previous: TokenBalanceMap, message: string): TokenBalanceMap {
  return SUPPORTED_ARC_TESTNET_TOKENS.reduce((acc, token) => {
    const cached = previous[token.symbol];
    acc[token.symbol] = {
      ...cached,
      symbol: token.symbol,
      formatted: cached?.raw != null ? cached.formatted : '\u2014',
      isLoading: false,
      error: message,
      updatedAt: cached?.updatedAt ?? null,
    };
    return acc;
  }, {} as TokenBalanceMap);
}

export function useBalance() {
  const { address, tokenBalances, setBalance, setBalanceLoading, setAllTokenBalances } = useWalletStore();
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const inFlightAddressRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const fetchBalance = useCallback(async () => {
    if (!address) return;
    if (inFlightRef.current && inFlightAddressRef.current === address) {
      return inFlightRef.current;
    }

    const requestAddress = address;
    const requestId = ++requestIdRef.current;
    inFlightAddressRef.current = requestAddress;

    const task = (async () => {
      setBalanceLoading(true);
      setAllTokenBalances(createLoadingSnapshot(useWalletStore.getState().tokenBalances));
      setFetchError(null);

      try {
        const result = await readArcTokenBalancesBatch(
          requestAddress,
          SUPPORTED_ARC_TESTNET_TOKENS.map((token) => ({
            symbol: token.symbol,
            contractAddress: token.contractAddress,
          })),
          FETCH_TIMEOUT_MS,
        );
        if (requestId !== requestIdRef.current || useWalletStore.getState().address !== requestAddress) return;

        const previous = useWalletStore.getState().tokenBalances;
        const next = SUPPORTED_ARC_TESTNET_TOKENS.reduce((acc, token) => {
          const raw = result.balances[token.symbol];
          const tokenError = result.errors[token.symbol];
          const cached = previous[token.symbol];
          acc[token.symbol] = raw !== undefined
            ? {
                symbol: token.symbol,
                raw,
                formatted: formatTokenAmount(raw, token.decimals, token.displayDecimals),
                isLoading: false,
                error: null,
                updatedAt: Date.now(),
              }
            : {
                ...cached,
                symbol: token.symbol,
                formatted: cached?.raw != null ? cached.formatted : '\u2014',
                isLoading: false,
                error: tokenError || 'Balance unavailable',
                updatedAt: cached?.updatedAt ?? null,
              };
          return acc;
        }, {} as TokenBalanceMap);

        setAllTokenBalances(next);
        void saveArcTokenBalanceCache(requestAddress, next).catch(() => undefined);
        if (result.balances.USDC !== undefined) {
          setBalance(next.USDC.raw!, next.USDC.formatted);
        }
        const missing = SUPPORTED_ARC_TESTNET_TOKENS.filter((token) => next[token.symbol].raw == null);
        setFetchError(missing.length ? `Unable to load ${missing.map((token) => token.symbol).join(', ')} balance.` : null);
      } catch (error) {
        if (requestId !== requestIdRef.current || useWalletStore.getState().address !== requestAddress) return;
        const message = compactErrorMessage(error);
        console.warn('[useBalance] balance refresh failed:', message);
        setFetchError(message);
        setAllTokenBalances(createFailureSnapshot(useWalletStore.getState().tokenBalances, message));
      } finally {
        if (requestId === requestIdRef.current) {
          setBalanceLoading(false);
          inFlightRef.current = null;
          inFlightAddressRef.current = null;
        }
      }
    })();

    inFlightRef.current = task;
    return task;
  }, [address, setAllTokenBalances, setBalance, setBalanceLoading]);

  useEffect(() => {
    let active = true;

    const hydrateAndRefresh = async () => {
      if (!address) return;
      const cached = await loadArcTokenBalanceCache(address);
      if (!active || useWalletStore.getState().address !== address) return;

      if (cached) {
        setAllTokenBalances(cached);
        if (cached.USDC.raw != null) {
          setBalance(cached.USDC.raw, cached.USDC.formatted);
        }
      }
      void fetchBalance();
    };

    void hydrateAndRefresh();
    timerRef.current = setInterval(() => void fetchBalance(), POLL_INTERVAL_MS);
    return () => {
      active = false;
      requestIdRef.current += 1;
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [address, fetchBalance, setAllTokenBalances, setBalance]);

  return { refetch: fetchBalance, fetchError, tokenBalances };
}
