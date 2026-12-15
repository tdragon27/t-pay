// lib/viemClient.ts — v1.2.0
// ─────────────────────────────────────────────────────────────────────────────
// Viem public + wallet clients for Arc Testnet.
// FIXES:
//  • RPC URL validation with console warning when env var missing
//  • resetPublicClient() so callers can force reconnect after error
//  • createPublicClientForChain() for multi-chain reads
// ─────────────────────────────────────────────────────────────────────────────

import {
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  type PublicClient,
  type Transport,
  type Hex,
} from 'viem';
import { signingAccount } from '@/lib/signingAccount';
import { authorizeSigner, vaultTransferSigner } from '@/lib/wallet';
import type { VaultTransfer } from './vaultPolicy';
import { ARC_TESTNET_DEFAULTS, arcTestnet, resolveArcTestnetRpcUrl } from '@/constants/chains';

// ─── RPC URL with fallback ────────────────────────────────────────────────────

function getArcRpc(): string {
  return resolveArcTestnetRpcUrl(process.env.EXPO_PUBLIC_ARC_RPC_URL);
}

// Arc docs: https://docs.arc.io/arc/references/rpc-endpoints
// Keep requests serialized across hooks so balance/history polling cannot burst
// the public endpoint while a user-confirmed transaction is being prepared.
const ARC_RPC_FALLBACKS = [
  ARC_TESTNET_DEFAULTS.RPC_URL,
  'https://rpc.blockdaemon.testnet.arc.io',
  'https://rpc.drpc.testnet.arc.io',
  'https://rpc.quicknode.testnet.arc.io',
] as const;
const RPC_REQUEST_SPACING_MS = 180;
let rpcRequestQueue: Promise<void> = Promise.resolve();
let lastRpcRequestAt = 0;

export function getArcRpcUrls() {
  return Array.from(new Set([getArcRpc(), ...ARC_RPC_FALLBACKS]));
}

export interface ArcBalanceBatchToken {
  symbol: string;
  contractAddress: `0x${string}`;
}

export interface ArcBalanceBatchResult {
  balances: Record<string, bigint>;
  errors: Record<string, string>;
}

export async function readArcTokenBalancesBatch(
  address: `0x${string}`,
  tokens: readonly ArcBalanceBatchToken[],
  timeoutMs = 4_000,
): Promise<ArcBalanceBatchResult> {
  const callData = `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}`;
  const requests = tokens.map((token, index) => ({
    jsonrpc: '2.0',
    id: index + 1,
    method: 'eth_call',
    params: [{ to: token.contractAddress, data: callData }, 'latest'],
  }));

  const readFromEndpoint = async (url: string): Promise<ArcBalanceBatchResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requests),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`RPC returned HTTP ${response.status}`);

      const payload = await response.json();
      if (!Array.isArray(payload)) throw new Error('RPC did not accept the balance batch request.');

      const byId = new Map<number, any>(payload.map((item: any) => [Number(item.id), item]));
      const balances: Record<string, bigint> = {};
      const errors: Record<string, string> = {};

      tokens.forEach((token, index) => {
        const item = byId.get(index + 1);
        if (typeof item?.result === 'string') {
          try {
            balances[token.symbol] = BigInt(item.result);
            return;
          } catch {
            // Fall through to a per-token error below.
          }
        }
        errors[token.symbol] = item?.error?.message || 'Balance unavailable';
      });

      if (Object.keys(balances).length === 0) {
        throw new Error(Object.values(errors)[0] || 'RPC returned no token balances.');
      }
      return { balances, errors };
    } finally {
      clearTimeout(timer);
    }
  };

  // Read-only hydration races two official/community Arc endpoints so one slow
  // endpoint cannot block Home. Transaction submission still uses the ordered
  // viem fallback transport below.
  return new Promise((resolve, reject) => {
    const urls = getArcRpcUrls().slice(0, 2);
    let failures = 0;
    let lastError: unknown;

    urls.forEach((url) => {
      readFromEndpoint(url).then(resolve).catch((error) => {
        failures += 1;
        lastError = error;
        if (failures === urls.length) {
          reject(lastError instanceof Error ? lastError : new Error('Arc RPC balance request failed.'));
        }
      });
    });
  });
}

function enqueueRpcRequest<T>(request: () => Promise<T>): Promise<T> {
  const run = async () => {
    const waitMs = Math.max(0, RPC_REQUEST_SPACING_MS - (Date.now() - lastRpcRequestAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastRpcRequestAt = Date.now();
    return request();
  };
  const result = rpcRequestQueue.then(run, run);
  rpcRequestQueue = result.then(() => undefined, () => undefined);
  return result;
}

function scheduledHttp(url: string, timeout: number): Transport {
  const transport = http(url, { timeout, retryCount: 0 });
  return (options) => {
    const instance = transport(options);
    return {
      ...instance,
      request: (args) => enqueueRpcRequest(() => instance.request(args)),
    };
  };
}

export function createArcRpcTransport(timeout = 12_000) {
  return fallback(
    getArcRpcUrls().map((url) => scheduledHttp(url, timeout)),
    { rank: false, retryCount: 0 },
  );
}

// ─── Singleton public client ──────────────────────────────────────────────────

let _publicClient: PublicClient | null = null;

export function getPublicClient(): PublicClient {
  if (!_publicClient) {
    _publicClient = createPublicClient({
      chain: arcTestnet,
      transport: createArcRpcTransport(10_000),
    });
  }
  return _publicClient;
}

// ✅ FIX: Allow callers to reset singleton after RPC errors so next
// call rebuilds the client (e.g. after network reconnect).
export function resetPublicClient(): void {
  _publicClient = null;
}

// ✅ NEW: Create a standalone client for any chain by RPC URL.
// Used by useMultiChainBalance — avoids missing `chain` context errors.
export function createPublicClientForChain(
  rpcUrl:  string,
  chainDef?: Parameters<typeof createPublicClient>[0]['chain'],
): PublicClient {
  return createPublicClient({
    chain: chainDef,
    transport: http(rpcUrl, {
      timeout:    8_000,
      // ✅ FIX: retryCount 1 instead of 2 — avoids 24s worst-case on bad RPCs.
      // Callers should handle failure and show error/0 quickly.
      retryCount: 1,
      retryDelay: 800,
    }),
  });
}

// ─── Wallet client factory ────────────────────────────────────────────────────

export async function createVaultTransferClient(move: VaultTransfer, onSigned: (hash: Hex) => void) {
  return createWalletClient({
    account: await vaultTransferSigner(move, onSigned),
    chain: arcTestnet,
    transport: http(getArcRpc(), { retryCount: 0, timeout: 15_000 }),
  });
}

export function createArcWalletClient(privateKey: Hex) {
  const account = signingAccount(privateKey, authorizeSigner);
  return createWalletClient({
    account,
    chain:     arcTestnet,
    transport: createArcRpcTransport(15_000),
  });
}

// ─── ERC-20 ABI ───────────────────────────────────────────────────────────────

export const ERC20_ABI = [
  {
    name: 'balanceOf',
    type: 'function',
    stateMutability: 'view',
    inputs:  [{ name: 'account', type: 'address' }],
    outputs: [{ name: '',        type: 'uint256' }],
  },
  {
    name: 'allowance',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    name: 'approve',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    name: 'transfer',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to',     type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    name: 'decimals',
    type: 'function',
    stateMutability: 'view',
    inputs:  [],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    name: 'symbol',
    type: 'function',
    stateMutability: 'view',
    inputs:  [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    name: 'name',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    name: 'Transfer',
    type: 'event',
    inputs: [
      { name: 'from',  type: 'address', indexed: true  },
      { name: 'to',    type: 'address', indexed: true  },
      { name: 'value', type: 'uint256', indexed: false },
    ],
  },
] as const;
