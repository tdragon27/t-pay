import test from 'node:test';
import assert from 'node:assert/strict';
import { ARC_TESTNET_TOKENS } from '../constants/tokens';
import { linkedPaymentError, resolveLinkedPayment } from '../utils/linkedPayment';
import fs from 'node:fs';
import path from 'node:path';
import type { CachedTransaction } from '../utils/storage';
import { exactTransactionAmount, mergeCachedTransactions, timestampMillis } from '../utils/transactionHistory';
import { buildHistoryRows } from '../utils/historyRows';
import { dedupeByActivityKey } from '../utils/tpayLogic';
import { createSharedPoller } from '../utils/sharedPoller';
import { emitWalletRefresh, subscribeWalletRefresh } from '../services/walletRefreshEvents';

const recipient = '0x1111111111111111111111111111111111111111';
const eurcRequest = {
  address: recipient, amount: '10', requestId: 'request-example', token: 'EURC',
  tokenAddress: ARC_TESTNET_TOKENS.EURC.contractAddress,
  tokenDecimals: '6', chainId: String(ARC_TESTNET_TOKENS.EURC.chainId), amountBaseUnits: '10000000',
};

test('EURC payment stays locked even when USDC is the only funded token', () => {
  const link = resolveLinkedPayment(eurcRequest);
  assert.equal(link.locked, true);
  assert.equal(link.token?.symbol, 'EURC');
  assert.equal(link.invalid, false);
  assert.match(linkedPaymentError(eurcRequest, { symbol: 'USDC', recipient, amount: '10' })!, /EURC/);
  assert.equal(linkedPaymentError(eurcRequest, { symbol: 'EURC', recipient, amount: '10.000000' }), null);
});

test('final payment validation rejects changed amount, recipient, chain and metadata', () => {
  assert.match(linkedPaymentError(eurcRequest, { symbol: 'EURC', recipient, amount: '1' })!, /amount/);
  assert.match(linkedPaymentError(eurcRequest, { symbol: 'EURC', recipient: '0x2222', amount: '10' })!, /recipient/);
  for (const update of [{ chainId: '1' }, { tokenDecimals: '18' }, { amountBaseUnits: '1' }, { token: 'FAKE' }, { amount: '0' }]) {
    assert.equal(resolveLinkedPayment({ ...eurcRequest, ...update }).invalid, true);
  }
});

test('legacy requests use USDC; normal send shortcuts remain editable', () => {
  assert.equal(resolveLinkedPayment({ address: recipient, amount: '5', requestId: 'old' }).token?.symbol, 'USDC');
  assert.equal(resolveLinkedPayment({ splitId: 'bill' }).token?.symbol, 'USDC');
  assert.equal(resolveLinkedPayment({ ...eurcRequest, splitId: 'bill' }).invalid, true);
  assert.equal(resolveLinkedPayment({ token: 'EURC' }).locked, false);
  assert.equal(resolveLinkedPayment({}).invalid, false);
});

test('Smart QR Split delegates to the persisted bill flow, not a synthetic ID', () => {
  const source = fs.readFileSync(path.join(__dirname, '../app/smart-qr.tsx'), 'utf8');
  assert.match(source, /if \(nextMode === 'split'\)\s*\{\s*router.push\('\/split-bill'\)/);
  assert.ok(!source.includes('split_${Date.now()}'));
  assert.ok(!source.includes("type: 'split'"));
});

const transfer: CachedTransaction = {
  hash: '0xABC', from: recipient, to: '0x2222222222222222222222222222222222222222',
  token: 'cirBTC', value: '0.000000', amountBaseUnits: '1', tokenDecimals: 8,
  logIndex: 0, type: 'send', status: 'success', timestamp: 1_800_000_000,
};

test('history preserves 1 base unit and large balances without floating-point rounding', () => {
  assert.equal(exactTransactionAmount(transfer), '0.00000001');
  assert.equal(exactTransactionAmount({ ...transfer, amountBaseUnits: '1000001', tokenDecimals: 6 }), '1.000001');
  assert.equal(exactTransactionAmount({ ...transfer, amountBaseUnits: '123456789123456789123456789', tokenDecimals: 18 }), '123456789.123456789123456789');
  assert.equal(exactTransactionAmount({ ...transfer, amountBaseUnits: undefined, value: '5.00' }), '5.00');
});

test('onchain event merge preserves swap legs, removes duplicate logs and replaces rounded cache', () => {
  const incoming = { ...transfer, logIndex: 1, token: 'EURC', tokenDecimals: 6, amountBaseUnits: '1000000', type: 'receive' as const };
  const merged = mergeCachedTransactions([transfer, incoming, { ...transfer, hash: '0xabc' }], [{ ...transfer, logIndex: undefined, amountBaseUnits: undefined }]);
  assert.equal(merged.length, 2);
  const rows = buildHistoryRows(merged, [], []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 'Sent 0.00000001 cirBTC / Received 1 EURC');
  assert.equal(rows[0].timestamp, 1_800_000_000_000);
});

test('receipt amounts survive merging and a failed receipt overrides stale pending status', () => {
  const pending = { txHash: transfer.hash, type: 'send' as const, label: 'Sending', createdAt: 1_800_000_010_000, status: 'pending' as const, metadata: { amount: '0.000000', token: 'cirBTC' } };
  const rows = buildHistoryRows([{ ...transfer, status: 'failed' }], [pending], []);
  assert.equal(rows[0].status, 'failed');
  assert.equal(rows[0].amount, '0.00000001 cirBTC');
  assert.equal(dedupeByActivityKey([{ id: '1', txHash: '0xa', status: 'failed', timestamp: 1 }, { id: '2', txHash: '0xa', status: 'pending', timestamp: 2 }])[0].status, 'failed');
  assert.equal(timestampMillis(1_800_000_000_000), 1_800_000_000_000);
});

function fakeTimers() {
  const callbacks = new Map<number, () => void>();
  let id = 0;
  return {
    callbacks,
    timers: {
      setInterval: ((fn: () => void) => { callbacks.set(++id, fn); return id; }) as unknown as typeof setInterval,
      clearInterval: ((timer: number) => { callbacks.delete(timer); }) as unknown as typeof clearInterval,
    },
  };
}

test('four balance consumers share one timer and one in-flight read', async () => {
  const { callbacks, timers } = fakeTimers();
  let calls = 0;
  let finish!: () => void;
  const poller = createSharedPoller(async () => { calls++; await new Promise<void>((resolve) => { finish = resolve; }); }, 30000, timers);
  const releases = Array.from({ length: 4 }, () => poller.retain('arc:wallet-a'));
  const task = poller.refresh('arc:wallet-a');
  assert.equal(task, poller.refresh('arc:wallet-a'));
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(callbacks.size, 1);
  finish();
  await task;
  releases[0]();
  assert.equal(callbacks.size, 1);
  releases.slice(1).forEach((release) => release());
  assert.equal(callbacks.size, 0);
});

test('settlement during a balance read queues one fresh read, not duplicate polling', async () => {
  const { timers } = fakeTimers();
  let calls = 0;
  let finish!: () => void;
  const poller = createSharedPoller(async () => { calls++; if (calls === 1) await new Promise<void>((resolve) => { finish = resolve; }); }, 30000, timers);
  const release = poller.retain('arc:wallet');
  const task = poller.refresh('arc:wallet');
  await Promise.resolve();
  poller.invalidate('arc:wallet');
  poller.invalidate('arc:wallet');
  finish();
  await task;
  await poller.refresh('arc:wallet');
  assert.equal(calls, 2);
  release();
});

test('background pauses timers; foreground resumes; different wallets never share results', async () => {
  const { callbacks, timers } = fakeTimers();
  const keys: string[] = [];
  const poller = createSharedPoller(async (key) => { keys.push(key); }, 30000, timers);
  poller.setActive(false);
  const releaseA = poller.retain('arc:a');
  const releaseB = poller.retain('arc:b');
  assert.equal(callbacks.size, 0);
  poller.setActive(true);
  await Promise.all([poller.refresh('arc:a'), poller.refresh('arc:b')]);
  assert.deepEqual(keys.sort(), ['arc:a', 'arc:b']);
  assert.equal(callbacks.size, 2);
  poller.setActive(false);
  assert.equal(callbacks.size, 0);
  releaseA(); releaseB();
});

test('failed balance refresh is retryable and UI listeners cannot break settlement', async () => {
  let calls = 0;
  const poller = createSharedPoller(async () => { if (++calls === 1) throw new Error('offline'); }, 30000, fakeTimers().timers);
  await assert.rejects(poller.refresh('arc:a'), /offline/);
  await poller.refresh('arc:a');
  assert.equal(calls, 2);
  let received = '';
  const offA = subscribeWalletRefresh(() => { throw new Error('unmounted'); });
  const offB = subscribeWalletRefresh((event) => { received = event; });
  emitWalletRefresh('settled');
  assert.equal(received, 'settled');
  offA(); offB();
});
