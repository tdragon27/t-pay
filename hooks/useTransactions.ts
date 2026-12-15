import { walletScope } from '@/utils/walletScope';
import { useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getPublicClient, ERC20_ABI } from '@/lib/viemClient';
import { SUPPORTED_ARC_TESTNET_TOKENS } from '@/constants/tokens';
import {
  saveCachedTransactions,
  loadCachedTransactions,
  type CachedTransaction,
} from '@/utils/storage';
import { useWalletStore } from '@/store/walletStore';
import { formatUnits } from 'viem';
import { mergeCachedTransactions } from '@/utils/transactionHistory';

interface BridgeJob {
  id: string;
  burnTxHash?: string;
  destAddress: string;
  amount: string;
  status: string;
  createdAt: number;
}

interface FaucetResult {
  txHash?: string;
  amount: string;
  chainId: number;
  timestamp: number;
  status: string;
}

const TX_LOOKBACK_BLOCKS = 2_000n;

function compactErrorMessage(error: unknown): string {
  const raw = (error as any)?.shortMessage || (error as any)?.message || String(error || 'Unknown error');
  const firstLine = raw.split('\n')[0]?.trim() || 'Unknown error';

  if (firstLine.includes('404')) return 'RPC endpoint returned 404';
  if (firstLine.toLowerCase().includes('timed out')) return 'RPC request timed out';
  if (firstLine.toLowerCase().includes('fetch failed')) return 'RPC request failed';

  return firstLine.length > 140 ? `${firstLine.slice(0, 137)}...` : firstLine;
}

async function buildOnChainTransactions(address: `0x${string}`): Promise<CachedTransaction[]> {
  const client = getPublicClient();
  const latestBlock = await client.getBlockNumber();
  const fromBlock = latestBlock > TX_LOOKBACK_BLOCKS ? latestBlock - TX_LOOKBACK_BLOCKS : 0n;
  const transferEvent = ERC20_ABI.find((item: any) => item.type === 'event' && item.name === 'Transfer') as any;

  // Query each centrally verified Arc Testnet asset. A single RPC failure
  // must not hide the rest of the wallet history or the local cache.
  const tokenLogGroups = await Promise.all(
    SUPPORTED_ARC_TESTNET_TOKENS.map(async (token) => {
      try {
        const [sentLogs, receivedLogs] = await Promise.all([
          client.getLogs({
            address: token.contractAddress,
            event: transferEvent,
            args: { from: address },
            fromBlock,
            toBlock: 'latest',
          }),
          client.getLogs({
            address: token.contractAddress,
            event: transferEvent,
            args: { to: address },
            fromBlock,
            toBlock: 'latest',
          }),
        ]);
        return { token, entries: [...sentLogs, ...receivedLogs] };
      } catch {
        return { token, entries: [] as any[] };
      }
    }),
  );

  const logs = tokenLogGroups.flatMap(({ token, entries }) => entries
    .filter((log) => log.transactionHash && log.blockNumber)
    .map((log) => ({ token, log })));
  const blockNumbers = Array.from(new Set(logs.map(({ log }) => log.blockNumber!.toString())));
  const blockTimestamps = new Map<string, number>();

  for (const blockNumber of blockNumbers) {
    const block = await client.getBlock({ blockNumber: BigInt(blockNumber) });
    blockTimestamps.set(blockNumber, Number(block.timestamp));
  }

  const normalizedAddress = address.toLowerCase();

  return logs.map(({ token, log }) => {
    const args = (log as any).args ?? {};
    const from = String(args.from ?? '').toLowerCase();
    const value = (args.value ?? 0n) as bigint;
    const isSend = from === normalizedAddress;
    const timestamp = blockTimestamps.get(log.blockNumber!.toString()) ?? Math.floor(Date.now() / 1000);

    return {
      hash: log.transactionHash!,
      from: String(args.from ?? ''),
      to: String(args.to ?? ''),
      value: formatUnits(value, token.decimals),
      amountBaseUnits: value.toString(),
      tokenDecimals: token.decimals,
      tokenAddress: token.contractAddress,
      logIndex: log.logIndex ?? undefined,
      token: token.symbol,
      timestamp,
      status: 'success',
      type: isSend ? 'send' : 'receive',
    } satisfies CachedTransaction;
  });
}

export function useTransactions() {
  const { address, setTransactions, setTransactionsLoading } = useWalletStore();

  const fetchTransactions = useCallback(async () => {
    const current = () => useWalletStore.getState().address === address;
    if (!current()) return;
    const scope = walletScope();
    if (!address) {
      setTransactionsLoading(false);
      return;
    }

    setTransactionsLoading(true);

    try {
      const cached = await loadCachedTransactions(address);
      if (!current()) return;
      if (cached.length > 0) {
        setTransactions(cached);
      }

      const onChainTxs = await buildOnChainTransactions(address);
      const rawBridge = await AsyncStorage.getItem('tpay_bridge_jobs_v1' + scope);
      const bridgeJobs: BridgeJob[] = rawBridge ? JSON.parse(rawBridge) : [];
      const rawFaucet = await AsyncStorage.getItem('tpay_faucet_history_v1' + scope);
      const faucetHistory: FaucetResult[] = rawFaucet ? JSON.parse(rawFaucet) : [];

      const bridgeTxs: CachedTransaction[] = bridgeJobs
        .filter((job) => Boolean(job.burnTxHash) && (job.status === 'success' || job.status === 'failed'))
        .map((job) => ({
          hash: job.burnTxHash!,
          from: address,
          to: job.destAddress,
          value: job.amount,
          token: 'USDC',
          timestamp: Math.floor(job.createdAt / 1000),
          status: job.status === 'success' ? 'success' : 'failed',
          type: 'bridge' as const,
        }));

      const faucetTxs: CachedTransaction[] = faucetHistory
        .filter(
          (faucet) =>
            faucet.status === 'success' &&
            Boolean(faucet.txHash) &&
            faucet.chainId === 5042002,
        )
        .map((faucet) => ({
          hash: faucet.txHash!,
          from: 'faucet',
          to: address,
          value: faucet.amount,
          token: 'USDC',
          timestamp: Math.floor(faucet.timestamp / 1000),
          status: faucet.status === 'success' ? 'success' : 'failed',
          type: 'receive' as const,
        }));

      const merged = mergeCachedTransactions(onChainTxs, [...bridgeTxs, ...faucetTxs, ...cached])
        .slice(0, 50);

      if (!current()) return;
      setTransactions(merged);
      await saveCachedTransactions(address, merged);
    } catch (error) {
      console.warn('[useTransactions] fetch error:', compactErrorMessage(error));
    } finally {
      if (current()) setTransactionsLoading(false);
    }
  }, [address, setTransactions, setTransactionsLoading]);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  return { refetch: fetchTransactions };
}
