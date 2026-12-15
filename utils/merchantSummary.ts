import { formatUnits, parseUnits } from 'viem';
import { FX_TOKENS, type FxTokenSymbol } from '../constants/chains';

/** Keep token units separate; this is settlement volume, not a USD valuation. */
export function summarizeMerchantReceived(
  invoices: { tokenSymbol: FxTokenSymbol; amountRaw: string; amount: string }[],
) {
  if (!invoices.length) return '0 payments';
  const totals = new Map<FxTokenSymbol, bigint>();
  try {
    for (const invoice of invoices) {
      const raw = invoice.amountRaw
        ? BigInt(invoice.amountRaw)
        : parseUnits(invoice.amount, FX_TOKENS[invoice.tokenSymbol].decimals);
      totals.set(invoice.tokenSymbol, (totals.get(invoice.tokenSymbol) ?? 0n) + raw);
    }
    return [...totals]
      .map(([symbol, raw]) => `${formatUnits(raw, FX_TOKENS[symbol].decimals)} ${symbol}`)
      .join('\n');
  } catch {
    return `${invoices.length} payments`;
  }
}
