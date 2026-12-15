import { AppKit, type BridgeResult, type BridgeStep, type GetBalancesResult, type SwapEstimate, type SwapResult } from '@circle-fin/app-kit';
import { ArbitrumSepolia, ArcTestnet, BaseSepolia, EthereumSepolia, PolygonAmoy } from '@circle-fin/app-kit/chains';
import { ViemAdapter } from '@circle-fin/adapter-viem-v2';
import { createPublicClient, createWalletClient, fallback, formatUnits, http, isAddress, type Chain, type Hex } from 'viem';
import { signingAccount } from '@/lib/signingAccount';
import { authorizeSigner } from '@/lib/wallet';
import { bridgeAmounts, bridgeAmount } from '@/utils/bridgeChecks';
import { getArcRpcUrls } from '@/lib/viemClient';
import { Platform } from 'react-native';
import { arcTestnet, BRIDGE_CHAINS, type BridgeChain, type FxTokenSymbol } from '@/constants/chains';

// Arc docs used:
// - https://docs.arc.io/llms.txt
// - https://docs.arc.io/app-kit
// - https://docs.arc.io/app-kit/send
// - https://docs.arc.io/app-kit/bridge
// - https://docs.arc.io/app-kit/swap
// - https://docs.arc.io/app-kit/unified-balance
// - https://docs.arc.io/app-kit/references/supported-blockchains
// Arc guidance: prefer App Kit for bridge, swap, send, and unified balance.

type AppKitChainName =
  | 'Arc_Testnet'
  | 'Base_Sepolia'
  | 'Ethereum_Sepolia'
  | 'Arbitrum_Sepolia'
  | 'Polygon_Amoy_Testnet';

export interface BridgeQuote {
  from: string;
  to: string;
  expiresAt: number;
  gas: { step: string; chain: string; amount: string | null; token: string }[];
  sourceChainId: number;
  destinationChainId: number;
  amountIn: bigint;
  amountOut: bigint;
  estimatedTimeSeconds: number;
  fee: bigint;
  feeUsd: string;
  source: 'APP_KIT';
}

export interface BridgeStatus {
  status: 'pending' | 'attesting' | 'minting' | 'complete' | 'failed';
  sourceTxHash?: string;
  destinationTxHash?: string;
  message?: string;
}

export interface AppKitSwapQuote {
  estimate: SwapEstimate;
}

export interface AppKitSwapExecution {
  txHash: string;
  result: SwapResult;
}

export interface UnifiedBalanceChainAmount {
  chain: string;
  confirmedBalance: string;
  pendingBalance?: string;
}

let appKit: AppKit | null = null;
const bridgeStatusCache = new Map<string, BridgeStatus>();
const appKitSupportedChains = [ArcTestnet, BaseSepolia, EthereumSepolia, ArbitrumSepolia, PolygonAmoy];
const APP_KIT_KEY_PATTERN = /^KIT_KEY:[A-Za-z0-9._-]+:[A-Za-z0-9._-]+$/;
let circleBrowserFetchPatched = false;

function ensureCircleBrowserFetchCompatibility() {
  if (circleBrowserFetchPatched || Platform.OS !== 'web' || typeof globalThis.fetch !== 'function') return;

  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const requestUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    if (!requestUrl.startsWith('https://api.circle.com/')) {
      return originalFetch(input, init);
    }

    // App Kit adds X-User-Agent in browsers, while Circle's current CORS
    // preflight does not allow that header. Strip only this diagnostic header;
    // authorization and every request payload remain unchanged.
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    headers.delete('X-User-Agent');

    return originalFetch(input, { ...init, headers });
  }) as typeof fetch;
  circleBrowserFetchPatched = true;
}

class ReactNativePrivateKeyViemAdapter extends ViemAdapter<any> {
  async switchToChain(chain: any): Promise<void> {
    if (chain.type !== 'evm') {
      throw new Error(`ViemAdapter can only switch to EVM chains. Received: ${String(chain.type)} (${chain.name})`);
    }

    // React Native exposes a window-like global, but this private-key wallet is
    // not an injected browser wallet. Re-initialize the chain-specific client
    // instead of calling wallet_switchEthereumChain on the Arc RPC endpoint.
    await this.initializeWalletClient(chain);
  }
}

function appKitTransport(chain: Chain, readOnly: boolean) {
  if (chain.id === arcTestnet.id && readOnly) {
    return fallback(getArcRpcUrls().map(url => http(url, { timeout: 3_000, retryCount: 0 })), {
      rank: false, retryCount: 0,
    });
  }
  const url = chain.id === arcTestnet.id ? arcTestnet.rpcUrls.default.http[0] : chain.rpcUrls.default.http[0];
  if (!url) throw new Error('RPC not configured for this chain.');
  // Only read calls fail over. An uncertain broadcast must not trigger another submission.
  return http(url, { timeout: readOnly ? 10_000 : 15_000, retryCount: readOnly ? 1 : 0 });
}

export function getAppKitKey() {
  return (
    process.env.EXPO_PUBLIC_CIRCLE_APP_KIT_KEY?.trim() ||
    process.env.EXPO_PUBLIC_APP_KIT_PROJECT_ID?.trim()
  );
}

export function isValidAppKitKey(key = getAppKitKey()) {
  return Boolean(key && APP_KIT_KEY_PATTERN.test(key));
}

export function isArcAppKitConfigured() {
  return isValidAppKitKey();
}

export function getAppKit() {
  ensureCircleBrowserFetchCompatibility();
  if (!appKit) {
    appKit = new AppKit();
  }
  return appKit;
}

export function createArcAppKitAdapter(privateKey: string) {
  return appKitAdapter(signingAccount(normalizePrivateKey(privateKey), authorizeSigner));
}

function appKitAdapter(account: Hex | ReturnType<typeof signingAccount>) {
  return new ReactNativePrivateKeyViemAdapter(
    {
      getPublicClient: ({ chain }) =>
        createPublicClient({
          chain,
          transport: appKitTransport(chain, true),
        }),
      getWalletClient: ({ chain }) =>
        createWalletClient({
          account,
          chain,
          transport: appKitTransport(chain, false),
        }),
    },
    {
      addressContext: 'user-controlled',
      supportedChains: appKitSupportedChains,
    },
  );
}

export function appKitChainNameForChainId(chainId: number): AppKitChainName {
  switch (chainId) {
    case arcTestnet.id:
      return 'Arc_Testnet';
    case 84532:
      return 'Base_Sepolia';
    case 11155111:
      return 'Ethereum_Sepolia';
    case 421614:
      return 'Arbitrum_Sepolia';
    case 80002:
      return 'Polygon_Amoy_Testnet';
    default:
      throw new Error(`Unsupported App Kit chain id: ${chainId}`);
  }
}

export function chainIdForAppKitChainName(chain: string): number | null {
  switch (chain) {
    case 'Arc_Testnet':
      return arcTestnet.id;
    case 'Base_Sepolia':
      return 84532;
    case 'Ethereum_Sepolia':
      return 11155111;
    case 'Arbitrum_Sepolia':
      return 421614;
    case 'Polygon_Amoy_Testnet':
      return 80002;
    default:
      return null;
  }
}

export function isArcAppKitSwapAvailable(fromSymbol: FxTokenSymbol, toSymbol: FxTokenSymbol) {
  if (!isArcAppKitConfigured()) return false;
  if (fromSymbol === toSymbol) return false;

  // Arc App Kit supported-blockchains docs: Arc Testnet Swap supports USDC, EURC, and cirBTC.
  const supported = new Set<FxTokenSymbol>(['USDC', 'EURC', 'cirBTC']);
  return supported.has(fromSymbol) && supported.has(toSymbol);
}

function requireAppKitKey() {
  const key = getAppKitKey();
  if (!key) {
    throw new Error('Circle App Kit key is missing. Set EXPO_PUBLIC_CIRCLE_APP_KIT_KEY in .env and restart Expo.');
  }
  if (!isValidAppKitKey(key)) {
    throw new Error('Circle App Kit key has an invalid format. Use the KIT_KEY value from Circle Console and restart Expo.');
  }
  return key;
}

export async function sendUsdcWithAppKit(privateKey: string, toAddress: string, amountUsdc: string): Promise<string> {
  const kit = getAppKit();
  const adapter = createArcAppKitAdapter(privateKey);

  const step = await kit.send({
    from: { adapter, chain: 'Arc_Testnet' },
    to: toAddress,
    amount: amountUsdc,
    token: 'USDC',
  });

  const txHash = extractTxHashFromStep(step);
  if (!txHash) {
    throw new Error('App Kit send completed without a transaction hash.');
  }
  return txHash;
}

export interface GenericBridgeQuoteInput {
  sourceChainId: number;
  destinationChainId: number;
  amountUsdc: bigint;
  sourceAddress?: Hex;
  privateKey?: string;
  destinationAddress?: string;
}

export interface GenericBridgeExecutionInput extends Omit<GenericBridgeQuoteInput, 'privateKey'> {
  privateKey: string;
  destinationAddress: string;
}

export async function getUsdcBridgeQuote(input: GenericBridgeQuoteInput): Promise<BridgeQuote> {
  if (input.amountUsdc <= 0n) {
    throw new Error('Amount must be greater than 0.');
  }

  if (input.sourceChainId === input.destinationChainId) {
    throw new Error('Source and destination chains must be different.');
  }

  if (!input.privateKey && (!input.sourceAddress || !isAddress(input.sourceAddress))) {
    throw new Error('Open a wallet to get a bridge quote.');
  }

  try {
    const kit = getAppKit();
    const adapter = input.sourceAddress ? appKitAdapter(input.sourceAddress) : createArcAppKitAdapter(input.privateKey!);
    const sourceChain = appKitChainNameForChainId(input.sourceChainId);
    const destinationChain = appKitChainNameForChainId(input.destinationChainId);
    const amount = formatUnits(input.amountUsdc, 6);

    const estimate = await kit.estimateBridge({
      from: { adapter, chain: sourceChain },
      to: { adapter, chain: destinationChain, recipientAddress: input.destinationAddress },
      amount,
      token: 'USDC',
    });

    const from = estimate.source.address;
    const to = estimate.destination.recipientAddress ?? estimate.destination.address;
    if (estimate.token !== 'USDC' || bridgeAmount(estimate.amount) !== input.amountUsdc ||
        estimate.source.chain !== sourceChain || estimate.destination.chain !== destinationChain ||
        (input.sourceAddress && from.toLowerCase() !== input.sourceAddress.toLowerCase()) ||
        (input.destinationAddress && to.toLowerCase() !== input.destinationAddress.toLowerCase())) {
      throw new Error('Bridge details changed. Request another quote.');
    }

    return {
      from, to, expiresAt: Date.now() + 90_000,
      gas: estimate.gasFees.map(item => ({
        step: item.name, chain: item.blockchain, amount: item.fees?.fee ?? null, token: item.token,
      })),
      sourceChainId: input.sourceChainId,
      destinationChainId: input.destinationChainId,
      amountIn: input.amountUsdc,
      ...bridgeAmounts(input.amountUsdc, estimate.fees),
      estimatedTimeSeconds: estimatedBridgeSeconds(input.destinationChainId),
      source: 'APP_KIT',
    };
  } catch (error) {
    console.warn('[arcAppKit] bridge estimate failed:', compactError(error));
    throw new Error(`Live App Kit bridge quote unavailable: ${compactError(error)}`);
  }
}

export async function getBridgeQuote(
  destinationChainId: number,
  amountUsdc: bigint,
  privateKey?: string,
  destinationAddress?: string,
): Promise<BridgeQuote> {
  return getUsdcBridgeQuote({
    sourceChainId: arcTestnet.id,
    destinationChainId,
    amountUsdc,
    privateKey,
    destinationAddress,
  });
}

export async function bridgeUsdcWithAppKit(input: GenericBridgeExecutionInput): Promise<string> {
  if (input.amountUsdc <= 0n) {
    throw new Error('Amount must be greater than 0.');
  }

  if (input.sourceChainId === input.destinationChainId) {
    throw new Error('Source and destination chains must be different.');
  }

  const kit = getAppKit();
  const adapter = createArcAppKitAdapter(input.privateKey);
  const sourceChain = appKitChainNameForChainId(input.sourceChainId);
  const destinationChain = appKitChainNameForChainId(input.destinationChainId);
  const amount = formatUnits(input.amountUsdc, 6);

  const result = await kit.bridge({
    from: { adapter, chain: sourceChain },
    to: { adapter, chain: destinationChain, recipientAddress: input.destinationAddress },
    amount,
    token: 'USDC',
  });

  const sourceTxHash = extractBridgeSourceTxHash(result);
  const destinationTxHash = extractBridgeDestinationTxHash(result);

  if (!sourceTxHash) {
    const failedStep = result.steps.find((step) => step.state === 'error');
    throw new Error(failedStep?.errorMessage ?? 'App Kit bridge did not return a source transaction hash.');
  }

  bridgeStatusCache.set(sourceTxHash, {
    status: result.state === 'success' ? 'complete' : result.state === 'error' ? 'failed' : 'pending',
    sourceTxHash,
    destinationTxHash,
    message: result.state,
  });

  // A source burn may already exist even if destination minting failed.
  return sourceTxHash;
}

export async function initiateBridge(
  privateKey: string,
  destinationChainId: number,
  destinationAddress: string,
  amountUsdc: bigint,
): Promise<string> {
  return bridgeUsdcWithAppKit({
    privateKey,
    sourceChainId: arcTestnet.id,
    destinationChainId,
    destinationAddress,
    amountUsdc,
  });
}

export async function spendUnifiedUsdcWithAppKit(input: {
  privateKey: string;
  amountUsdc: string;
  recipientAddress: string;
  destinationChainId?: number;
}): Promise<string> {
  // Arc docs used: https://docs.arc.io/app-kit/unified-balance
  // Unified Balance spend lets USDC deposited across supported chains be spent on Arc.
  const kit = getAppKit();
  const adapter = createArcAppKitAdapter(input.privateKey);
  const destinationChain = appKitChainNameForChainId(input.destinationChainId ?? arcTestnet.id);
  const result = await (kit.unifiedBalance as any).spend({
    amount: input.amountUsdc,
    from: { adapter },
    to: {
      adapter,
      chain: destinationChain,
      recipientAddress: input.recipientAddress,
    },
  });

  const txHash = extractUnifiedBalanceTxHash(result);
  if (!txHash) {
    throw new Error('Unified Balance spend completed without a transaction hash.');
  }
  return txHash;
}

export async function getBridgeStatus(sourceTxHash: string): Promise<BridgeStatus> {
  return (
    bridgeStatusCache.get(sourceTxHash) ?? {
      status: 'pending',
      sourceTxHash,
      message: 'Bridge submitted. Re-open transaction details in ArcScan/App Kit history for live status.',
    }
  );
}

export async function estimateArcStableSwapWithAppKit(input: {
  address: Hex;
  fromSymbol: FxTokenSymbol;
  toSymbol: FxTokenSymbol;
  amount: string;
  slippageBps: number;
}): Promise<AppKitSwapQuote> {
  if (!isArcAppKitSwapAvailable(input.fromSymbol, input.toSymbol)) {
    throw new Error(`App Kit swap route ${input.fromSymbol} -> ${input.toSymbol} is not configured.`);
  }

  try {
    const kit = getAppKit();
    const adapter = appKitAdapter(input.address);
    const estimate = await kit.estimateSwap({
      from: { adapter, chain: 'Arc_Testnet' },
      tokenIn: input.fromSymbol,
      tokenOut: input.toSymbol,
      amountIn: input.amount,
      config: {
        kitKey: requireAppKitKey(),
        slippageBps: input.slippageBps,
      },
    });

    return { estimate };
  } catch (error) {
    console.warn('[arcAppKit] swap estimate failed:', compactError(error));
    throw error;
  }
}

export async function executeArcStableSwapWithAppKit(input: {
  privateKey: string;
  fromSymbol: FxTokenSymbol;
  toSymbol: FxTokenSymbol;
  amount: string;
  slippageBps: number;
  stopLimit: string;
}): Promise<AppKitSwapExecution> {
  if (!isArcAppKitSwapAvailable(input.fromSymbol, input.toSymbol)) {
    throw new Error(`App Kit swap route ${input.fromSymbol} -> ${input.toSymbol} is not configured.`);
  }

  let result: SwapResult;
  try {
    const kit = getAppKit();
    const adapter = createArcAppKitAdapter(input.privateKey);
    result = await kit.swap({
      from: { adapter, chain: 'Arc_Testnet' },
      tokenIn: input.fromSymbol,
      tokenOut: input.toSymbol,
      amountIn: input.amount,
      config: {
        kitKey: requireAppKitKey(),
        slippageBps: input.slippageBps,
        stopLimit: input.stopLimit,
      },
    });
  } catch (error) {
    console.warn('[arcAppKit] swap execution failed:', compactError(error));
    throw error;
  }

  if (!result.txHash) {
    throw new Error('App Kit swap completed without a transaction hash.');
  }

  return {
    txHash: result.txHash,
    result,
  };
}

export async function fetchUnifiedUsdcBalances(input: {
  address?: string;
  privateKey?: string;
  chains?: AppKitChainName[];
}): Promise<{
  totalConfirmedBalance: string;
  totalPendingBalance?: string;
  chains: UnifiedBalanceChainAmount[];
  raw: GetBalancesResult;
}> {
  const kit = getAppKit();
  const chains = input.chains ?? ['Base_Sepolia', 'Ethereum_Sepolia', 'Arbitrum_Sepolia', 'Polygon_Amoy_Testnet'];
  const source = input.privateKey
    ? { adapter: createArcAppKitAdapter(input.privateKey), chains }
    : { address: input.address, chains };

  if (!input.privateKey && !input.address) {
    throw new Error('Address or private key is required for unified balance.');
  }

  const raw = await kit.unifiedBalance.getBalances({
    token: 'USDC',
    sources: source,
    includePending: true,
    networkType: 'testnet',
  });

  const chainRows = raw.breakdown.flatMap((account) =>
    account.breakdown.map((item) => ({
      chain: String(item.chain),
      confirmedBalance: item.confirmedBalance,
      pendingBalance: item.pendingBalance,
    })),
  );

  return {
    totalConfirmedBalance: raw.totalConfirmedBalance,
    totalPendingBalance: raw.totalPendingBalance,
    chains: chainRows,
    raw,
  };
}

export async function requestPaymasterSponsorship(userOpHash: string): Promise<{ paymasterData: string } | null> {
  try {
    const res = await fetch(
      `${process.env.EXPO_PUBLIC_CIRCLE_PAYMASTER_URL ?? 'https://paymaster.arc.network/v1/sponsor'}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getAppKitKey() ?? ''}`,
        },
        body: JSON.stringify({ userOpHash }),
      },
    );
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function extractUnifiedBalanceTxHash(result: any): string | undefined {
  if (!result) return undefined;
  return (
    result.txHash ??
    result.transactionHash ??
    result.hash ??
    result.steps?.find((step: any) => step?.txHash)?.txHash ??
    result.transactions?.find((tx: any) => tx?.txHash || tx?.hash)?.txHash ??
    result.transactions?.find((tx: any) => tx?.txHash || tx?.hash)?.hash
  );
}
function normalizePrivateKey(privateKey: string): Hex {
  const trimmed = privateKey.trim();
  return (trimmed.startsWith('0x') ? trimmed : `0x${trimmed}`) as Hex;
}

function estimatedBridgeSeconds(destinationChainId: number) {
  switch (destinationChainId) {
    case 84532:
      return 25;
    case 11155111:
      return 40;
    case 421614:
      return 30;
    case 80002:
      return 35;
    default:
      return 30;
  }
}

function extractTxHashFromStep(step: BridgeStep | undefined) {
  return step?.txHash;
}

function extractBridgeSourceTxHash(result: BridgeResult) {
  return (
    findStepTxHash(result.steps, ['burn', 'deposit', 'send'])
  );
}

function extractBridgeDestinationTxHash(result: BridgeResult) {
  return findStepTxHash(result.steps, ['mint', 'destination', 'receive']);
}

function findStepTxHash(steps: BridgeStep[], names: string[]) {
  return steps.find((step) => {
    const name = step.name.toLowerCase();
    return step.txHash && names.some((candidate) => name.includes(candidate));
  })?.txHash;
}

function compactError(error: unknown) {
  const raw = (error as any)?.shortMessage ?? (error as any)?.message ?? String(error ?? 'Unknown error');
  return raw
    .replace(/KIT_KEY:[A-Za-z0-9._-]+:[A-Za-z0-9._-]+/g, '[REDACTED]')
    .split('\n')[0]
    .slice(0, 240);
}

export { BRIDGE_CHAINS };
export type { BridgeChain };





