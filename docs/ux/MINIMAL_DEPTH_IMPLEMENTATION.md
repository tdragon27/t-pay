# T Pay: Minimal Depth Implementation

Date: 2026-09-06. Scope: the approved Home, Merchant, Request mockup and restrained motion storyboard. This is an implementation review, not a security certification or a production-readiness claim.

## 1. Product Thesis and Top Jobs

A self-custodial payment wallet on Arc Testnet. Prioritize paying someone, requesting or splitting a payment, and verifying settlement. Merchant tools support the same receive-and-track job instead of becoming a separate dashboard full of entry points.

## 2. App Map

The Expo route inventory contains 48 route files, including aliases and hidden routes. Visible navigation stays Home / Activity / Merchant / Profile. No signing, chain, or backend routes were removed.

- Home: wallet header, total estimate, Pay / Request / Split / Swap, assets, active payments when present, recent activity.
- Merchant: received-today and awaiting metrics, one New payment request action, Awaiting / Received filters, collapsed More tools.
- Request: receiving address, registry-backed token selector, amount, note, optional technical details, Create QR & link.
- Merchant request retains its existing required note and advanced expiry/reference-currency controls.
- Wallet QR and Split remain reachable from Request; Split still delegates to the persisted split flow.
- Contacts remain available in the Send flow; the Home contacts panel was removed to reduce competing sections.

## 3. Scorecard

Scores are design-review estimates (0-5), weighted using the wallet UX audit skill. Before scores reflect the code inspected at the start of this change. After scores are limited to the changed surfaces and verified states, not the entire product.

| Dimension | Weight | Before | After | Evidence / Confidence |
|---|---:|---:|---:|---|
| Product fit and top jobs | 15 | 4 | 4.5 | Home's four actions and Merchant's single create CTA; rendered. High. |
| Information architecture | 15 | 3 | 4.5 | Duplicate Merchant CTA removed, filters and collapsed tools; rendered. High. |
| Core-flow friction | 15 | 3 | 4 | Home to Request and Merchant to form tested; no live creation or signing performed. Medium. |
| Transaction safety and trust | 15 | 3.5 | 4 | Terminal QR gating, explicit asset/amount/recipient, receipt-only success mark; automated tests, not a live settlement test. Medium. |
| State completeness | 10 | 2.5 | 4 | Empty, loading, policy-blocked and local-first states observed; terminal states tested as pure logic. Medium. |
| Mobile accessibility | 10 | 3 | 3.5 | 44px back target measured, no horizontal overflow at 320px after toast fix; native keyboard and screen readers still need testing. Medium. |
| Visual hierarchy | 8 | 2.5 | 4.5 | Balance focal point, unboxed asset rows, compact action tiles; browser screenshots. High. |
| Design consistency | 5 | 2.5 | 4 | Shared press interaction, token/amount/recipient fields and status mark. Source and rendered evidence. High. |
| Motion and performance | 4 | 3 | 4 | 110ms timing, no springs or real-time 3D; border pauses off Home/in background, Reduce Motion gates. Native frame performance not measured. Medium. |
| Data and testnet honesty | 3 | 4 | 4.5 | Public-address read-only QA, no fabricated balances or receipts, mixed-token totals kept separate. High. |

Weighted score: 62.8 -> 83.1 / 100. Native and live-settlement checks remain open; do not present this as a demo-readiness guarantee.

## 4. Findings and Changes

### High: Web timer receiver broke Home

- Criterion: the balance refresh must not crash the screen.
- Evidence: browser raised `Illegal invocation` from `utils/sharedPoller.ts` at `timers.setInterval`.
- Impact: the first Home mount could fail despite typecheck passing.
- Fix: bind default host timer methods to `globalThis`; keep injectable test timers.
- Acceptance: Home rendered and read real public-address balances after reload. Added a host-receiver regression test.

### Medium: Small-screen targets and overflow

- Evidence: Request back button measured 44x26 because the shared child's flex basis ignored intrinsic height. An invisible default toast remained 340px wide on a 320px viewport.
- Impact: small tap target and horizontal page overflow.
- Fix: shared PressScale uses flexGrow/flexShrink without zero flex basis; toasts use 92% width capped at 440.
- Acceptance: Request back target measured 44x44; document scrollWidth and innerWidth both 320.

### Medium: Merchant hierarchy and token discovery

- Evidence: duplicated create actions; settlement token hidden in advanced settings; large boxed sections.
- Fix: one main create button; token selector before amount; two summary metrics; simple filtered rows; tools collapsed. Token names come from displayName in constants/tokens.ts; contract metadata is unchanged.
- Acceptance: opened Merchant -> request, selected EURC after entering an amount, retained input and dynamic label. cirBTC precision entry was preserved, but the existing policy blocks execution (see residual risks).

### Medium: Terminal requests kept payment affordances

- Evidence: old QR result layouts retained share/QR actions or expiry countdown after confirmation.
- Fix: Smart QR no longer shows payable QR after confirmed/failed/expired/cancelled or an in-flight receipt. Merchant QR/share/preview controls are hidden once no longer open. Confirmed states expose a transaction link when a hash exists.
- Acceptance: tests cover every PaymentIntent state and verify only `confirmed` gets a success mark. Merchant maps `paid` to the same mark; other terminal states remain non-successful.

### Low: Excessive surface and interaction styling

- Fix: restrained dark gradient, faint highlight, shallow shadow and small SVG engraved T; no GL/Canvas. A short, thin border trace runs once per eight seconds on Home. Action tiles use equal sizes and 12px gaps. Shared PressScale uses .97 scale, 1px downward movement and 110ms timing. Disabled/loading button content remains legible.
- Acceptance: Home screenshot at 390x844 and 1440x900; desktop action tiles measured 101x78 with 12px gaps. Balance card/content stayed 440px wide on desktop.

## 5. Recommended Map

The implemented map in section 2 is the approved target. Keep advanced trading and business tools secondary. Do not introduce new tabs or real-time 3D without a new brief.

## 6. Change Set and Boundaries

- Now: approved visual hierarchy, shared tactile controls and form fields, state-driven confirmation animation, exact per-token Merchant summaries, web timer fix, cleanup of unused styles.
- Next: validate keyboard/safe area, haptics, Reduce Motion and long activity lists on the actual phone; record one real payment before judging settlement latency.
- Later: separate review of the existing token policy, reference fiat conversion, SDK patch versions, and crypto dependency resolution warnings.
- Not included: PIN, biometrics, spending limits, new chains, new dependencies, backend changes, fabricated demo transactions, or a GitHub push.

## 7. Verification

- `npm run type-check`: passed.
- `npm run lint`: passed, no warnings.
- `npm test`: 51 passed, 0 failed.
- `npx expo export --platform web --output-dir .expo/ui-redesign-web`: passed.
- `npx expo export --platform ios --output-dir .expo/ui-redesign-ios`: passed (JS/Hermes export only, not a native device run).
- Browser: Home, Merchant and Request rendered with a temporary ignored entry on a separate localhost origin, using only the user's public testnet address. No private key imported, no balance/receipt fixture injected, and no request or transaction submitted. Screenshots carried a read-only QA label.
- Checked Home at 390px and 1440px, Request at 390px and 320px, Merchant at 390px. Checked USDC->EURC switching with amount retained, cirBTC decimal entry, empty lists, filters and advanced options.
- The review origin has no local payment history. The bottom padding is still measured tab-bar height + safe area +16, but a long, populated activity list on a physical device was not verified in this run.
- The original production entry does not import the ignored review harness. Public app remains at localhost:8081.

## 8. Residual Risks

- Merchant's current allowlist is USDC/EURC. cirBTC remains blocked by `services/riskService.ts`; this change does not silently bypass that policy. Its selector can show the asset, but creation is disabled with the existing explanation.
- Merchant reports local-first sync when no backend indexer is configured. The new UI does not claim cross-device backend sync exists.
- Existing fiat reference amounts are not a live FX quote. Conversion logic was not changed as part of this visual pass.
- Export warnings remain for `@noble/hashes/crypto.js` and, on iOS, `rpc-websockets` exports falling back to file resolution. Hash/sign equivalence across those resolution paths has NOT been verified here. Passing a bundle is not evidence that these warnings are harmless.
- Metro also recommends patch updates for Expo 54 and several Expo packages. Versions were not changed during this UI task.
- No physical-iPhone capture, native keyboard/haptic test, rejected signature test, or real payment confirmation test was performed in this turn.
