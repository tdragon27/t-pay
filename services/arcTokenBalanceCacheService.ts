import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from '@/constants/STORAGE_KEYS';
import { SUPPORTED_ARC_TESTNET_TOKENS } from '@/constants/tokens';
import type { TokenBalanceMap } from '@/store/walletStore';
import { formatTokenAmount } from '@/utils/format';

interface PersistedTokenBalance {
  raw: string;
  updatedAt: number;
}

interface PersistedArcTokenBalances {
  address: string;
  balances: Record<string, PersistedTokenBalance>;
}

function keyFor(address: string) {
  return `${STORAGE_KEYS.ARC_TOKEN_BALANCES}_${address.toLowerCase()}`;
}

export async function saveArcTokenBalanceCache(address: string, balances: TokenBalanceMap) {
  const persisted: PersistedArcTokenBalances = {
    address: address.toLowerCase(),
    balances: {},
  };

  SUPPORTED_ARC_TESTNET_TOKENS.forEach((token) => {
    const balance = balances[token.symbol];
    if (balance?.raw != null && balance.updatedAt != null) {
      persisted.balances[token.symbol] = {
        raw: balance.raw.toString(),
        updatedAt: balance.updatedAt,
      };
    }
  });

  if (Object.keys(persisted.balances).length > 0) {
    await AsyncStorage.setItem(keyFor(address), JSON.stringify(persisted));
  }
}

export async function loadArcTokenBalanceCache(address: string): Promise<TokenBalanceMap | null> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(address));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedArcTokenBalances>;
    if (parsed.address?.toLowerCase() !== address.toLowerCase() || !parsed.balances) return null;

    let knownCount = 0;
    const balances = SUPPORTED_ARC_TESTNET_TOKENS.reduce((acc, token) => {
      const cached = parsed.balances?.[token.symbol];
      let tokenRaw: bigint | null = null;
      let updatedAt: number | null = null;

      try {
        if (cached && typeof cached.raw === 'string' && Number.isFinite(cached.updatedAt)) {
          tokenRaw = BigInt(cached.raw);
          updatedAt = Number(cached.updatedAt);
          knownCount += 1;
        }
      } catch {
        tokenRaw = null;
      }

      acc[token.symbol] = {
        symbol: token.symbol,
        raw: tokenRaw,
        formatted: tokenRaw == null
          ? '\u2014'
          : formatTokenAmount(tokenRaw, token.decimals, token.displayDecimals),
        isLoading: false,
        error: null,
        updatedAt,
      };
      return acc;
    }, {} as TokenBalanceMap);

    return knownCount > 0 ? balances : null;
  } catch {
    return null;
  }
}
