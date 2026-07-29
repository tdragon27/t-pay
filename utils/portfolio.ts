import { formatUnits } from 'viem';
import { ARC_TESTNET_TOKENS, type SupportedArcTokenSymbol } from '../constants/tokens';

export type ArcAssetPricesUsd = Record<SupportedArcTokenSymbol, number | null>;

export interface PortfolioBalanceInput {
  raw: bigint | null;
}

export interface PortfolioValuation {
  totalUsd: number | null;
  isComplete: boolean;
}

export function calculateArcPortfolioValue(
  balances: Record<SupportedArcTokenSymbol, PortfolioBalanceInput>,
  pricesUsd: ArcAssetPricesUsd,
): PortfolioValuation {
  let totalUsd = 0;

  for (const symbol of Object.keys(ARC_TESTNET_TOKENS) as SupportedArcTokenSymbol[]) {
    const raw = balances[symbol]?.raw;
    if (raw === null || raw === undefined) return { totalUsd: null, isComplete: false };
    if (raw === 0n) continue;

    const priceUsd = pricesUsd[symbol];
    if (!Number.isFinite(priceUsd) || Number(priceUsd) <= 0) {
      return { totalUsd: null, isComplete: false };
    }

    const amount = Number(formatUnits(raw, ARC_TESTNET_TOKENS[symbol].decimals));
    if (!Number.isFinite(amount)) return { totalUsd: null, isComplete: false };
    totalUsd += amount * Number(priceUsd);
  }

  return { totalUsd, isComplete: true };
}
