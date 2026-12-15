import { useWalletStore } from '@/store/walletStore';
import { formatUnits, isHash, type Address } from 'viem';
import type { SwapEstimate } from '@circle-fin/app-kit';
import { SUPPORTED_ARC_TESTNET_TOKENS } from '@/constants/tokens';
import { assertReviewedSwap, checkSwapContext, checkSwapOutput, receivedSwapAmount, requiredSwapUsdcWei, swapAsset, swapUnits } from '@/utils/swapChecks';
import {
  ARC_CONTRACTS,
  FX_TOKENS,
  type FxExecutionMode,
  type FxQuoteSource,
  type FxTokenSymbol,
} from '@/constants/chains';
import {
  estimateArcStableSwapWithAppKit,
  executeArcStableSwapWithAppKit,
  isArcAppKitSwapAvailable,
} from '@/lib/arcAppKit';
import { ERC20_ABI, getPublicClient } from '@/lib/viemClient';
import { authorizeSigner, loadPrivateKey } from '@/lib/wallet';
import { convertUsdToLocal, getUsdToVndRate } from '@/services/fiatRateService';
import { friendlyFxError } from '@/utils/fxErrors';

export type LocalCurrency = 'USD' | 'VND';
export type FxProvider = 'stablefx' | 'dex';
export type QuoteRequestMode = 'EXACT_INPUT' | 'EXACT_OUTPUT';

export interface MarketTicker {
  symbol: FxTokenSymbol | 'BTC' | 'ETH';
  name: string;
  priceUsd: number | null;
  priceVnd: number | null;
  change24h: number;
  accent: string;
}

export interface FxQuote {
  readonly sender: Address;
  provider: FxProvider;
  source: FxQuoteSource;
  requestMode: QuoteRequestMode;
  fromToken: FxTokenSymbol;
  toToken: FxTokenSymbol;
  fromSymbol: FxTokenSymbol;
  toSymbol: FxTokenSymbol;
  inputAmount: number;
  expectedOut: number;
  minOut: number;
  maxIn?: number;
  rate: number;
  requiredUsdcWei: bigint;
  fees: NonNullable<SwapEstimate['fees']>;
  slippageBps: number;
  deadline: number;
  timestamp: number;
  localCurrency: LocalCurrency;
  amountIn: string;
  amountOut: string;
  amountInRaw: bigint;
  amountOutRaw: bigint;
  minOutRaw: bigint;
  maxInRaw?: bigint;
  expiresAt: number;
  note: string;
  routeId?: string;
  routeLabel?: string;
  routeSymbols?: string[];
  routePath?: `0x${string}`[];
}

export interface FxSwapResult {
  provider: FxProvider;
  source: FxQuoteSource;
  txHash: string;
  amountOut: string | null;
  quote: FxQuote;
}

const DEFAULT_DEADLINE_SECONDS = 90;
const DEFAULT_SLIPPAGE_BPS = 50;
const QUOTE_TIMEOUT_MS = 12_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const DISPLAY_USD: Partial<Record<FxTokenSymbol, number>> = {
  USDC: 1,
  USDT: 1,
  EURC: 1.08,
  DAI: 1,
  PYUSD: 1,
};

function displayUsd(symbol: FxTokenSymbol) {
  return DISPLAY_USD[symbol] ?? null;
}

function rawToNumber(raw: bigint, decimals: number) {
  return Number(formatUnits(raw, decimals));
}

function rawToDisplay(raw: bigint, decimals: number) {
  const maxDecimals = Math.min(decimals, 8);
  return rawToNumber(raw, decimals).toLocaleString('en-US', {
    minimumFractionDigits: decimals === 8 ? 6 : 2,
    maximumFractionDigits: maxDecimals,
  });
}

function decimalString(raw: bigint, decimals: number) {
  return formatUnits(raw, decimals);
}

function isDexConfigured(fromSymbol: FxTokenSymbol, toSymbol: FxTokenSymbol) {
  return Boolean(ARC_CONTRACTS.DEX_ROUTER && FX_TOKENS[fromSymbol].address && FX_TOKENS[toSymbol].address);
}

function resolveProvider(fromSymbol: FxTokenSymbol, toSymbol: FxTokenSymbol, override?: FxExecutionMode): FxProvider {
  if (override === 'dex') return 'dex';
  if (override === 'stablefx') return 'stablefx';
  return isArcAppKitSwapAvailable(fromSymbol, toSymbol) ? 'stablefx' : 'dex';
}

export function getArcSupportedFxTokenSymbols(): FxTokenSymbol[] {
  return SUPPORTED_ARC_TESTNET_TOKENS.map(t => t.symbol);
}

export function isLiveFxPairSupported(fromSymbol: FxTokenSymbol, toSymbol: FxTokenSymbol) {
  if (fromSymbol === toSymbol) return false;
  return isArcAppKitSwapAvailable(fromSymbol, toSymbol);
}

export async function fetchMarketTickers(): Promise<MarketTicker[]> {
  const rate = await getUsdToVndRate().catch(() => ({ usdToVndRate: 25500 }));
  return getArcSupportedFxTokenSymbols().map((symbol) => {
    const priceUsd = displayUsd(symbol);
    return {
      symbol,
      name: FX_TOKENS[symbol].name,
      priceUsd,
      priceVnd: priceUsd === null ? null : convertUsdToLocal(priceUsd, 'VND', rate.usdToVndRate),
      change24h: 0,
      accent: FX_TOKENS[symbol].accent,
    };
  });
}

export async function getFxQuote(input: {
  fromSymbol: FxTokenSymbol;
  toSymbol: FxTokenSymbol;
  amount: string;
  amountMode?: QuoteRequestMode;
  localCurrency?: LocalCurrency;
  slippageBps?: number;
  deadlineSeconds?: number;
  providerOverride?: FxExecutionMode;
}): Promise<FxQuote> {
  const fromToken = FX_TOKENS[input.fromSymbol];
  const toToken = FX_TOKENS[input.toSymbol];
  if (!fromToken || !toToken) throw new Error('Unsupported Arc Testnet asset.');
  if (!fromToken.address || !toToken.address) throw new Error('Selected token address is not configured for Arc Testnet.');
  if (input.fromSymbol === input.toSymbol) throw new Error('Choose two different assets to swap.');

  const requestMode = input.amountMode || 'EXACT_INPUT';
  const slippageBps = input.slippageBps ?? DEFAULT_SLIPPAGE_BPS;
  const deadline = Date.now() + (input.deadlineSeconds || DEFAULT_DEADLINE_SECONDS) * 1000;
  const provider = resolveProvider(input.fromSymbol, input.toSymbol, input.providerOverride);

  if (requestMode !== 'EXACT_INPUT') {
    throw new Error('Receive exact is not available for this route yet. Use Spend exact to continue.');
  }

  if (provider === 'dex' || !isArcAppKitSwapAvailable(input.fromSymbol, input.toSymbol)) {
    const dexHint = isDexConfigured(input.fromSymbol, input.toSymbol)
      ? 'A DEX router is configured, but DEX execution is not wired in this build.'
      : 'Set a valid Circle swap configuration to enable same-chain swaps.';
    throw new Error(`No connected Arc swap route is available for ${input.fromSymbol} -> ${input.toSymbol}. ${dexHint}`);
  }

  swapAsset(input.toSymbol);
  const amountInRaw = swapUnits(input.amount, swapAsset(input.fromSymbol).decimals);
  const sender = useWalletStore.getState().address;
  if (!sender) throw new Error('Open a wallet before requesting a quote.');
  await authorizeSigner(sender);

  try {
    const appKitQuote = await withTimeout(
      estimateArcStableSwapWithAppKit({
        address: sender,
        fromSymbol: input.fromSymbol,
        toSymbol: input.toSymbol,
        amount: decimalString(amountInRaw, fromToken.decimals),
        slippageBps,
      }),
      QUOTE_TIMEOUT_MS,
      'Swap quote timed out.',
    );

    if (useWalletStore.getState().address !== sender) throw new Error('Wallet changed. Request a fresh quote.');
    const { estimate } = appKitQuote;
    checkSwapContext(estimate, sender, input.fromSymbol, input.toSymbol, amountInRaw);
    const { amountOutRaw, minOutRaw } = checkSwapOutput(input.toSymbol, estimate.estimatedOutput, estimate.stopLimit, slippageBps);
    const inputAmount = rawToNumber(amountInRaw, fromToken.decimals);
    const expectedOut = rawToNumber(amountOutRaw, toToken.decimals);
    const minOut = rawToNumber(minOutRaw, toToken.decimals);
    const rate = inputAmount > 0 ? expectedOut / inputAmount : 0;
    return {
      provider,
      source: 'STABLEFX',
      requestMode,
      fromToken: input.fromSymbol,
      toToken: input.toSymbol,
      fromSymbol: input.fromSymbol,
      toSymbol: input.toSymbol,
      inputAmount,
      expectedOut,
      minOut,
      rate,
      requiredUsdcWei: requiredSwapUsdcWei({ fromToken: input.fromSymbol, amountInRaw, fees: estimate.fees ?? [] }),
      fees: estimate.fees ?? [],
      slippageBps,
      deadline,
      timestamp: Date.now(),
      localCurrency: input.localCurrency ?? 'USD',
      amountIn: rawToDisplay(amountInRaw, fromToken.decimals),
      amountOut: rawToDisplay(amountOutRaw, toToken.decimals),
      amountInRaw,
      amountOutRaw,
      minOutRaw,
      expiresAt: deadline,
      note: 'Quote powered by Circle on Arc Testnet. Review before confirming the swap.',
      sender,
      routeId: 'appkit-swap',
      routeLabel: 'Circle',
      routeSymbols: [input.fromSymbol, input.toSymbol],
    };
  } catch (err) {
    throw new Error(friendlyFxError(err, {
      fromSymbol: input.fromSymbol,
      toSymbol: input.toSymbol,
      fallback: 'Unable to fetch an Arc swap quote right now.',
    }));
  }
}

export async function executeFxSwap(input: {
  fromSymbol: FxTokenSymbol;
  toSymbol: FxTokenSymbol;
  amount: string;
  amountMode?: QuoteRequestMode;
  localCurrency?: LocalCurrency;
  slippageBps?: number;
  providerOverride?: FxExecutionMode;
  quote?: FxQuote;
}): Promise<FxSwapResult> {
  const sender = useWalletStore.getState().address;
  const quote = input.quote;
  if (!quote || input.amountMode === 'EXACT_OUTPUT') throw new Error('Review an exact-input quote before swapping.');
  if (!sender || quote.sender !== sender) throw new Error('Wallet changed. Request a fresh quote.');
  assertReviewedSwap(quote, sender, input);
  if (quote.requestMode !== 'EXACT_INPUT') throw new Error('Only Spend exact swaps can be executed in this App Kit build.');

  if (!isArcAppKitSwapAvailable(quote.fromToken, quote.toToken)) {
    throw new Error(`No live Arc App Kit swap route is available for ${quote.fromToken} -> ${quote.toToken}.`);
  }

  const fromToken = FX_TOKENS[quote.fromToken];
  const publicClient = getPublicClient();
  const [balanceRaw, nativeWei] = await withTimeout(Promise.all([
    publicClient.readContract({
      address: swapAsset(quote.fromToken).contractAddress, abi: ERC20_ABI, functionName: 'balanceOf', args: [sender],
    }),
    publicClient.getBalance({ address: sender }),
  ]), QUOTE_TIMEOUT_MS, 'Balance check timed out.').catch(() => {
    throw new Error('Could not verify funds on Arc. No swap was sent. Refresh balances and try again.');
  });
  if (balanceRaw < quote.amountInRaw) {
    throw new Error(
      `Insufficient ${quote.fromToken} balance. You have ${rawToDisplay(balanceRaw, fromToken.decimals)} ${quote.fromToken}, but need ${quote.amountIn} ${quote.fromToken}.`,
    );
  }

  if (nativeWei < requiredSwapUsdcWei(quote)) throw new Error('Keep enough USDC for the estimated network fee.');
  if (useWalletStore.getState().address !== sender) throw new Error('Wallet changed. Request a fresh quote.');
  assertReviewedSwap(quote, sender, input);
  const privateKey = await loadPrivateKey(sender);
  if (useWalletStore.getState().address !== sender) throw new Error('Wallet changed. Request a fresh quote.');
  assertReviewedSwap(quote, sender, input);
  try {
    const result = await executeArcStableSwapWithAppKit({
      privateKey,
      fromSymbol: quote.fromToken,
      toSymbol: quote.toToken,
      amount: decimalString(quote.amountInRaw, fromToken.decimals),
      slippageBps: quote.slippageBps,
      stopLimit: formatUnits(quote.minOutRaw, swapAsset(quote.toToken).decimals),
    });

    let amountOut: string | null = null;
    if (isHash(result.txHash) && result.result.progress.status === 'DONE') {
      try {
        checkSwapContext(result.result, sender, quote.fromToken, quote.toToken, quote.amountInRaw);
        const receipt = await withTimeout(publicClient.getTransactionReceipt({ hash: result.txHash }), 8_000, 'Receipt pending.');
        amountOut = receivedSwapAmount(receipt, result.txHash, sender, quote.toToken, quote.minOutRaw);
      } catch { /* Keep the hash for verification. Never substitute an estimated amount. */ }
    }
    return {
      provider: quote.provider,
      source: quote.source,
      txHash: result.txHash,
      amountOut,
      quote,
    };
  } catch (err) {
    throw new Error(friendlyFxError(err, {
      fromSymbol: quote.fromToken,
      toSymbol: quote.toToken,
      execution: true,
      fallback: 'Swap not confirmed. Check Activity before trying again.',
    }));
  }
}


