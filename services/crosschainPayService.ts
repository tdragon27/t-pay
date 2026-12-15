import { formatUnits } from 'viem';
import type { ChainBalance } from '@/hooks/useMultiChainBalance';

export type CrosschainPayMode = 'pay_on_arc' | 'fund_arc_first' | 'insufficient';

export interface CrosschainPayPlan {
  mode: CrosschainPayMode;
  arcAmount: string;
  externalAmount: string;
  missingAmount: string;
  suggestedSource?: ChainBalance;
  message: string;
}

export function buildCrosschainPayPlan(input: {
  requiredRaw: bigint;
  arcRaw: bigint;
  externalBalances: ChainBalance[];
}): CrosschainPayPlan {
  const chains = input.externalBalances.filter(b => !b.error && !b.isLoading && b.rawBalance > 0n);
  const total = chains.reduce((sum, b) => sum + b.rawBalance, 0n);
  const gap = input.requiredRaw > input.arcRaw ? input.requiredRaw - input.arcRaw : 0n;
  const amounts = {
    arcAmount: formatUnits(input.arcRaw, 6),
    externalAmount: formatUnits(total, 6),
    missingAmount: formatUnits(gap, 6),
  };
  if (input.requiredRaw <= 0n) return { ...amounts, mode: 'insufficient', message: 'Invalid invoice amount.' };
  if (!gap) return { ...amounts, mode: 'pay_on_arc', message: 'Invoice amount covered. Keep USDC for gas.' };

  // A single bridge transaction cannot spend the sum of balances across chains.
  const source = chains.filter(b => b.rawBalance >= gap)
    .sort((a, b) => a.rawBalance === b.rawBalance ? 0 : a.rawBalance > b.rawBalance ? -1 : 1)[0];
  if (!source) {
    const message = total >= gap ? 'No single source covers the shortfall. Fund Arc before paying.'
      : 'Additional USDC is required on Arc before paying.';
    return { ...amounts, mode: 'insufficient', message };
  }
  return {
    ...amounts, mode: 'fund_arc_first', suggestedSource: source,
    message: 'Shortfall: ' + amounts.missingAmount + ' USDC. Review fees before bridging from ' + source.chainName + '.',
  };
}
