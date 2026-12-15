// constants/tokens.ts
// Central Arc Testnet token registry for T Pay.
// Official sources verified on 2026-06-03:
// - USDC/EURC: https://docs.arc.io/arc/references/contract-addresses
// - cirBTC: https://developers.circle.com/assets/cirbtc-contract-addresses
// Onchain metadata was also verified through Arc Testnet RPC decimals()/symbol()/name().

import { ARC_TESTNET_DEFAULTS } from './chains';

export type SupportedArcTokenSymbol = 'USDC' | 'EURC' | 'cirBTC';

export interface ArcTestnetTokenConfig {
  chainId: number;
  symbol: SupportedArcTokenSymbol;
  name: string;
  displayName?: string;
  contractAddress: `0x${string}`;
  decimals: number;
  displayDecimals: number;
  iconLabel: string;
  accent: string;
  network: 'Arc Testnet';
  faucetSupported: true;
  verified: true;
  docsUrl: string;
}

export const ARC_TESTNET_TOKENS = {
  USDC: {
    chainId: ARC_TESTNET_DEFAULTS.CHAIN_ID,
    symbol: 'USDC',
    name: 'USDC',
    displayName: 'USD Coin',
    contractAddress: '0x3600000000000000000000000000000000000000',
    decimals: 6,
    displayDecimals: 2,
    iconLabel: '$',
    accent: '#6FA8FF',
    network: 'Arc Testnet',
    faucetSupported: true,
    verified: true,
    docsUrl: 'https://docs.arc.io/arc/references/contract-addresses',
  },
  EURC: {
    chainId: ARC_TESTNET_DEFAULTS.CHAIN_ID,
    symbol: 'EURC',
    name: 'EURC',
    displayName: 'Euro Coin',
    contractAddress: '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a',
    decimals: 6,
    displayDecimals: 2,
    iconLabel: 'E',
    accent: '#8B79FF',
    network: 'Arc Testnet',
    faucetSupported: true,
    verified: true,
    docsUrl: 'https://docs.arc.io/arc/references/contract-addresses',
  },
  cirBTC: {
    chainId: ARC_TESTNET_DEFAULTS.CHAIN_ID,
    symbol: 'cirBTC',
    name: 'Circle Wrapped Bitcoin',
    displayName: 'Circle Wrapped Bitcoin',
    contractAddress: '0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF',
    decimals: 8,
    displayDecimals: 6,
    iconLabel: 'B',
    accent: '#19E6FF',
    network: 'Arc Testnet',
    faucetSupported: true,
    verified: true,
    docsUrl: 'https://developers.circle.com/assets/cirbtc-contract-addresses',
  },
} as const satisfies Record<SupportedArcTokenSymbol, ArcTestnetTokenConfig>;

export const SUPPORTED_ARC_TESTNET_TOKENS = [
  ARC_TESTNET_TOKENS.USDC,
  ARC_TESTNET_TOKENS.EURC,
  ARC_TESTNET_TOKENS.cirBTC,
] as const;

export function isSupportedArcTokenSymbol(value: unknown): value is SupportedArcTokenSymbol {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ARC_TESTNET_TOKENS, value);
}

export function getArcTestnetToken(symbol: SupportedArcTokenSymbol): ArcTestnetTokenConfig {
  return ARC_TESTNET_TOKENS[symbol];
}

export function findArcTestnetTokenBySymbol(value?: string | null): ArcTestnetTokenConfig | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  return SUPPORTED_ARC_TESTNET_TOKENS.find((token) => token.symbol.toLowerCase() === normalized) ?? null;
}

export function findArcTestnetTokenByAddress(value?: string | null): ArcTestnetTokenConfig | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  return SUPPORTED_ARC_TESTNET_TOKENS.find((token) => token.contractAddress.toLowerCase() === normalized) ?? null;
}

export function resolveArcTestnetTokenMetadata(input: {
  symbol?: string | null;
  address?: string | null;
  decimals?: number | string | null;
  chainId?: number | string | null;
}): ArcTestnetTokenConfig | null {
  if (input.chainId != null && Number(input.chainId) !== ARC_TESTNET_DEFAULTS.CHAIN_ID) return null;

  const bySymbol = findArcTestnetTokenBySymbol(input.symbol);
  const byAddress = findArcTestnetTokenByAddress(input.address);
  if (input.symbol && !bySymbol) return null;
  if (input.address && !byAddress) return null;
  if (bySymbol && byAddress && bySymbol.symbol !== byAddress.symbol) return null;

  const token = byAddress ?? bySymbol;
  if (!token) return null;
  if (input.decimals != null && Number(input.decimals) !== token.decimals) return null;
  return token;
}
