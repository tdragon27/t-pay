import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeEventTopics, erc20Abi, keccak256, toHex, type Hex, type TransactionReceipt } from 'viem';
import { resolveArcTestnetRpcUrl } from '../constants/chains';
import { ARC_TESTNET_TOKENS, isSupportedArcTokenSymbol } from '../constants/tokens';
import { classifyFxError, friendlyFxError } from '../utils/fxErrors';
import {
  assertReviewedSwap, checkSwapContext, checkSwapOutput, receivedSwapAmount,
  requiredSwapUsdcWei, swapAsset, swapUnits,
} from '../utils/swapChecks';

const owner = '0x1111111111111111111111111111111111111111';
const other = '0x2222222222222222222222222222222222222222';
const hash = keccak256('0x01');
const input = { fromSymbol: 'USDC', toSymbol: 'EURC', amount: '5' } as const;
const quote = {
  sender: owner, fromToken: input.fromSymbol, toToken: input.toSymbol, amountInRaw: 5_000_000n,
  amountOutRaw: 5_098_829n, minOutRaw: 5_073_335n, slippageBps: 50, deadline: Number.MAX_SAFE_INTEGER,
};

test('legacy Arc DNS and nested HTTP error do not look like missing liquidity', () => {
  assert.equal(resolveArcTestnetRpcUrl('https://rpc.testnet.arc.network/'), 'https://rpc.testnet.arc.io');
  assert.equal(resolveArcTestnetRpcUrl('https://example.org/arc'), 'https://example.org/arc');
  const err = { shortMessage: 'HTTP request failed.', cause: new Error('ENOTFOUND') };
  assert.equal(classifyFxError(err), 'network');
  assert.match(friendlyFxError(err), /No transaction was sent/);
  assert.match(friendlyFxError(err, { execution: true }), /Check Activity/);
  assert.equal(classifyFxError({ ...err, cause: new Error('No route available') }), 'route_unavailable');
  assert.equal(classifyFxError({ cause: new Error('ENOTFOUND') }), 'network');
});

test('supported symbols must exist in both token registries', () => {
  for (const t of Object.values(ARC_TESTNET_TOKENS)) assert.equal(swapAsset(t.symbol), t);
  for (const symbol of ['constructor', '__proto__', 'USDT', ['USDC'], undefined]) {
    assert.equal(isSupportedArcTokenSymbol(symbol), false);
  }
});

test('exact inputs respect USDC/EURC and cirBTC precision without truncating pasted amounts', () => {
  assert.equal(swapUnits('5', 6), quote.amountInRaw);
  assert.equal(swapUnits('0,000001', 6), 1n);
  assert.equal(swapUnits('.00000001', 8), 1n);
  for (const invalid of ['', '0', '0.0', '-1', '5.0000001', '1,23.4', '2e3', '5 USDC', '9'.repeat(80)]) {
    assert.throws(() => swapUnits(invalid, 6));
  }
});

test('native USDC covers gas, not unrelated provider fees or EURC principal', () => {
  const fees = [
    { type: 'gas', token: 'USDC', amount: '0.0236035275' },
    { type: 'provider', token: 'USDC', amount: '0.001' },
    { type: 'swap', token: 'EURC', amount: '2' },
  ];
  assert.equal(requiredSwapUsdcWei({ ...quote, fees }), 5_023_603_527_500_000_000n);
  assert.equal(requiredSwapUsdcWei({ ...quote, fromToken: 'EURC', fees }), 23_603_527_500_000_000n);
  assert.ok(requiredSwapUsdcWei({ ...quote, fees: [] }) > 5n * 10n ** 18n);
});

test('both legs of a quote must match Arc, wallet, amount and selected pair', () => {
  const ctx = {
    fromAddress: owner, toAddress: owner, chainIn: 'Arc_Testnet', chainOut: 'Arc_Testnet',
    tokenIn: 'USDC', tokenOut: 'CIRBTC', amountIn: '5.000000',
  };
  const validate = (patch: Partial<typeof ctx>) =>
    checkSwapContext({ ...ctx, ...patch }, owner, 'USDC', 'cirBTC', quote.amountInRaw);
  validate({});
  for (const mismatch of [{ fromAddress: other }, { toAddress: other }, { chainIn: 'Arc' },
    { chainOut: 'Base' }, { tokenIn: 'EURC' }, { tokenOut: 'EURC' }, { amountIn: '5.000001' }]) {
    assert.throws(() => validate(mismatch));
  }
});

test('output accepts integer floor at 50 bps but rejects a weaker minimum or different token', () => {
  const estimated = { token: 'EURC', amount: '5.098829' };
  const minimum = { token: 'EURC', amount: '5.073335' };
  assert.deepEqual(checkSwapOutput('EURC', estimated, minimum, 50),
    { amountOutRaw: quote.amountOutRaw, minOutRaw: quote.minOutRaw });
  const floor = checkSwapOutput('EURC', estimated, { ...minimum, amount: '5.073334' }, 50);
  assert.equal(floor.minOutRaw, 5_073_334n);
  for (const mismatch of [{ token: 'USDC' }, { amount: '5.073333' }, { amount: '5.10' }]) {
    assert.throws(() => checkSwapOutput('EURC', estimated, { ...minimum, ...mismatch }, 50));
  }
});

test('review is invalid after expiry or a wallet, pair, amount, minimum or slippage change', () => {
  assertReviewedSwap(quote, owner, input);
  assert.throws(() => assertReviewedSwap({ ...quote, deadline: Date.now() }, owner, input), /expired/);
  assert.throws(() => assertReviewedSwap(quote, other, input));
  assert.throws(() => assertReviewedSwap(quote, owner, { ...input, amount: '6' }));
  assert.throws(() => assertReviewedSwap(quote, owner, { ...input, toSymbol: 'cirBTC' }));
  assert.throws(() => assertReviewedSwap(quote, owner, { ...input, slippageBps: 100 }));
  assert.throws(() => assertReviewedSwap({ ...quote, minOutRaw: 1n }, owner, input));
});

type Receipt = Pick<TransactionReceipt, 'status' | 'transactionHash' | 'logs'>;
function transfer(value: bigint, from: Hex = other, to: Hex = owner): Receipt['logs'][number] {
  return {
    address: ARC_TESTNET_TOKENS.EURC.contractAddress, blockHash: hash, blockNumber: 1n,
    transactionHash: hash, transactionIndex: 0, logIndex: 0, removed: false,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from, to } }) as [Hex, Hex, Hex],
    data: toHex(value, { size: 32 }),
  };
}

test('actual received amount comes from net output transfers, never from the quote', () => {
  const receipt: Receipt = { status: 'success', transactionHash: hash,
    logs: [transfer(5_000_000n), transfer(100_000n), transfer(10_000n, owner, other)] };
  assert.equal(receivedSwapAmount(receipt, hash, owner, 'EURC', quote.minOutRaw), '5.09');
});

test('failed, missing, removed, unrelated or below-minimum transfers never report success', () => {
  const log = transfer(quote.amountOutRaw);
  const receipt: Receipt = { status: 'success', transactionHash: hash, logs: [log] };
  const check = (patch: Partial<Receipt>) =>
    receivedSwapAmount({ ...receipt, ...patch }, hash, owner, 'EURC', quote.minOutRaw);
  assert.equal(check({ status: 'reverted' }), null);
  assert.equal(check({ transactionHash: keccak256('0x02') }), null);
  assert.equal(check({ logs: [] }), null);
  for (const unrelated of [{ ...log, removed: true }, { ...log, transactionHash: keccak256('0x02') },
    { ...log, address: ARC_TESTNET_TOKENS.USDC.contractAddress }, transfer(1n), transfer(6_000_000n, other, other)]) {
    assert.equal(check({ logs: [unrelated] }), null);
  }
});
