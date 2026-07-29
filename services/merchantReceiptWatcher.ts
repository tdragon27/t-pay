import { ERC20_ABI, getPublicClient } from '@/lib/viemClient';

// New requests persist their exact creation block. This bounded fallback is
// only for legacy records and stays small enough for public RPC log limits.
const LEGACY_LOOKBACK_BLOCKS = 5_000n;

export interface MerchantReceiptWatchInput {
  tokenAddress: `0x${string}`;
  merchantAddress: `0x${string}`;
  amountRaw: string;
  createdBlockNumber?: string;
  excludedTxHashes?: Set<string>;
}

export interface ConfirmedMerchantTransfer {
  txHash: `0x${string}`;
  payerAddress?: `0x${string}`;
  blockNumber: bigint;
  blockTimestamp?: number;
}

/**
 * Finds a confirmed Arc ERC-20 transfer for a merchant request.
 * No client-provided status is trusted: token, receiver, exact base-unit
 * amount and the successful transaction receipt must all match onchain.
 */
export async function findConfirmedMerchantTransfer(
  input: MerchantReceiptWatchInput,
): Promise<ConfirmedMerchantTransfer | null> {
  let expectedAmount: bigint;
  try {
    expectedAmount = BigInt(input.amountRaw);
  } catch {
    return null;
  }
  if (expectedAmount <= 0n) return null;

  const client = getPublicClient();
  const latestBlock = await client.getBlockNumber();
  let fromBlock = latestBlock > LEGACY_LOOKBACK_BLOCKS
    ? latestBlock - LEGACY_LOOKBACK_BLOCKS
    : 0n;

  if (input.createdBlockNumber && /^\d+$/.test(input.createdBlockNumber)) {
    const createdBlock = BigInt(input.createdBlockNumber);
    if (createdBlock <= latestBlock) fromBlock = createdBlock;
  }

  const transferEvent = ERC20_ABI.find((item) => item.type === 'event' && item.name === 'Transfer');
  if (!transferEvent) throw new Error('ERC-20 transfer event is unavailable.');

  const logs = await client.getLogs({
    address: input.tokenAddress,
    event: transferEvent,
    args: { to: input.merchantAddress },
    fromBlock,
    toBlock: 'latest',
  });

  const candidates = logs
    .filter((log) => {
      const value = (log.args as { value?: bigint }).value ?? 0n;
      const hash = log.transactionHash?.toLowerCase();
      return Boolean(hash)
        && value === expectedAmount
        && !input.excludedTxHashes?.has(hash!);
    })
    .sort((left, right) => Number((left.blockNumber ?? 0n) - (right.blockNumber ?? 0n)));

  for (const log of candidates) {
    if (!log.transactionHash || !log.blockNumber) continue;
    const receipt = await client.getTransactionReceipt({ hash: log.transactionHash });
    if (receipt.status !== 'success') continue;

    let blockTimestamp: number | undefined;
    try {
      const block = await client.getBlock({ blockNumber: log.blockNumber });
      blockTimestamp = Number(block.timestamp) * 1000;
    } catch {
      // Receipt confirmation is authoritative; timestamp enrichment is optional.
    }

    return {
      txHash: log.transactionHash,
      payerAddress: (log.args as { from?: `0x${string}` }).from,
      blockNumber: log.blockNumber,
      blockTimestamp,
    };
  }

  return null;
}
