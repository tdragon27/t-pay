import { vaultRole, HOLD_RESTRICTED } from '@/lib/vaultPolicy';
import { useWalletStore } from '@/store/walletStore';
import { Platform } from 'react-native';
import {
  createPublicClient,
  encodeFunctionData,
  getAddress,
  http,
  parseAbi,
  stringToHex,
  type Address,
  type EIP1193Provider,
  type Hex,
} from 'viem';
import { signingAccount } from '@/lib/signingAccount';
import { authorizeSigner } from '@/lib/wallet';
import { INVOICE_ABI, ZERO_ADDRESS } from '@/constants/contracts';
import { createArcWalletClient, ERC20_ABI } from '@/lib/viemClient';
import { loadPrivateKey } from '@/lib/wallet';
import { ensureCriticalAuth } from '@/services/securityService';
import {
  GROUP_BATCH,
  GROUP_CHAIN_ID,
  GROUP_INVOICE_MANAGER,
  GROUP_RPC,
  GROUP_TAG,
  GROUP_USDC,
  type GroupHash,
  type GroupPass,
  type MyPass,
  type PassSummary,
  type GroupSeat,
  splitGroupTotal,
  validateGroupName,
} from '@/utils/groupPass';

export const client = createPublicClient({ transport: http(GROUP_RPC, { timeout: 6000, retryCount: 0 }) });
export const batchAbi = parseAbi([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
const tokenAbi = parseAbi(['function usdc() view returns (address)']);
const checkChainId = `0x${GROUP_CHAIN_ID.toString(16)}` as Hex;
const sessionKey = 'tpay_group_pass_web_session_v1';
export type Session = { address: Address; token: string; origin: string; kind: 'tpay' | 'browser' };
let currentSession: Session | undefined;
useWalletStore.subscribe((state, prior) => {
  if (!prior.address || (prior.address === state.address && prior.vault?.hold === state.vault?.hold)) return;
  currentSession = undefined;
  if (Platform.OS === 'web') {
    try { window.sessionStorage.removeItem(sessionKey); } catch { /* Storage unavailable. */ }
  }
});

export class GroupApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function groupPassOrigin(): string {
  const configured = process.env.EXPO_PUBLIC_GROUP_PASS_URL?.trim();
  if (configured) return new URL(configured).origin;
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  throw new Error(
    'Group Pass server is not configured. Open the Group Pass preview link or set EXPO_PUBLIC_GROUP_PASS_URL.',
  );
}

export function groupSession(address?: string | null): Session | undefined {
  const origin = groupPassOrigin();
  if (!currentSession && Platform.OS === 'web') {
    try {
      currentSession = JSON.parse(window.sessionStorage.getItem(sessionKey) ?? 'null') ?? undefined;
    } catch {
      /* Private mode can disable session storage. */
    }
  }
  if (currentSession && vaultRole(useWalletStore.getState().vault, currentSession.address) === 'Hold') return;
  return currentSession?.origin === origin &&
    (currentSession.kind !== 'tpay' || currentSession.address.toLowerCase() === useWalletStore.getState().address?.toLowerCase()) &&
    ['tpay', 'browser'].includes(currentSession.kind) &&
    (!address || currentSession.address.toLowerCase() === address.toLowerCase())
    ? currentSession
    : undefined;
}

export async function api<T>(path: string, data?: object, session?: Session): Promise<T> {
  if (session && vaultRole(useWalletStore.getState().vault, session.address) === 'Hold') throw new Error(HOLD_RESTRICTED);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);
  let response: Response;
  try {
    response = await fetch(`${groupPassOrigin()}/api/group-pass${path}`, {
      method: data ? 'POST' : 'GET',
      headers: {
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: controller.signal,
    });
  } catch {
    throw new Error('Could not reach the Group Pass server. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Open the dedicated Group Pass preview URL on port 8094.');
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && session) {
      if (currentSession?.token === session.token) currentSession = undefined;
      if (Platform.OS === 'web')
        try {
          window.sessionStorage.removeItem(sessionKey);
        } catch {
          /* Session was cleared in memory. */
        }
    }
    throw new GroupApiError(result.error || 'Group Pass request failed. Try again.', response.status);
  }
  return result as T;
}

type Signer = {
  address: Address;
  signMessage(message: string): Promise<Hex>;
  send(to: Address, data: Hex): Promise<Hex>;
};

function getInjectedProvider() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
  return (window as Window & { ethereum?: EIP1193Provider }).ethereum;
}
export function hasBrowserGroupWallet() {
  return Boolean(getInjectedProvider());
}

async function nativeSigner(): Promise<Signer> {
  if (!(await ensureCriticalAuth())) throw new Error('Unlock your T Pay wallet first.');
  const privateKey = await loadPrivateKey();
  if (!privateKey)
    throw new Error(
      'Open this checkout in a browser with a connected wallet, or use an active T Pay wallet.',
    );
  const account = signingAccount(privateKey, authorizeSigner);
  const wallet = createArcWalletClient(privateKey);
  if (wallet.chain.id !== GROUP_CHAIN_ID) throw new Error('Only Arc Testnet is supported.');
  return {
    address: account.address,
    signMessage: (message) => account.signMessage({ message }),
    send: (to, data) => wallet.sendTransaction({ to, data }),
  };
}

async function externalSigner(interactive: boolean): Promise<Signer> {
  const provider = getInjectedProvider();
  if (!provider) throw new Error('Open this link in your wallet browser or use the T Pay app.');
  const accounts = await provider.request({ method: interactive ? 'eth_requestAccounts' : 'eth_accounts' });
  if (!accounts[0]) throw new Error('Connect your browser wallet first.');
  const address = getAddress(accounts[0]);
  function checkRole() {
    if (vaultRole(useWalletStore.getState().vault, address) === 'Hold') throw new Error(HOLD_RESTRICTED);
  }
  checkRole();
  return {
    address,
    signMessage: async (message) => {
      checkRole();
      return provider.request({ method: 'personal_sign', params: [stringToHex(message), address] });
    },
    send: async (to, data) => {
      if ((await provider.request({ method: 'eth_chainId' })) !== checkChainId) {
        try {
          await provider.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: checkChainId }],
          });
        } catch (error) {
          if ((error as { code?: number }).code !== 4902) throw error;
          await provider.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: checkChainId,
                chainName: 'Arc Testnet',
                nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
                rpcUrls: [GROUP_RPC],
                blockExplorerUrls: ['https://explorer.testnet.arc.io'],
              },
            ],
          });
          await provider.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: checkChainId }],
          });
        }
      }
      const accountsNow = await provider.request({ method: 'eth_accounts' });
      if (
        accountsNow[0]?.toLowerCase() !== address.toLowerCase() ||
        (await provider.request({ method: 'eth_chainId' })) !== checkChainId
      )
        throw new Error('Verify that your wallet is still connected to Arc Testnet.');
      checkRole();
      return provider.request({
        method: 'eth_sendTransaction',
        params: [{ from: address, to, data, value: '0x0' }],
      });
    },
  };
}

async function signIn(signer: Signer, kind: Session['kind']): Promise<Session> {
  const saved = groupSession(signer.address);
  if (saved?.kind === kind) return saved;
  const origin = groupPassOrigin();
  const { nonce, message } = await api<{ nonce: string; message: string }>('/challenge', {
    address: signer.address,
  });
  const expected = `T Pay Group Pass\nSign in to ${origin} on Arc Testnet (5042002).\nThis signature does not move funds.\nWallet: ${signer.address.toLowerCase()}\nNonce: ${nonce}`;
  if (!/^[0-9a-f]{48}$/.test(nonce) || message !== expected)
    throw new Error('The wallet verification request was not recognized.');
  const signature = await signer.signMessage(message);
  const result = await api<{ token: string; address: Address }>('/session', { nonce, signature });
  if (result.address.toLowerCase() !== signer.address.toLowerCase())
    throw new Error('The signed wallet did not match.');
  if (kind === 'tpay') await authorizeSigner(signer.address);
  currentSession = { ...result, origin, kind };
  if (Platform.OS === 'web')
    try {
      window.sessionStorage.setItem(sessionKey, JSON.stringify(currentSession));
    } catch {
      /* Continue in memory. */
    }
  return currentSession;
}

export async function connectGroupWallet(kind: 'tpay' | 'browser'): Promise<Session> {
  return signIn(kind === 'browser' ? await externalSigner(true) : await nativeSigner(), kind);
}

let chainReady: Promise<void> | undefined;
export function verifyChain() {
  if (!chainReady)
    chainReady = Promise.all([
      client.getChainId(),
      client.readContract({ address: GROUP_INVOICE_MANAGER, abi: tokenAbi, functionName: 'usdc' }),
    ])
      .then(([id, token]) => {
        if (id !== GROUP_CHAIN_ID || token.toLowerCase() !== GROUP_USDC)
          throw new Error('Arc Testnet or USDC configuration could not be verified.');
      })
      .catch((error) => {
        chainReady = undefined;
        throw error;
      });
  return chainReady;
}

export function listMyPasses(session: Session) {
  return api<MyPass[]>('/tickets', undefined, session);
}
export function listGroupPasses(session: Session) {
  return api<PassSummary[]>('/groups', undefined, session);
}
export function groupPassHealth() {
  return api<{ chainId: number; site: string }>('/health');
}
export function publishGroupPass(hash: GroupHash, session: Session) {
  return api<GroupPass>('/groups', { hash }, session);
}
export function loadGroupPass(id: GroupHash, session?: Session) {
  return api<GroupPass>(`/groups/${id}`, undefined, session);
}
export function checkInGroupPass(id: GroupHash, code: string, session: Session, key?: string) {
  return api<{
    status: 'checked_in' | 'already_checked_in' | 'waiting';
    seat: number;
    time?: number;
    key?: string;
    expires?: number;
  }>(`/groups/${id}/check-in`, { code, key }, session);
}
export function consentToScan(id: GroupHash, seat: GroupSeat, approve: boolean, session: Session) {
  return api(`/groups/${id}/consent`, { invoiceId: seat.invoiceId, nonce: seat.scan?.id, approve }, session);
}
export async function actionSigner(session: Session) {
  const signer = session.kind === 'browser' ? await externalSigner(false) : await nativeSigner();
  if (signer.address.toLowerCase() !== session.address.toLowerCase())
    throw new Error('The connected wallet changed. Verify it again.');
  await verifyChain();
  return signer;
}
export function reconcileGroupSeat(id: GroupHash, invoiceId: string, session: Session, hash?: GroupHash) {
  return api<GroupPass>(`/groups/${id}/payment`, { invoiceId, hash }, session);
}

type NewGroup = { name: string; total: string; count: number; hours: number };
export async function estimateFee(tx: { account: Address; to: Address; data: Hex }) {
  const [gas, price] = await Promise.all([client.estimateGas(tx), client.getGasPrice()]);
  const raw = (gas * price + 999999999999n) / 1000000000000n;
  return `${raw / 1000000n}.${String(raw % 1000000n).padStart(6, '0')} USDC`;
}
export async function groupTransaction(input: NewGroup, account: Address) {
  const name = validateGroupName(input.name);
  const shares = splitGroupTotal(input.total, input.count);
  if (![1, 24, 72].includes(input.hours)) throw new Error('Choose a valid payment deadline.');
  await verifyChain();
  const dueAt = BigInt(Math.floor(Date.now() / 1000) + input.hours * 3600);
  // This tag is public. Derive it from the on-chain nonce so LAN HTTP works
  // even in browsers that do not expose Web Crypto outside secure contexts.
  const nonce = await client.getTransactionCount({ address: account, blockTag: 'pending' });
  const tag = GROUP_TAG + nonce.toString(16).padStart(32, '0');
  const calls = shares.map(
    (amount) =>
      ({
        target: GROUP_INVOICE_MANAGER,
        allowFailure: false,
        callData: encodeFunctionData({
          abi: INVOICE_ABI,
          functionName: 'createInvoice',
          args: [ZERO_ADDRESS, amount, dueAt, name, tag],
        }),
      }) as const,
  );
  return {
    to: GROUP_BATCH as Address,
    data: encodeFunctionData({ abi: batchAbi, functionName: 'aggregate3', args: [calls] }),
    account,
  };
}
export async function createGroupPass(
  input: NewGroup,
  session: Session,
  onSubmitted: (hash: GroupHash) => Promise<void>,
) {
  const signer = await actionSigner(session);
  const tx = await groupTransaction(input, signer.address);
  await client.call(tx);
  const hash = await signer.send(tx.to, tx.data);
  await onSubmitted(hash);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 18_000, pollingInterval: 1_000 });
  if (receipt.status !== 'success') throw new Error('Group creation reverted on Arc Testnet.');
  return publishGroupPass(hash, session);
}

export async function seatTransaction(group: GroupPass, seat: GroupSeat, account: Address) {
  await verifyChain();
  const id = BigInt(seat.invoiceId);
  const amount = BigInt(seat.amount);
  const payment = {
    address: GROUP_INVOICE_MANAGER,
    abi: INVOICE_ABI,
    functionName: 'payInvoice',
    args: [id],
    account,
  } as const;
  const [invoice, balance, allowance] = await Promise.all([
    client.readContract({
      address: GROUP_INVOICE_MANAGER,
      abi: INVOICE_ABI,
      functionName: 'getInvoice',
      args: [id],
    }),
    client.getBalance({ address: account }),
    client.readContract({
      address: GROUP_USDC,
      abi: ERC20_ABI,
      functionName: 'allowance',
      args: [account, GROUP_INVOICE_MANAGER],
    }),
  ]);
  if (
    invoice.status !== 0 ||
    invoice.amountUsdc !== amount ||
    invoice.creator.toLowerCase() !== group.merchant.toLowerCase() ||
    Number(invoice.dueAt) * 1000 !== group.dueAt
  )
    throw new Error(
      'This seat is already paid, expired, or its invoice changed. Refresh the group before paying.',
    );
  if (balance <= amount * 1_000_000_000_000n)
    throw new Error('You need enough test USDC for this seat and network fees.');
  const payData = encodeFunctionData(payment);
  const calls = [
    {
      target: GROUP_USDC,
      allowFailure: false,
      callData: encodeFunctionData({
        abi: ERC20_ABI,
        functionName: 'approve',
        args: [GROUP_INVOICE_MANAGER, amount],
      }),
    },
    { target: GROUP_INVOICE_MANAGER, allowFailure: false, callData: payData },
  ] as const;
  return {
    account,
    to: (allowance < amount ? GROUP_BATCH : GROUP_INVOICE_MANAGER) as Address,
    data:
      allowance < amount
        ? encodeFunctionData({ abi: batchAbi, functionName: 'aggregate3', args: [calls] })
        : payData,
  };
}
export async function payGroupSeat(
  group: GroupPass,
  seat: GroupSeat,
  session: Session,
  onSubmitted: (hash: GroupHash) => Promise<void>,
) {
  const signer = await actionSigner(session);
  const tx = await seatTransaction(group, seat, signer.address);
  await client.call(tx);
  const hash = await signer.send(tx.to, tx.data);
  await onSubmitted(hash);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 18_000, pollingInterval: 1000 });
  if (receipt.status !== 'success')
    throw new Error('Payment reverted on Arc Testnet. No check-in pass was issued.');
  return reconcileGroupSeat(group.id, seat.invoiceId, session, hash);
}

export function describeGroupError(error: unknown) {
  if (!(error instanceof Error)) return 'Something went wrong. Try again.';
  const message = (
    'shortMessage' in error && typeof error.shortMessage === 'string' ? error.shortMessage : error.message
  ).split('\n')[0];
  if (/denied|rejected/i.test(message)) return 'Wallet request rejected. Try again when ready.';
  return message.length < 260
    ? message
    : 'Could not complete the Arc Testnet request. Refresh the status before retrying.';
}
