import { walletScope } from '@/utils/walletScope';
import { useWalletStore } from '@/store/walletStore';
// services/bridgeService.ts - App Kit bridge job tracker
import AsyncStorage from '@react-native-async-storage/async-storage';
import { type Hex } from 'viem';
import { createArcWalletClient, getPublicClient, ERC20_ABI } from '@/lib/viemClient';
import { ARC_TESTNET_DEFAULTS, TOKEN_ADDRESSES, type BridgeChain } from '@/constants/chains';
import { getBridgeStatus, initiateBridge } from '@/lib/arcAppKit';
import { loadPrivateKey } from '@/lib/wallet';
import { parseUsdc, formatUsdc } from '@/utils/format';


export type BridgeStatus =
  | 'idle' | 'signing' | 'burning' | 'attesting' | 'minting' | 'success' | 'failed' | 'recovery_required';

export interface BridgeJob {
  owner?: string;
  scope?: string;
  id:           string;
  fromChainId:  number;
  toChain:      BridgeChain;
  amount:       string;
  destAddress:  string;
  status:       BridgeStatus;
  burnTxHash?:  string;
  mintTxHash?:  string;
  attestation?: string;
  error?:       string;
  createdAt:    number;
  updatedAt:    number;
  estimatedMs:  number;
}

export type BridgeStatusListener = (job: BridgeJob) => void;

const STORAGE_KEY       = 'tpay_bridge_jobs_v1';
const BRIDGE_TIMEOUT_MS = 120_000;

const CHAIN_ETA_MS: Record<number, number> = {
  84532:    25_000,
  11155111: 40_000,
  421614:   30_000,
  80002:    35_000,
};

function makeJobId(): string {
  return `bridge_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}


async function loadJobs(scope = walletScope()): Promise<BridgeJob[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY + scope);
    return raw ? (JSON.parse(raw) as BridgeJob[]) : [];
  } catch { return []; }
}

async function saveJob(job: BridgeJob): Promise<void> {
  try {
    const scope = job.scope ?? walletScope();
    const jobs  = await loadJobs(scope);
    const index = jobs.findIndex((j) => j.id === job.id);
    if (index >= 0) jobs[index] = job;
    else jobs.unshift(job);
    await AsyncStorage.setItem(STORAGE_KEY + scope, JSON.stringify(jobs.slice(0, 50)));
  } catch {}
}

class BridgeService {
  private listeners = new Map<string, BridgeStatusListener[]>();

  subscribe(jobId: string, cb: BridgeStatusListener): () => void {
    const list = this.listeners.get(jobId) ?? [];
    list.push(cb);
    this.listeners.set(jobId, list);
    return () => {
      const updated = (this.listeners.get(jobId) ?? []).filter((x) => x !== cb);
      this.listeners.set(jobId, updated);
    };
  }

  private emit(job: BridgeJob) {
    (this.listeners.get(job.id) ?? []).forEach((cb) => cb(job));
  }

  private async update(job: BridgeJob, patch: Partial<BridgeJob>): Promise<BridgeJob> {
    const updated = { ...job, ...patch, updatedAt: Date.now() };
    await saveJob(updated);
    this.emit(updated);
    return updated;
  }

  async getJobs(): Promise<BridgeJob[]> {
    return loadJobs();
  }

  getEstimatedMs(toChainId: number): number {
    return CHAIN_ETA_MS[toChainId] ?? 35_000;
  }

  async bridgeUSDC(
    toChain:     BridgeChain,
    amount:      string,
    destAddress: string,
    onStatus?:   BridgeStatusListener,
  ): Promise<BridgeJob> {
    const owner = useWalletStore.getState().address;
    if (!owner) throw new Error('Open your wallet first.');
    let job: BridgeJob = {
      owner, scope: walletScope(),
      id:          makeJobId(),
      fromChainId: ARC_TESTNET_DEFAULTS.CHAIN_ID,
      toChain,
      amount,
      destAddress,
      status:      'idle',
      createdAt:   Date.now(),
      updatedAt:   Date.now(),
      estimatedMs: this.getEstimatedMs(toChain.id),
    };

    await saveJob(job);
    if (onStatus) this.subscribe(job.id, onStatus);

    let timedOut = false;
    const timeoutHandle = setTimeout(async () => {
      timedOut = true;
      if (job.status !== 'success' && job.status !== 'failed' && job.status !== 'recovery_required') {
        job = await this.update(job, {
          status: 'recovery_required',
          error:  'Bridge submission is unresolved. Check the source transaction before taking another action.',
        });
      }
    }, BRIDGE_TIMEOUT_MS);

    try {
      job = await this.update(job, { status: 'signing' });

      const pk = await loadPrivateKey(owner);
      if (!pk) throw new Error('Wallet not found. Please re-import your wallet.');
      if (timedOut) return job;

      const amountBig = parseUsdc(amount);
      if (amountBig <= 0n) throw new Error('Amount must be greater than 0.');

      const publicClient = getPublicClient();
      const walletClient = createArcWalletClient(pk as Hex);
      const account      = walletClient.account!;

      const balance = await publicClient.readContract({
        address:      TOKEN_ADDRESSES.ARC_USDC,
        abi:          ERC20_ABI,
        functionName: 'balanceOf',
        args:         [account.address],
      }) as bigint;

      if (amountBig > balance) {
        throw new Error(
          `Insufficient balance: you have ${formatUsdc(balance)} USDC but tried to bridge ${amount} USDC.`
        );
      }
      if (timedOut) return job;

      job = await this.update(job, { status: 'burning' });
      const burnHash = await initiateBridge(pk, toChain.id, destAddress, amountBig);
      job = await this.update(job, { burnTxHash: burnHash, status: 'attesting' });
      if (timedOut) return job;

      const bridgeStatus = await getBridgeStatus(burnHash);
      if (bridgeStatus.status === 'failed') {
        throw new Error(bridgeStatus.message ?? 'Bridge failed.');
      }
      job = await this.update(job, {
        status: bridgeStatus.status === 'complete' ? 'success' : 'attesting',
      });
      return job;

    } catch (e: any) {
      if (timedOut) return job;
      const error = e?.shortMessage ?? e?.message ?? 'Bridge failed. Please try again.';
      console.error('[bridgeService] error:', error);
      job = await this.update(job, { status: 'failed', error });
      return job;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  async retryJob(jobId: string, onStatus?: BridgeStatusListener): Promise<BridgeJob | null> {
    const jobs = await loadJobs();
    const job  = jobs.find((j) => j.id === jobId);
    if (!job || job.status !== 'failed' || job.burnTxHash) return null;
    return this.bridgeUSDC(job.toChain, job.amount, job.destAddress, onStatus);
  }
}

export const bridgeService = new BridgeService();

