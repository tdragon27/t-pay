# Liquid Mint 02B: implementation review

Scope: presentation review against the approved 02B board, not a security audit or full-device certification. The Expo inventory found 50 route files; this is not a claim that all 50 routes were exercised.

## Product and map

T Pay is an Arc Testnet social payment wallet. Priorities: pay or receive, coordinate payment requests and groups, then verify status. Existing map retained: Home (Pay, Request, Groups, Swap), Activity, Merchant, Profile. Groups retains both passes and split bills. Merchant retains its organizer shortcut. Home links directly to the verified wallet's eligible pass when available; the ordinary Groups entry remains available without a session.

## Review

Subjective 0-5 ratings, weighted by the project UX rubric. Before is source review of the previous UI. After uses source, local web rendering and tests; neither column measures user research.

| Dimension | Weight | Before | After | Evidence / confidence |
| --- | ---: | ---: | ---: | --- |
| Product fit | 15 | 4 | 4 | Home retains the four actions and bottom navigation. High. |
| Information architecture | 15 | 4 | 4 | Existing tabs and Groups paths retained; pass shortcut conditional. Medium. |
| Core-flow friction | 15 | 3 | 4 | HomePass links to a specific seat instead of navigating Groups > My passes. Code only, medium. |
| Safety and trust | 15 | 3 | 3 | No signing or payment service changes; receipt, consent and rejection retained. No live settlement tested. Medium. |
| State completeness | 10 | 3 | 3 | Empty wallet and loading observed; refund and scan branches checked separately, not a live outage test. Medium. |
| Mobile accessibility | 10 | 3 | 4 | Home action sizes, labeled eye control, reduced motion and 320px bottom clearance. No physical screen reader test. Medium. |
| Hierarchy | 8 | 3 | 4 | Local Home shows USD total, four actions, smaller quantities with USD values. High for empty wallet. |
| Consistency | 5 | 2 | 4 | Shared TpayMark, AssetMark, MintTide, Button and theme replace legacy glyphs and blue surfaces. High. |
| Motion and performance | 4 | 3 | 4 | Focus-gated transform on a local image; reduced-motion guard, no GPU canvas. No frame-time measurement. Medium. |
| Data honesty | 3 | 4 | 4 | Arc Testnet visible, no synthetic events, cap is explicitly a maximum; cached and unavailable states retained. Medium. |

## Findings and acceptance

1. High, fixed: web Home could have a blank total even when its input contained a value. This prevented visual verification of funds. components/ui/AnimatedBalanceText.tsx now renders formatted Text on web; a fresh temporary zero-balance wallet visibly showed $0.00 after reload. Native count-up retained.
2. Medium, fixed: wide web payment screens showed contrasting light margins after centering. app/_layout.tsx sets a dark navigation theme. At 1280px the Request margin matched the app background. Test narrow native modals separately.
3. Medium, mitigated: the board shows a sample sponsored amount, which could be mistaken for cash. components/group-pass/passBenefit.ts uses the live campaign and excludes refunds, used benefits and ineligible seats. tests/liquidMint.test.ts checks these decisions. Verify with a funded campaign and real check-in before a demo.
4. Low, fixed: Welcome and Settings previously used a plain letter instead of the shared mark. The bundled brand asset appears on splash, Welcome, Home and Merchant. Verify adaptive icon cropping in installed builds.

## Delivery and checks

Now: 02B palette, logo, static branded assets, subtle motion and ticket display. Hide inactive QR/copy actions and omit the Home ticket when not verified. No demo records in the app. Next: real phone check-in and accessibility checks. Later: profile low-end frame time and verify long amounts and event titles with large text.

Local web review: splash, Welcome, quick test wallet selection, Home (including 320px and 375px widths), Groups, Merchant, Profile, Send empty state and Request. Type-check, lint, 93 tests and web/iOS exports passed. Separate isolated Ticket render used mocked child controls and a synthetic seat, not a scannable proof of admission.

Not verified: native icon installation, Android/physical iOS rendering, live payments, network failures, sponsor redemption or a real QR scan. Metro still reports export resolution fallbacks for @noble/hashes and rpc-websockets; bundle completion is not proof of cryptographic correctness.
