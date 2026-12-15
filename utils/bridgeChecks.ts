import { formatUnits, parseUnits } from 'viem';
import { maxSpendableUsdcRaw } from './arcTransfer';

export function bridgeAmount(text: string) {
  const amount = text.trim().replace(',', '.').replace(/^\./, '0.');
  if (!/^\d{1,72}(?:\.\d{1,6})?$/.test(amount)) return null;
  const raw = parseUnits(amount, 6);
  return raw > 0n ? raw : null;
}

export function bridgeCapacity(raw: bigint | null, fromArc: boolean) {
  if (raw === null) return null;
  return fromArc ? maxSpendableUsdcRaw(raw) : raw;
}

export function bridgeAmounts(amountIn: bigint, fees: readonly { token: string; amount: string | null }[]) {
  let fee = 0n;
  for (const item of fees) {
    if (item.token !== 'USDC' || !item.amount || !/^\d+(?:\.\d{1,6}0*)?$/.test(item.amount)) {
      throw new Error('Bridge fee unavailable. Request a new quote.');
    }
    fee += parseUnits(item.amount, 6);
  }
  if (amountIn <= fee) throw new Error('Amount must cover the bridge fee.');
  return { fee, feeUsd: formatUnits(fee, 6), amountOut: amountIn - fee };
}

export function matchesBridgeReview(quote: {
  from: string; to: string; amountIn: bigint; sourceChainId: number; destinationChainId: number; expiresAt: number;
}, input: {
  from: string | null; to: string; amount: string; sourceChainId: number; destinationChainId: number;
}) {
  return quote.expiresAt > Date.now() && quote.from.toLowerCase() === input.from?.toLowerCase()
    && quote.to.toLowerCase() === input.to.toLowerCase()
    && quote.sourceChainId === input.sourceChainId && quote.destinationChainId === input.destinationChainId
    && quote.amountIn === bridgeAmount(input.amount);
}
