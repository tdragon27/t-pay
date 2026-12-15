import test from 'node:test';
import assert from 'node:assert/strict';
import { bridgeAmount, bridgeAmounts, bridgeCapacity, matchesBridgeReview } from '../utils/bridgeChecks';
import { buildCrosschainPayPlan } from '../services/crosschainPayService';

test('Bridge uses 6-decimal raw balances, not rounded dollar labels', () => {
  assert.equal(bridgeAmount('1,123456'), 1123456n);
  assert.equal(bridgeAmount('.000001'), 1n);
  for (const text of ['0', '-1', '1e3', '1.0000001', '1,000.1', '']) assert.equal(bridgeAmount(text), null);
  assert.equal(bridgeCapacity(null, true), null);
  assert.equal(bridgeCapacity(12n, false), 12n);
  assert.equal(bridgeCapacity(12n, true), 0n);
  assert.equal(bridgeCapacity(1_123_456n, true), 1_103_456n);
});

test('Bridge subtracts only priced USDC protocol fees and never fabricates a positive return', () => {
  const fee = { token: 'USDC', amount: '0.000001' };
  assert.deepEqual(bridgeAmounts(9n, [fee, fee]), { fee: 2n, feeUsd: '0.000002', amountOut: 7n });
  assert.throws(() => bridgeAmounts(1n, [fee]));
  assert.throws(() => bridgeAmounts(9n, [{ ...fee, token: 'ETH' }]));
  assert.throws(() => bridgeAmounts(9n, [{ ...fee, amount: null }]));
  assert.throws(() => bridgeAmounts(9n, [{ ...fee, amount: '0.0000009' }]));
});

test('Bridge review binds wallet, destination, route, expiry and raw amount', () => {
  const route = { from: 'alice', to: 'bob', sourceChainId: 5042002, destinationChainId: 84532 };
  const input = { ...route, amount: '1.000001' };
  const quote = { ...route, expiresAt: Date.now() + 60000, amountIn: 1000001n };
  assert.ok(matchesBridgeReview(quote, input));
  assert.ok(!matchesBridgeReview({ ...quote, expiresAt: 1 }, input));
  for (const change of [{ from: null }, { from: 'bob' }, { to: 'alice' },
    { amount: '1' }, { sourceChainId: 1 }, { destinationChainId: 1 }]) {
    assert.ok(!matchesBridgeReview(quote, { ...input, ...change }));
  }
});

const source = {
  chainId: 84532, chainName: 'Base Sepolia', logo: 'Base', balance: '0.00', rawBalance: 1n,
  isLoading: false, error: false, source: 'RPC_FALLBACK' as const,
};

test('Merchant keeps a one-micro-USDC bridge shortfall even when the label says 0.00', () => {
  const plan = buildCrosschainPayPlan({ requiredRaw: 5_000_000n, arcRaw: 4_999_999n, externalBalances: [source] });
  assert.equal(plan.mode, 'fund_arc_first');
  assert.equal(plan.missingAmount, '0.000001');
  assert.equal(plan.suggestedSource?.chainId, source.chainId);
});

test('Merchant cannot treat balances on multiple chains or failed reads as one spendable source', () => {
  const plan = buildCrosschainPayPlan({ requiredRaw: 4n, arcRaw: 2n, externalBalances: [
    source, { ...source, chainId: 11155111 }, { ...source, rawBalance: 3n, error: true },
  ] });
  assert.equal(plan.mode, 'insufficient');
  assert.equal(plan.suggestedSource, undefined);
  assert.equal(buildCrosschainPayPlan({ requiredRaw: 4n, arcRaw: 4n, externalBalances: [] }).mode, 'pay_on_arc');
});
