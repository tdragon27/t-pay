import { erc20Abi, formatUnits, maxUint256, parseEventLogs, parseUnits, type TransactionReceipt } from 'viem';
import { ARC_NATIVE_GAS_DECIMALS, usdcInterfaceRawToNativeWei } from './arcTransfer';
import { FX_TOKENS, type FxTokenSymbol } from '../constants/chains';
import { ARC_TESTNET_TOKENS, isSupportedArcTokenSymbol } from '../constants/tokens';

export function swapUnits(value: string, decimals: number) {
  const normalized = value.trim().replace(',', '.').replace(/^\./, '0.');
  if (!/^\d+(\.\d+)?$/.test(normalized) || normalized.length > 80 ||
      (normalized.split('.')[1]?.length ?? 0) > decimals) throw new Error('Invalid swap amount or decimal precision.');
  const raw = parseUnits(normalized, decimals);
  if (raw <= 0n || raw > maxUint256) throw new Error('Invalid swap amount.');
  return raw;
}

export function requiredSwapUsdcWei(input: {
  fromToken: FxTokenSymbol;
  amountInRaw: bigint;
  fees: readonly {type: string; token: string; amount: string | null}[];
}) {
  const principal = input.fromToken === 'USDC' ? usdcInterfaceRawToNativeWei(input.amountInRaw) : 0n;
  let gas = 0n;
  for (const fee of input.fees) {
    if (fee.type !== 'gas' || fee.token.toUpperCase() !== 'USDC' || fee.amount == null) continue;
    if (!/^0+(\.0+)?$/.test(fee.amount)) gas += swapUnits(fee.amount, ARC_NATIVE_GAS_DECIMALS);
  }
  // A missing estimate is not evidence that a zero gas balance can cover this swap.
  return principal + (gas || 1n);
}

export function swapAsset(symbol: FxTokenSymbol) {
  if (!isSupportedArcTokenSymbol(symbol)) throw new Error('Unsupported Arc Testnet token.');
  const token = ARC_TESTNET_TOKENS[symbol];
  if (FX_TOKENS[symbol].address.toLowerCase() !== token.contractAddress.toLowerCase() ||
      FX_TOKENS[symbol].decimals !== token.decimals) throw new Error('Token configuration does not match Arc Testnet.');
  return token;
}

type SwapContext = {
  fromAddress: string; toAddress: string; chainIn: string; chainOut: string;
  tokenIn: string; tokenOut: string; amountIn: string;
};

export function checkSwapContext(ctx: SwapContext, sender: string, from: FxTokenSymbol, to: FxTokenSymbol, amount: bigint) {
  if (ctx.chainIn !== 'Arc_Testnet' || ctx.chainOut !== 'Arc_Testnet' || from === to ||
      ctx.fromAddress.toLowerCase() !== sender.toLowerCase() || ctx.toAddress.toLowerCase() !== sender.toLowerCase() ||
      ctx.tokenIn.toUpperCase() !== from.toUpperCase() || ctx.tokenOut.toUpperCase() !== to.toUpperCase() ||
      swapUnits(ctx.amountIn, swapAsset(from).decimals) !== amount) {
    throw new Error('Swap details changed. Request a fresh quote.');
  }
}

export function checkSwapOutput(to: FxTokenSymbol, estimated: {token: string; amount: string},
  minimum: {token: string; amount: string}, slippageBps: number) {
  const token = swapAsset(to);
  const amountOutRaw = swapUnits(estimated.amount, token.decimals);
  const minOutRaw = swapUnits(minimum.amount, token.decimals);
  if (estimated.token.toUpperCase() !== to.toUpperCase() || minimum.token.toUpperCase() !== to.toUpperCase() ||
      !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10_000 ||
      minOutRaw > amountOutRaw || minOutRaw < amountOutRaw * BigInt(10_000 - slippageBps) / 10_000n) {
    throw new Error('Unexpected output token or minimum. Request a fresh quote.');
  }
  return { amountOutRaw, minOutRaw };
}

export function assertReviewedSwap(quote: {
  sender: string; fromToken: FxTokenSymbol; toToken: FxTokenSymbol; amountInRaw: bigint;
  minOutRaw: bigint; amountOutRaw: bigint; deadline: number; slippageBps: number;
}, sender: string, input: {fromSymbol: FxTokenSymbol; toSymbol: FxTokenSymbol; amount: string; slippageBps?: number}) {
  if (!Number.isFinite(quote.deadline) || Date.now() >= quote.deadline) throw new Error('Quote expired. Request a fresh quote.');
  if (quote.sender !== sender || quote.fromToken !== input.fromSymbol || quote.toToken !== input.toSymbol ||
      quote.fromToken === quote.toToken || quote.slippageBps !== (input.slippageBps ?? 50) ||
      quote.amountInRaw !== swapUnits(input.amount, swapAsset(input.fromSymbol).decimals) ||
      quote.minOutRaw <= 0n || quote.minOutRaw > quote.amountOutRaw ||
      !Number.isInteger(quote.slippageBps) || quote.slippageBps < 0 || quote.slippageBps > 10_000 ||
      quote.minOutRaw < quote.amountOutRaw * BigInt(10_000 - quote.slippageBps) / 10_000n) {
    throw new Error('Swap details changed. Request a fresh quote.');
  }
}

// A quoted amount is not a receipt. Count actual output token transfers to the reviewed wallet.
export function receivedSwapAmount(receipt: Pick<TransactionReceipt, 'status' | 'transactionHash' | 'logs'>,
  hash: string, owner: string, symbol: FxTokenSymbol, minimum: bigint) {
  if (receipt.status !== 'success' || receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) return null;
  const token = swapAsset(symbol);
  let net = 0n;
  for (const log of parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs, strict: true })) {
    if (log.removed || log.transactionHash?.toLowerCase() !== hash.toLowerCase() ||
        log.address.toLowerCase() !== token.contractAddress.toLowerCase()) continue;
    if (log.args.to.toLowerCase() === owner.toLowerCase()) net += log.args.value;
    if (log.args.from.toLowerCase() === owner.toLowerCase()) net -= log.args.value;
  }
  return net >= minimum && net > 0n ? formatUnits(net, token.decimals) : null;
}
