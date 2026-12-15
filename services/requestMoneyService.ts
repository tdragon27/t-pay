import { useWalletStore } from '@/store/walletStore';
import { ARC_TESTNET_DEFAULTS } from '@/constants/chains';
import {
  findArcTestnetTokenBySymbol,
  resolveArcTestnetTokenMetadata,
  type ArcTestnetTokenConfig,
} from '@/constants/tokens';
import { ERC20_ABI, getPublicClient } from '@/lib/viemClient';
import { recordActivity } from '@/services/activityService';
import {
  createPaymentIntent,
  getPaymentIntent,
  updatePaymentIntent,
  type PaymentIntent,
} from '@/services/paymentIntentService';
import {
  buildSmartQrLink,
  matchesPaymentRequestTransfer,
  paymentRequestAmountToBaseUnits,
} from '@/services/paymentRequestService';

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const LEGACY_LOOKBACK_BLOCKS = 2_000n;

export interface CreateRequestMoneyInput {
  amount: string;
  token: ArcTestnetTokenConfig;
  recipientAddress: `0x${string}`;
  label?: string;
}

function requestToken(intent: PaymentIntent) {
  return resolveArcTestnetTokenMetadata({
    symbol: intent.tokenSymbol || 'USDC',
    address: intent.tokenAddress,
    decimals: intent.tokenDecimals,
    chainId: intent.chainId,
  }) ?? findArcTestnetTokenBySymbol(intent.tokenSymbol || 'USDC');
}

export async function createRequestMoney(input: CreateRequestMoneyInput) {
  const amountBaseUnits = paymentRequestAmountToBaseUnits(input.amount, input.token.decimals);
  if (!amountBaseUnits || BigInt(amountBaseUnits) <= 0n) {
    throw new Error(`Enter a valid ${input.token.symbol} amount.`);
  }

  const client = getPublicClient();
  const createdBlockNumber = await client.getBlockNumber();
  return createPaymentIntent({
    type: 'request',
    amount: input.amount,
    amountBaseUnits,
    tokenSymbol: input.token.symbol,
    tokenAddress: input.token.contractAddress,
    tokenDecimals: input.token.decimals,
    receiverWallet: input.recipientAddress,
    chainId: input.token.chainId,
    status: 'pending',
    label: input.label?.trim() || `${input.token.symbol} payment request`,
    note: input.label?.trim() || undefined,
    createdBlockNumber: createdBlockNumber.toString(),
    paymentPurpose: 'request_money',
    sourceApp: 'T Pay',
    createdBy: 'user',
    riskLevel: 'low',
  });
}

export function buildRequestMoneyLink(intent: PaymentIntent) {
  const token = requestToken(intent);
  if (!token) throw new Error('This payment request token is not supported on Arc Testnet.');

  const amountBaseUnits = intent.amountBaseUnits
    ?? paymentRequestAmountToBaseUnits(intent.amount, token.decimals)
    ?? undefined;
  return buildSmartQrLink({
    type: 'request',
    requestId: intent.id,
    address: intent.receiverWallet,
    amount: intent.amount,
    amountBaseUnits,
    token: token.symbol,
    tokenAddress: token.contractAddress,
    tokenDecimals: token.decimals,
    chainId: token.chainId,
    label: intent.label ?? intent.note,
    createdAt: intent.createdAt,
    status: intent.status === 'confirmed' ? 'confirmed' : intent.status === 'expired' ? 'expired' : intent.status === 'cancelled' ? 'cancelled' : 'pending',
  });
}

export async function getRequestMoneyById(id: string) {
  const intent = await getPaymentIntent(id);
  return intent?.type === 'request' ? intent : null;
}

export async function refreshRequestMoneyStatus(id: string): Promise<PaymentIntent | null> {
  const intent = await getRequestMoneyById(id);
  if (!intent || intent.status === 'confirmed' || intent.status === 'expired' || intent.status === 'cancelled') return intent;
  if (intent.chainId !== ARC_TESTNET_DEFAULTS.CHAIN_ID) {
    throw new Error('Payment request is not for Arc Testnet.');
  }

  const token = requestToken(intent);
  if (!token || !intent.amountBaseUnits) {
    throw new Error('Payment request token metadata is incomplete.');
  }

  const client = getPublicClient();
  const latestBlock = await client.getBlockNumber();
  const createdBlock = intent.createdBlockNumber ? BigInt(intent.createdBlockNumber) : undefined;
  const fromBlock = createdBlock ?? (latestBlock > LEGACY_LOOKBACK_BLOCKS ? latestBlock - LEGACY_LOOKBACK_BLOCKS : 0n);
  const transferEvent = ERC20_ABI.find((item) => item.type === 'event' && item.name === 'Transfer');
  if (!transferEvent) throw new Error('ERC-20 transfer event is unavailable.');

  const logs = await client.getLogs({
    address: token.contractAddress,
    event: transferEvent,
    args: { to: intent.receiverWallet },
    fromBlock,
    toBlock: 'latest',
  });
  const expectedAmount = BigInt(intent.amountBaseUnits);
  const matching = logs
    .filter((log) => {
      const value = (log.args as { value?: bigint }).value ?? 0n;
      const observedRecipient = (log.args as { to?: string }).to ?? '';
      return Boolean(log.transactionHash) && matchesPaymentRequestTransfer({
        requestChainId: intent.chainId,
        observedChainId: ARC_TESTNET_DEFAULTS.CHAIN_ID,
        requestTokenAddress: token.contractAddress,
        observedTokenAddress: log.address,
        recipientAddress: intent.receiverWallet,
        observedRecipientAddress: observedRecipient,
        amountBaseUnits: expectedAmount.toString(),
        observedValue: value,
      });
    })
    .sort((left, right) => Number((left.blockNumber ?? 0n) - (right.blockNumber ?? 0n)));

  for (const log of matching) {
    const hash = log.transactionHash;
    if (!hash) continue;
    const receipt = await client.getTransactionReceipt({ hash });
    if (receipt.status !== 'success') continue;

    const sender = (log.args as { from?: `0x${string}` }).from;
    const confirmed = await updatePaymentIntent(intent.id, {
      status: 'confirmed',
      txHash: hash,
      senderWallet: sender,
      paidAt: Date.now(),
    });
    if (!confirmed) return null;
    if (confirmed.receiverWallet.toLowerCase() !== useWalletStore.getState().address?.toLowerCase()) return confirmed;

    await recordActivity({
      id: confirmed.id,
      type: 'receive',
      amount: confirmed.amount,
      token: confirmed.tokenSymbol,
      direction: 'incoming',
      status: 'confirmed',
      timestamp: confirmed.paidAt ?? Date.now(),
      txHash: hash,
      sourceFeature: 'receive',
      counterparty: sender,
      label: confirmed.label ?? `Received ${confirmed.tokenSymbol}`,
      paymentIntentId: confirmed.id,
      metadata: {
        requestId: confirmed.id,
        tokenAddress: token.contractAddress,
        tokenDecimals: token.decimals,
        amountBaseUnits: confirmed.amountBaseUnits,
      },
    });
    return confirmed;
  }

  return intent;
}

export function subscribeToRequestMoney(
  id: string,
  onUpdate: (intent: PaymentIntent | null) => void,
  onError?: (error: unknown) => void,
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
) {
  let active = true;
  const run = async () => {
    if (!active) return;
    try {
      const intent = await refreshRequestMoneyStatus(id);
      if (active) onUpdate(intent);
    } catch (error) {
      if (active) onError?.(error);
    }
  };

  void run();
  const timer = setInterval(() => void run(), intervalMs);
  return () => {
    active = false;
    clearInterval(timer);
  };
}
