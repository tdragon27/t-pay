# T Pay | Swap and funding checks | 2026-12-15

## 1. Product and jobs

Send, request and track a payment from the right wallet. Trade can acquire the requested asset;
Hold remains a separate role. A read-only estimate is not proof of a payment or of a favorable rate.

## 2. Current map

52 Expo route files including layouts. Home, Activity, Merchant and Profile remain the four tabs.
Home > Swap (/fx); Merchant request > Pay (/pay); Profile > Bridge (/bridge).
This check covers quotes and related payment handoffs, not a 52-screen device certification.

## 3. Scoped heuristic review

These scores are qualitative, not a performance benchmark or security audit.

| Dimension | Weight | Before / after (5) | Evidence | Confidence |
| --- | ---: | --- | --- | --- |
| Payment fit | 15 | 3 / 4 | Pay uses the invoice asset, suggests a separate swap if short | Medium |
| Navigation | 15 | 4 / 4 | Existing routes and tabs unchanged | High |
| Friction | 15 | 2 / 4 | Read-only estimates work; bounded quote wait | High |
| Transaction safety | 15 | 2 / 4 | Wallet, min output, raw amounts and receipts checked | Medium |
| State coverage | 10 | 2 / 4 | Expiry, no route, offline and unknown settlement are distinct | Medium |
| Mobile access | 10 | 3 / 3 | Narrow web viewport checked; physical device checks pending | Medium |
| Hierarchy | 8 | 3 / 4 | Input, estimate, minimum and individual fees | High |
| Consistency | 5 | 3 / 4 | Shared token list and RPC selection | High |
| Motion and performance | 4 | 3 / 4 | No new animation, no fiat lookup in swap request | Medium |
| Data honesty | 3 | 2 / 4 | Received amount requires matching logs rather than the quoted amount | Medium |

## 4. Findings, fixes and acceptance

- P0 /fx: Circle returned HTTP 200, then eth_gasPrice failed on rpc.testnet.arc.network
  (ENOTFOUND). The old Arc host was still entering App Kit. Use the normalized network
  configuration and read fallbacks in lib/arcAppKit.ts and lib/viemClient.ts. No automatic
  transport retry for the wallet client. Reproduced the original failure; the same 5 USDC
  estimate reached Review Swap on the fixed build.
- P0 /fx: estimates must not become receipts. services/fxService.ts and utils/swapChecks.ts
  validate the wallet, currencies, chains, deadline and amounts. Require an exact-input
  review, pass the reviewed minimum to App Kit, and distinguish an unverified hash from
  a confirmed receipt. Test wrong contract, sender, hash, amount, recipient and status.
- P1 /pay: comparing an invoice to formatted USDC treated other tokens as spendable USDC.
  app/pay.tsx and services/merchantService.ts check the invoice asset and re-read invoice
  details before payment. No automatic exact-output swap. Funding uses integer amounts
  and a single chain with sufficient funds, not the sum of unrelated source balances.
- P1 /bridge: validate six decimals, actual source balance and current review. Keep
  protocol fees separate from approval/burn/mint gas. A pending destination is not
  shown as completed. Test the reverse direction with no Base Sepolia USDC.
- P1 /fx: do not silently turn negative or over-precision input into a different positive
  amount. Reject duplicate submissions, stale previews and inadequate gas funds.

## 5. Navigation and labels

No new screens. Trade > Swap > Get Quote > Review Swap > Confirm Swap.
Invoice > Swap to requested token, or Bridge & Return to Pay for a USDC shortfall.
Return to Pay does not authorize settlement.

## 6. Scope decisions

Keep: token choices even if unfunded, wallet role restrictions, explicit confirmations.
Hide: unsupported automatic conversions, stale prices and synthetic received amounts.
Later: test actual signed swaps and cross-chain settlement on dedicated testnet devices.

## 7. Verification

- npm run type-check, npm run lint, git diff --check: passed. npm test: 124/124.
  New tests: tests/swapChecks.test.ts and tests/bridgeChecks.test.ts.
- npm --prefix contracts test -- --network hardhat: 15/15 local tests, including merchant
  settlement, recurring payments, invoices, prediction market and Sponsored Pass.
- Expo JS exports: web, Android, iOS passed. No native binary build or physical device run.
- Six read-only Circle probes (5 USDC, 5 EURC or 0.0001 cirBTC as input): quotes returned
  for USDC/EURC in both directions, USDC/cirBTC in both directions, and cirBTC to EURC.
  5 EURC to cirBTC returned provider HTTP 404, No route available. This is time-dependent.
- Local web: active Trade, 30 USDC. On final check, 5 USDC quoted 5.098496 EURC,
  minimum 5.073004 EURC. Not an executed rate. A separate check quoted cirBTC.
  -5 and 5.0000001 invalid; 31 USDC blocked; 30 USDC review blocked for insufficient
  gas reserve. Old estimate expired and was cleared.
- Bridge preview: 5 USDC Arc to Base Sepolia; separate USDC and ETH gas. MAX showed
  29.98 USDC. Reversing showed the actual Base balance of 0 and blocked the quote.
- Read-only browser smoke checks during the pass: Home, Pay, Smart QR token switch,
  Split form, Groups, Merchant request form, Activity and Profile. No live checkout.

## 8. Remaining risks

Route availability, fees and rates can change. No wallet transaction was signed or
broadcast in this check; no live swap/bridge receipt or realized P&L was verified.
Local tests are not proof of native signing equivalence. Metro reports export-resolution
fallbacks for @noble/hashes and rpc-websockets; verify on-device before relying on them.
