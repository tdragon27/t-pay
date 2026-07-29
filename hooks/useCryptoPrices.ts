import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_KEYS } from '@/constants/STORAGE_KEYS';

export interface AssetPrice {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_percentage_24h: number;
}

type PriceSource = 'coingecko' | 'binance' | 'cache';
type LivePriceSource = Exclude<PriceSource, 'cache'>;

interface AssetPriceCache {
  prices: AssetPrice[];
  timestamp: number;
  source?: LivePriceSource;
}

interface LivePriceResult {
  prices: AssetPrice[];
  source: LivePriceSource;
}

const PRICE_REFRESH_MS = 5 * 60 * 1000;
const PRICE_REQUEST_TIMEOUT_MS = 3_500;
const REQUIRED_IDS = ['bitcoin', 'usd-coin', 'euro-coin'] as const;

let memoryCache: AssetPriceCache | null = null;
let livePriceRequest: Promise<LivePriceResult> | null = null;

function isAssetPrice(value: unknown): value is AssetPrice {
  const item = value as Partial<AssetPrice> | null;
  return Boolean(
    item
      && typeof item.id === 'string'
      && typeof item.symbol === 'string'
      && typeof item.name === 'string'
      && Number.isFinite(item.current_price)
      && Number(item.current_price) > 0,
  );
}

function findPrice(prices: AssetPrice[], id: string) {
  return prices.find((item) => item.id === id) ?? null;
}

function hasRequiredPrices(prices: AssetPrice[]) {
  return REQUIRED_IDS.every((id) => findPrice(prices, id));
}

function createPrice(
  id: string,
  symbol: string,
  name: string,
  currentPrice: unknown,
  change24h: unknown = 0,
): AssetPrice {
  const price = Number(currentPrice);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`${name} price is unavailable.`);
  }
  const change = Number(change24h);
  return {
    id,
    symbol,
    name,
    current_price: price,
    price_change_percentage_24h: Number.isFinite(change) ? change : 0,
  };
}

async function loadCachedPrices(): Promise<AssetPriceCache | null> {
  if (memoryCache) return memoryCache;

  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEYS.ARC_ASSET_PRICES);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AssetPriceCache>;
    const prices = Array.isArray(parsed.prices) ? parsed.prices.filter(isAssetPrice) : [];
    if (!hasRequiredPrices(prices) || !Number.isFinite(parsed.timestamp)) return null;
    memoryCache = {
      prices,
      timestamp: Number(parsed.timestamp),
      source: parsed.source === 'binance' ? 'binance' : 'coingecko',
    };
    return memoryCache;
  } catch {
    return null;
  }
}

async function fetchCoinGeckoPrices(): Promise<LivePriceResult> {
  const url =
    'https://api.coingecko.com/api/v3/simple/price'
    + '?ids=bitcoin,usd-coin,euro-coin'
    + '&vs_currencies=usd'
    + '&include_24hr_change=true'
    + '&include_last_updated_at=true';
  const response = await axios.get(url, { timeout: PRICE_REQUEST_TIMEOUT_MS });
  const data = response.data as Record<string, { usd?: unknown; usd_24h_change?: unknown }>;
  const prices = [
    createPrice('bitcoin', 'btc', 'Bitcoin', data.bitcoin?.usd, data.bitcoin?.usd_24h_change),
    createPrice('usd-coin', 'usdc', 'USDC', data['usd-coin']?.usd, data['usd-coin']?.usd_24h_change),
    createPrice('euro-coin', 'eurc', 'EURC', data['euro-coin']?.usd, data['euro-coin']?.usd_24h_change),
  ];
  return { prices, source: 'coingecko' };
}

async function fetchBinancePrices(): Promise<LivePriceResult> {
  const symbols = encodeURIComponent(JSON.stringify(['BTCUSDT', 'EURUSDT', 'USDCUSDT']));
  const response = await axios.get(
    `https://api.binance.com/api/v3/ticker/price?symbols=${symbols}`,
    { timeout: PRICE_REQUEST_TIMEOUT_MS },
  );
  const rows = Array.isArray(response.data) ? response.data : [];
  const bySymbol = new Map<string, unknown>(
    rows.map((item: { symbol?: unknown; price?: unknown }) => [String(item.symbol), item.price]),
  );
  const prices = [
    createPrice('bitcoin', 'btc', 'Bitcoin', bySymbol.get('BTCUSDT')),
    createPrice('usd-coin', 'usdc', 'USDC', bySymbol.get('USDCUSDT')),
    createPrice('euro-coin', 'eurc', 'EURC', bySymbol.get('EURUSDT')),
  ];
  return { prices, source: 'binance' };
}

function firstSuccessful<T>(requests: Promise<T>[]): Promise<T> {
  return new Promise((resolve, reject) => {
    let failures = 0;
    let lastError: unknown;

    requests.forEach((request) => {
      request.then(resolve).catch((error) => {
        failures += 1;
        lastError = error;
        if (failures === requests.length) {
          reject(lastError instanceof Error ? lastError : new Error('All price providers failed.'));
        }
      });
    });
  });
}

function getLivePrices(): Promise<LivePriceResult> {
  if (!livePriceRequest) {
    livePriceRequest = firstSuccessful([
      fetchCoinGeckoPrices(),
      fetchBinancePrices(),
    ]).finally(() => {
      livePriceRequest = null;
    });
  }
  return livePriceRequest;
}

export function useCryptoPrices() {
  const initialPrices = memoryCache?.prices ?? [];
  const [btc, setBtc] = useState<AssetPrice | null>(() => findPrice(initialPrices, 'bitcoin'));
  const [eth] = useState<AssetPrice | null>(null);
  const [usdc, setUsdc] = useState<AssetPrice | null>(() => findPrice(initialPrices, 'usd-coin'));
  const [eurc, setEurc] = useState<AssetPrice | null>(() => findPrice(initialPrices, 'euro-coin'));
  const [isLoading, setIsLoading] = useState(!memoryCache);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<PriceSource | null>(memoryCache ? 'cache' : null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(memoryCache?.timestamp ?? null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const applyPrices = useCallback((prices: AssetPrice[], nextSource: PriceSource, timestamp: number) => {
    setBtc(findPrice(prices, 'bitcoin'));
    setUsdc(findPrice(prices, 'usd-coin'));
    setEurc(findPrice(prices, 'euro-coin'));
    setSource(nextSource);
    setUpdatedAt(timestamp);
  }, []);

  const fetchPrices = useCallback(async () => {
    setIsRefreshing(true);
    setError(null);
    const cached = await loadCachedPrices();

    // Render the last verified snapshot immediately, then refresh it in the background.
    if (cached) {
      applyPrices(cached.prices, 'cache', cached.timestamp);
      setIsLoading(false);
    }

    try {
      const live = await getLivePrices();
      if (!hasRequiredPrices(live.prices)) {
        throw new Error('Market price response is incomplete.');
      }

      const timestamp = Date.now();
      const snapshot: AssetPriceCache = {
        prices: live.prices,
        timestamp,
        source: live.source,
      };
      memoryCache = snapshot;
      applyPrices(live.prices, live.source, timestamp);
      await AsyncStorage.setItem(STORAGE_KEYS.ARC_ASSET_PRICES, JSON.stringify(snapshot));
    } catch {
      if (cached) {
        applyPrices(cached.prices, 'cache', cached.timestamp);
        setError('Using cached market prices');
      } else {
        setError('Unable to load market prices');
      }
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [applyPrices]);

  useEffect(() => {
    void fetchPrices();
    timer.current = setInterval(() => { void fetchPrices(); }, PRICE_REFRESH_MS);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [fetchPrices]);

  return {
    btc,
    eth,
    usdc,
    eurc,
    isLoading,
    isRefreshing,
    error,
    source,
    updatedAt,
    refresh: fetchPrices,
  };
}
