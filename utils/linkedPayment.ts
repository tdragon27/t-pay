import { ARC_TESTNET_TOKENS, resolveArcTestnetTokenMetadata } from '../constants/tokens';
import { paymentRequestAmountToBaseUnits } from '../services/paymentRequestService';

export interface LinkedPaymentParams {
  address?: string;
  amount?: string;
  token?: string;
  tokenAddress?: string;
  tokenDecimals?: string;
  chainId?: string;
  amountBaseUnits?: string;
  requestId?: string;
  splitId?: string;
}

export function resolveLinkedPayment(params: LinkedPaymentParams) {
  const locked = Boolean(params.requestId || params.splitId || params.tokenAddress || params.amount || params.amountBaseUnits);
  const hasMetadata = Boolean(params.token || params.tokenAddress || params.tokenDecimals || params.chainId);
  // Legacy requests without metadata are USDC; malformed metadata never falls back.
  const token = hasMetadata
    ? resolveArcTestnetTokenMetadata({
        symbol: params.token ?? (!params.tokenAddress ? 'USDC' : undefined),
        address: params.tokenAddress,
        decimals: params.tokenDecimals,
        chainId: params.chainId,
      })
    : locked ? ARC_TESTNET_TOKENS.USDC : null;
  const amountRaw = params.amount && token
    ? paymentRequestAmountToBaseUnits(params.amount, token.decimals)
    : null;
  const invalid = ((hasMetadata || locked) && !token)
    || Boolean(params.splitId && token?.symbol !== 'USDC')
    || Boolean(params.amount && (!amountRaw || BigInt(amountRaw) <= 0n))
    || Boolean(params.amountBaseUnits && params.amountBaseUnits !== amountRaw);
  return { locked, token, invalid };
}

export function linkedPaymentError(
  params: LinkedPaymentParams,
  draft: { symbol: string; recipient: string; amount: string },
): string | null {
  const link = resolveLinkedPayment(params);
  if (link.invalid) return 'Payment link metadata is invalid or unsupported on Arc Testnet.';
  if (!link.locked || !link.token) return null;
  if (draft.symbol !== link.token.symbol) return `This request must be paid in ${link.token.symbol}.`;
  if (params.address && draft.recipient.toLowerCase() !== params.address.toLowerCase()) {
    return 'The recipient must match the payment request.';
  }
  if (params.amount && paymentRequestAmountToBaseUnits(draft.amount, link.token.decimals)
    !== paymentRequestAmountToBaseUnits(params.amount, link.token.decimals)) {
    return 'The amount must match the payment request.';
  }
  return null;
}
