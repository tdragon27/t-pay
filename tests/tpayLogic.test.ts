import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  activityDedupeKey,
  applyPaymentIntentTransition,
  buildMerchantPaymentIntentId,
  calculateSplitProgress,
  canAutoExecuteWalletTask,
  canSetPaymentIntentStatus,
  dedupeByActivityKey,
  isSafeOpenUrl,
  normalizePaymentAmount,
  normalizePaymentIntentStatus,
  redactUrlForLog,
  resolveBalanceFallback,
  splitPaymentGuard,
} from '../utils/tpayLogic';
import { resolveArcTestnetRpcUrl } from '../constants/chains';
import { assertSuccessfulReceipt } from '../lib/transactionReceipt';
import {
  MAX_PAYMENT_REQUEST_LENGTH,
  buildSmartQrLink,
  matchesPaymentRequestTransfer,
  parsePaymentRequest,
  paymentRequestAmountToBaseUnits,
} from '../services/paymentRequestService';
import { ARC_TESTNET_TOKENS } from '../constants/tokens';
import { decimalInputToBigInt, getDecimalInputError, normalizeDecimalInput, sanitizeDecimalInput } from '../utils/format';
import { buildUniversalPaymentPlan, validateBatchDraft } from '../utils/universalPayment';
import { calculateArcPortfolioValue } from '../utils/portfolio';
import { classifyFxError, friendlyFxError } from '../utils/fxErrors';
import {
  ARC_DEFAULT_GAS_RESERVE_USDC_RAW,
  addArcGasLimitBuffer,
  hasEnoughNativeUsdc,
  maxSpendableUsdcRaw,
  requiredNativeUsdcWei,
  usdcInterfaceRawToNativeWei,
} from '../utils/arcTransfer';

test('Arc USDC MAX reserves native USDC for gas', () => {
  assert.equal(ARC_DEFAULT_GAS_RESERVE_USDC_RAW, 20_000n);
  assert.equal(maxSpendableUsdcRaw(18_986_094n), 18_966_094n);
  assert.equal(maxSpendableUsdcRaw(10_000n), 0n);
});

test('Arc funding check includes transfer value for USDC but only gas for other tokens', () => {
  const gasLimit = addArcGasLimitBuffer(65_000n);
  const maxFeePerGas = 20n * 10n ** 9n;
  const amountRaw = 18_986_094n;
  const nativeBalanceWei = usdcInterfaceRawToNativeWei(amountRaw);

  assert.equal(gasLimit, 78_000n);
  assert.equal(hasEnoughNativeUsdc({ nativeBalanceWei, transferAmountRaw: amountRaw, tokenSymbol: 'USDC', gasLimit, maxFeePerGas }), false);
  assert.ok(requiredNativeUsdcWei({ nativeBalanceWei, transferAmountRaw: amountRaw, tokenSymbol: 'USDC', gasLimit, maxFeePerGas }) > nativeBalanceWei);
  assert.equal(hasEnoughNativeUsdc({ nativeBalanceWei, transferAmountRaw: 1_000_000n, tokenSymbol: 'EURC', gasLimit, maxFeePerGas }), true);
});

test('portfolio total values USDC, EURC, and cirBTC in USD without mixing token units', () => {
  const result = calculateArcPortfolioValue(
    {
      USDC: { raw: 20_000_000n },
      EURC: { raw: 47_760_000n },
      cirBTC: { raw: 16_500n },
    },
    { USDC: 1, EURC: 1.1, cirBTC: 100_000 },
  );

  assert.equal(result.isComplete, true);
  assert.ok(result.totalUsd !== null);
  assert.ok(Math.abs(result.totalUsd - 89.036) < 0.000001);
});

test('portfolio total refuses to present an incomplete valuation as a real total', () => {
  const result = calculateArcPortfolioValue(
    {
      USDC: { raw: 20_000_000n },
      EURC: { raw: 1_000_000n },
      cirBTC: { raw: 0n },
    },
    { USDC: 1, EURC: null, cirBTC: null },
  );

  assert.deepEqual(result, { totalUsd: null, isComplete: false });
});

test('payment intent status transitions follow the signing lifecycle', () => {
  assert.equal(
    applyPaymentIntentTransition('draft', 'request_user_confirmation'),
    'awaiting_user_confirmation',
  );
  assert.equal(applyPaymentIntentTransition('awaiting_user_confirmation', 'submit'), 'submitting');
  assert.equal(applyPaymentIntentTransition('submitting', 'submitted'), 'submitted');
  assert.equal(applyPaymentIntentTransition('submitted', 'confirm'), 'confirmed');
  assert.equal(applyPaymentIntentTransition('pending', 'fail'), 'failed');
  assert.equal(applyPaymentIntentTransition('draft', 'cancel'), 'cancelled');
  assert.throws(
    () => applyPaymentIntentTransition('confirmed', 'fail'),
    /Illegal payment intent transition/,
  );
});

test('payment intent persistence rejects status regressions and normalizes legacy values', () => {
  assert.equal(canSetPaymentIntentStatus('submitted', 'pending'), true);
  assert.equal(canSetPaymentIntentStatus('pending', 'confirmed'), true);
  assert.equal(canSetPaymentIntentStatus('confirmed', 'pending'), false);
  assert.equal(canSetPaymentIntentStatus('failed', 'submitted'), false);
  assert.equal(normalizePaymentIntentStatus('paid'), 'confirmed');
  assert.equal(normalizePaymentIntentStatus('processing'), 'pending');
  assert.equal(normalizePaymentIntentStatus('unexpected-status'), 'draft');
});

test('activity de-dupes by lowercase txHash and keeps newest strongest status', () => {
  assert.equal(activityDedupeKey('a', '0xABC'), 'tx:0xabc');
  const rows = dedupeByActivityKey([
    { id: 'pending', txHash: '0xABC', timestamp: 100, status: 'pending' },
    { id: 'confirmed', txHash: '0xabc', timestamp: 90, status: 'confirmed' },
    { id: 'nohash', timestamp: 200, status: 'pending' },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.txHash)?.id, 'confirmed');
});

test('split completeByTotal completes when received reaches total', () => {
  const partial = calculateSplitProgress({
    totalUsdc: '30.00',
    receivedUsdc: '25.00',
    completeByTotal: true,
    participants: [
      { paid: true, amountUsdc: '10.00' },
      { paid: false, amountUsdc: '10.00' },
      { paid: false, amountUsdc: '10.00' },
    ],
  });
  assert.equal(partial.complete, false);
  assert.equal(partial.percent, 83);

  const complete = calculateSplitProgress({
    totalUsdc: '30.00',
    receivedUsdc: '30.00',
    completeByTotal: true,
    participants: [],
  });
  assert.equal(complete.complete, true);
  assert.equal(complete.percent, 100);
});

test('split participant completion requires all participants paid', () => {
  const progress = calculateSplitProgress({
    totalUsdc: '30.00',
    completeByTotal: false,
    participants: [
      { paid: true, amountUsdc: '10.00' },
      { paid: true, amountUsdc: '10.00' },
      { paid: false, amountUsdc: '10.00' },
    ],
  });
  assert.equal(progress.complete, false);
  assert.equal(progress.paid, 2);

  const done = calculateSplitProgress({
    totalUsdc: '30.00',
    completeByTotal: false,
    participants: [
      { paid: true, amountUsdc: '10.00' },
      { paid: true, amountUsdc: '10.00' },
      { paid: true, amountUsdc: '10.00' },
    ],
  });
  assert.equal(done.complete, true);
});

test('split guard blocks expired/cancelled and duplicate participant payments', () => {
  assert.equal(splitPaymentGuard({ lifecycleStatus: 'expired', completeByTotal: true }).allowed, false);
  assert.equal(splitPaymentGuard({ lifecycleStatus: 'cancelled', completeByTotal: true }).allowed, false);
  assert.equal(splitPaymentGuard({ lifecycleStatus: 'open', completeByTotal: false }).allowed, false);

  const duplicate = splitPaymentGuard({
    lifecycleStatus: 'partial',
    completeByTotal: false,
    participantId: 'p1',
    participantPaid: true,
    sameParticipantTx: true,
  });
  assert.equal(duplicate.allowed, false);
  assert.equal(duplicate.duplicate, true);
});

test('merchant paymentIntentId uses invoiceId and lowercased txHash', () => {
  assert.equal(
    buildMerchantPaymentIntentId('inv_1', '0xABCDEF'),
    'merchant_payment_inv_1_0xabcdef',
  );
});

test('merchant cross-device status uses confirmed Arc transfer events, not client status', () => {
  const watcher = fs.readFileSync(
    path.join(__dirname, '..', 'services', 'merchantReceiptWatcher.ts'),
    'utf8',
  );
  const merchantService = fs.readFileSync(
    path.join(__dirname, '..', 'services', 'merchantService.ts'),
    'utf8',
  );

  assert.match(watcher, /value === expectedAmount/);
  assert.match(watcher, /args: \{ to: input\.merchantAddress \}/);
  assert.match(watcher, /receipt\.status !== 'success'/);
  assert.match(merchantService, /findConfirmedMerchantTransfer/);
  assert.match(merchantService, /direction: 'incoming'/);
});

test('cached balance fallback only activates when live source is unavailable', () => {
  assert.deepEqual(
    resolveBalanceFallback({ source: 'UNAVAILABLE', liveTotalUsdc: 0, cachedTotalUsdc: '42.50' }),
    { usingCache: true, totalUsdc: 42.5 },
  );
  assert.deepEqual(
    resolveBalanceFallback({ source: 'RPC_FALLBACK', liveTotalUsdc: 12, cachedTotalUsdc: '42.50' }),
    { usingCache: false, totalUsdc: 12 },
  );
});



test('external URL policy permits supported links and rejects unsafe schemes', () => {
  assert.equal(isSafeOpenUrl('https://testnet.arcscan.app/tx/0xabc'), true);
  assert.equal(isSafeOpenUrl('tpay://pay?invoiceId=invoice-1'), true);
  assert.equal(isSafeOpenUrl('exp://192.168.1.2:8081'), true);
  assert.equal(isSafeOpenUrl('javascript:alert(1)'), false);
  assert.equal(isSafeOpenUrl('file:///private/wallet.json'), false);
  assert.equal(isSafeOpenUrl(`https://example.com/${'a'.repeat(4096)}`), false);

  const redacted = redactUrlForLog('https://example.com/pay?token=secret-value');
  assert.equal(redacted.includes('secret-value'), false);
  assert.match(redacted, /<redacted>/);
});

test('payment request parser rejects hostile schemes and oversized QR payloads', () => {
  const wallet = '0x1111111111111111111111111111111111111111';
  const request = parsePaymentRequest(`tpay://request?address=${wallet}&amount=1.25`);
  assert.equal(request.kind, 'request');

  const ethereumRequest = parsePaymentRequest(`ethereum:${wallet}?amount=1`);
  assert.equal(ethereumRequest.kind, 'send');

  const unsafeRequest = parsePaymentRequest(`javascript:${wallet}`);
  assert.equal(unsafeRequest.kind, 'unknown');
  assert.match(unsafeRequest.reason ?? '', /Unsupported payment link scheme/);

  const oversizedRequest = parsePaymentRequest('x'.repeat(MAX_PAYMENT_REQUEST_LENGTH + 1));
  assert.equal(oversizedRequest.kind, 'unknown');
  assert.match(oversizedRequest.reason ?? '', /too large/);

  assert.equal(parsePaymentRequest('{not-valid-json').kind, 'unknown');
});

test('Smart QR binds USDC and EURC requests to verified Arc token metadata', () => {
  const wallet = '0x1111111111111111111111111111111111111111';
  const usdc = ARC_TESTNET_TOKENS.USDC;
  const eurc = ARC_TESTNET_TOKENS.EURC;
  const usdcRequest = parsePaymentRequest(buildSmartQrLink({
    type: 'request',
    requestId: 'request-usdc',
    address: wallet,
    amount: '5',
    amountBaseUnits: '5000000',
    token: usdc.symbol,
    tokenAddress: usdc.contractAddress,
    tokenDecimals: usdc.decimals,
    chainId: usdc.chainId,
  }));
  const eurcRequest = parsePaymentRequest(buildSmartQrLink({
    type: 'request',
    requestId: 'request-eurc',
    address: wallet,
    amount: '10',
    amountBaseUnits: '10000000',
    token: eurc.symbol,
    tokenAddress: eurc.contractAddress,
    tokenDecimals: eurc.decimals,
    chainId: eurc.chainId,
  }));

  assert.equal(usdcRequest.kind, 'request');
  assert.equal(usdcRequest.kind === 'request' ? usdcRequest.tokenAddress : '', usdc.contractAddress);
  assert.equal(usdcRequest.kind === 'request' ? usdcRequest.amountBaseUnits : '', '5000000');
  assert.equal(eurcRequest.kind, 'request');
  assert.equal(eurcRequest.kind === 'request' ? eurcRequest.token : '', 'EURC');
  assert.equal(eurcRequest.kind === 'request' ? eurcRequest.tokenAddress : '', eurc.contractAddress);
});

test('merchant Smart QR preserves verified cross-device checkout metadata', () => {
  const usdc = ARC_TESTNET_TOKENS.USDC;
  const merchant = '0x2222222222222222222222222222222222222222';
  const link = buildSmartQrLink({
    type: 'invoice',
    invoiceId: 'inv_cross_device',
    merchant,
    amount: '5',
    amountBaseUnits: '5000000',
    token: usdc.symbol,
    tokenAddress: usdc.contractAddress,
    tokenDecimals: usdc.decimals,
    chainId: usdc.chainId,
    createdAt: 1_700_000_000_000,
    expiresAt: 1_700_001_800_000,
    settleMode: 'transfer',
    label: 'Coffee',
  });
  const request = parsePaymentRequest(link);

  assert.match(link, /^tpay:\/\/\/pay\?/);
  assert.equal(request.kind, 'invoice');
  assert.equal(request.kind === 'invoice' ? request.invoiceId : '', 'inv_cross_device');
  assert.equal(request.kind === 'invoice' ? request.merchant : '', merchant);
  assert.equal(request.kind === 'invoice' ? request.amountBaseUnits : '', '5000000');
  assert.equal(request.kind === 'invoice' ? request.expiresAt : 0, 1_700_001_800_000);
  assert.equal(request.kind === 'invoice' ? request.settleMode : '', 'transfer');
});

test('payment request base-unit conversion supports 6, 8, and 18 decimals', () => {
  assert.equal(paymentRequestAmountToBaseUnits('5', 6), '5000000');
  assert.equal(paymentRequestAmountToBaseUnits('0.000127', 8), '12700');
  assert.equal(paymentRequestAmountToBaseUnits('1.000000000000000001', 18), '1000000000000000001');
  assert.equal(paymentRequestAmountToBaseUnits('1.0000001', 6), null);
});

test('Smart QR rejects unknown tokens, wrong networks, mismatched contracts, and mismatched base units', () => {
  const wallet = '0x1111111111111111111111111111111111111111';
  const usdc = ARC_TESTNET_TOKENS.USDC;
  const eurc = ARC_TESTNET_TOKENS.EURC;
  const unknown = parsePaymentRequest(`tpay://request?address=${wallet}&amount=1&token=FAKE`);
  const wrongChain = parsePaymentRequest(buildSmartQrLink({
    type: 'request', address: wallet, amount: '1', token: 'USDC', tokenAddress: usdc.contractAddress, tokenDecimals: 6, chainId: 1,
  }));
  const mismatchedContract = parsePaymentRequest(buildSmartQrLink({
    type: 'request', address: wallet, amount: '1', token: 'USDC', tokenAddress: eurc.contractAddress, tokenDecimals: 6, chainId: usdc.chainId,
  }));
  const mismatchedAmount = parsePaymentRequest(buildSmartQrLink({
    type: 'request', address: wallet, amount: '1', amountBaseUnits: '2', token: 'USDC', tokenAddress: usdc.contractAddress, tokenDecimals: 6, chainId: usdc.chainId,
  }));

  assert.equal(unknown.kind, 'unknown');
  assert.equal(wrongChain.kind, 'unknown');
  assert.equal(mismatchedContract.kind, 'unknown');
  assert.equal(mismatchedAmount.kind, 'unknown');
});

test('legacy payment requests still resolve to Arc Testnet USDC', () => {
  const wallet = '0x1111111111111111111111111111111111111111';
  const request = parsePaymentRequest(`tpay://request?address=${wallet}&amount=1.25`);
  assert.equal(request.kind, 'request');
  assert.equal(request.kind === 'request' ? request.token : '', 'USDC');
  assert.equal(request.kind === 'request' ? request.tokenAddress : '', ARC_TESTNET_TOKENS.USDC.contractAddress);
  assert.equal(request.kind === 'request' ? request.tokenDecimals : 0, 6);
});

test('request receipt matching is token-, chain-, recipient-, and amount-specific', () => {
  const wallet = '0x1111111111111111111111111111111111111111';
  const usdc = ARC_TESTNET_TOKENS.USDC;
  const eurc = ARC_TESTNET_TOKENS.EURC;
  const base = {
    requestChainId: usdc.chainId,
    observedChainId: usdc.chainId,
    requestTokenAddress: eurc.contractAddress,
    observedTokenAddress: eurc.contractAddress,
    recipientAddress: wallet,
    observedRecipientAddress: wallet,
    amountBaseUnits: '10000000',
    observedValue: 10000000n,
  };
  assert.equal(matchesPaymentRequestTransfer(base), true);
  assert.equal(matchesPaymentRequestTransfer({ ...base, observedTokenAddress: usdc.contractAddress }), false);
  assert.equal(matchesPaymentRequestTransfer({ ...base, observedValue: 9999999n }), false);
  assert.equal(matchesPaymentRequestTransfer({ ...base, observedChainId: 1 }), false);
});

test('cirBTC decimal input preserves temporary typing states', () => {
  assert.equal(sanitizeDecimalInput('0', 8), '0');
  assert.equal(sanitizeDecimalInput('0.', 8), '0.');
  assert.equal(sanitizeDecimalInput('0,', 8), '0,');
  assert.equal(sanitizeDecimalInput('0.0', 8), '0.0');
  assert.equal(sanitizeDecimalInput('0,0', 8), '0,0');
  assert.equal(sanitizeDecimalInput('0.0001', 8), '0.0001');
  assert.equal(sanitizeDecimalInput('0,0001', 8), '0,0001');
  assert.equal(sanitizeDecimalInput('0.000000001', 8), '0.00000000');
});

test('cirBTC decimal input parses only valid final amounts', () => {
  assert.equal(decimalInputToBigInt('', 8), null);
  assert.equal(decimalInputToBigInt('0', 8), null);
  assert.equal(decimalInputToBigInt('0.', 8), null);
  assert.equal(decimalInputToBigInt('0,', 8), null);
  assert.equal(decimalInputToBigInt('0.0001', 8)?.toString(), '10000');
  assert.equal(decimalInputToBigInt('0,0001', 8)?.toString(), '10000');
  assert.equal(decimalInputToBigInt('0.000127', 8)?.toString(), '12700');
  assert.equal(getDecimalInputError('0.000000001', 8), 'Too many decimal places');
});


test('decimal normalize handles iOS comma and thousands comma', () => {
  assert.equal(normalizeDecimalInput('0,000001'), '0.000001');
  assert.equal(normalizeDecimalInput('0,000127'), '0.000127');
  assert.equal(normalizeDecimalInput('58,542.133512'), '58542.133512');
  assert.equal(decimalInputToBigInt('0,000001', 8)?.toString(), '100');
});

test('receipt success is required before marking a transaction confirmed', () => {
  assert.equal(assertSuccessfulReceipt({ status: 'success' }).status, 'success');
  assert.throws(
    () => assertSuccessfulReceipt({ status: 'reverted' }),
    /mined but reverted/,
  );
});

test('AutoFlow cannot sign send or bridge tasks without individual review', () => {
  assert.equal(canAutoExecuteWalletTask('faucet'), true);
  assert.equal(canAutoExecuteWalletTask('send'), false);
  assert.equal(canAutoExecuteWalletTask('bridge'), false);
});

test('Arc Testnet RPC resolver rejects plaintext and malformed endpoints', () => {
  assert.equal(resolveArcTestnetRpcUrl('https://rpc.example.com/'), 'https://rpc.example.com');
  assert.equal(resolveArcTestnetRpcUrl('http://rpc.example.com'), 'https://rpc.testnet.arc.network');
  assert.equal(resolveArcTestnetRpcUrl('not-a-url'), 'https://rpc.testnet.arc.network');
});

test('payment intent amount normalization preserves token precision', () => {
  assert.equal(normalizePaymentAmount('0.00000001'), '0.00000001');
  assert.equal(normalizePaymentAmount('001.23000000'), '1.23');
  assert.equal(normalizePaymentAmount('0,000127'), '0.000127');
  assert.equal(normalizePaymentAmount('invalid'), '0');
});

test('universal payment routing never pretends an unavailable route is executable', () => {
  assert.equal(buildUniversalPaymentPlan({
    tokenSymbol: 'USDC',
    amountRaw: 1_000_000n,
    arcBalanceRaw: 2_000_000n,
    unifiedConfigured: false,
    memoRequested: false,
    hasAlternativeArcBalance: false,
  }).route, 'direct');

  assert.equal(buildUniversalPaymentPlan({
    tokenSymbol: 'EURC',
    amountRaw: 1_000_000n,
    arcBalanceRaw: 2_000_000n,
    unifiedConfigured: false,
    memoRequested: true,
    hasAlternativeArcBalance: false,
  }).route, 'memo');

  assert.equal(buildUniversalPaymentPlan({
    tokenSymbol: 'USDC',
    amountRaw: 2_000_000n,
    arcBalanceRaw: 500_000n,
    unifiedUsdcRaw: 3_000_000n,
    unifiedConfigured: true,
    memoRequested: false,
    hasAlternativeArcBalance: false,
  }).route, 'unified_balance');

  const swapFirst = buildUniversalPaymentPlan({
    tokenSymbol: 'EURC',
    amountRaw: 2_000_000n,
    arcBalanceRaw: 0n,
    unifiedConfigured: false,
    memoRequested: false,
    hasAlternativeArcBalance: true,
  });
  assert.equal(swapFirst.route, 'swap_first');
  assert.equal(swapFirst.canSubmit, false);
});

test('batch payout validation enforces unique recipients and total balance', () => {
  const first = '0x1111111111111111111111111111111111111111';
  const second = '0x2222222222222222222222222222222222222222';
  const valid = validateBatchDraft([
    { address: first, amount: '1.25' },
    { address: second, amount: '2.75' },
  ], 5_000_000n);
  assert.equal(valid.valid, true);
  assert.equal(valid.totalRaw, 4_000_000n);

  const duplicate = validateBatchDraft([
    { address: first, amount: '1' },
    { address: first.toUpperCase().replace('0X', '0x'), amount: '1' },
  ], 5_000_000n);
  assert.equal(duplicate.valid, false);
  assert.match(duplicate.error ?? '', /unique/);

  const insufficient = validateBatchDraft([
    { address: first, amount: '3' },
    { address: second, amount: '3' },
  ], 5_000_000n);
  assert.equal(insufficient.valid, false);
  assert.match(insufficient.error ?? '', /Insufficient/);
});


test('swap errors classify missing liquidity without exposing provider internals', () => {
  const providerError = new Error(
    'Stablecoin Service createSwap failed: Route or resource not found. Details: No route available',
  );
  assert.equal(classifyFxError(providerError), 'route_unavailable');
  assert.equal(
    friendlyFxError(providerError, { fromSymbol: 'USDC', toSymbol: 'EURC' }),
    'No swap route is available for USDC to EURC right now. Try reversing the pair or choose another asset.',
  );
});

test('swap quote timeout uses concise retry guidance', () => {
  assert.equal(
    friendlyFxError(new Error('Arc swap quote timed out.')),
    'The quote took too long. Check your connection and try again.',
  );
});
