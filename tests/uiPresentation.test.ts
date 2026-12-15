import test from 'node:test';
import assert from 'node:assert/strict';
import { requestPresentation } from '../utils/paymentPresentation';
import { summarizeMerchantReceived } from '../utils/merchantSummary';
import { createSharedPoller } from '../utils/sharedPoller';

test('confirmation mark is never displayed for a pending, unknown or rejected receipt', () => {
  for (const status of [
    'draft',
    'awaiting_user_confirmation',
    'submitting',
    'submitted',
    'pending',
    'failed',
    'expired',
    'cancelled',
    'unknown',
  ] as const) {
    assert.notEqual(requestPresentation(status, '0x123').mark, 'confirmed');
  }
  assert.equal(requestPresentation('confirmed').mark, 'confirmed');
  assert.equal(requestPresentation('confirmed').showQr, false);
});

test('payable QR disappears for terminal requests and in-flight transaction receipts', () => {
  for (const status of [
    'confirmed',
    'cancelled',
    'expired',
    'failed',
    'submitted',
    'unknown',
  ] as const)
    assert.equal(requestPresentation(status).showQr, false);
  assert.equal(requestPresentation('pending', '0xabc').showQr, false);
  assert.equal(requestPresentation('pending').showQr, true);
});

test('merchant summary preserves base units and never adds different tokens together', () => {
  assert.equal(summarizeMerchantReceived([]), '0 payments');
  assert.equal(
    summarizeMerchantReceived([
      { tokenSymbol: 'USDC', amountRaw: '100000', amount: '0.1' },
      { tokenSymbol: 'USDC', amountRaw: '200000', amount: '0.2' },
      { tokenSymbol: 'EURC', amountRaw: '10000000', amount: '10' },
      { tokenSymbol: 'cirBTC', amountRaw: '1', amount: '0.00000001' },
    ]),
    '0.3 USDC\n10 EURC\n0.00000001 cirBTC',
  );
});

test('shared poller binds host timer methods to globalThis on web', async () => {
  const originalSet = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  let started = 0;
  let stopped = 0;
  try {
    globalThis.setInterval = function (this: unknown) {
      assert.equal(this, globalThis);
      started++;
      return 123 as any;
    } as any;
    globalThis.clearInterval = function (this: unknown) {
      assert.equal(this, globalThis);
      stopped++;
    } as any;
    const poller = createSharedPoller(async () => undefined, 1000);
    const release = poller.retain('web');
    release();
    assert.equal(started, 1);
    assert.equal(stopped, 1);
    await Promise.resolve();
  } finally {
    globalThis.setInterval = originalSet;
    globalThis.clearInterval = originalClear;
  }
});
