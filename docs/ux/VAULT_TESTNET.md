# T Pay Vault | Arc Testnet

## 1. Product and jobs

T Pay is a social payment wallet. Prioritize sending, requesting and tracking payments.
Vault separates the funds used for those jobs from the wallet used for holding assets.
It is a local policy on two existing keys. It does not create a contract, deposit or fee.

## 2. App map

The Expo inventory now has 52 route files including layouts. Home, Activity, Merchant and Profile
remain the four tabs. Before this change, /wallets listed local accounts but had no assignment
of roles; Pay, Request, Groups and Swap were identical on all accounts.
The only new route is /vault, reachable from /wallets, then /home after pairing.

## 3. Scoped scorecard

Heuristic scores for separating wallets, not an audit of the entire app or its security.
Ratings are out of 5. Weighted assessment: 59.4 before, 79.6 after.

| Dimension | Weight | Before to after | Evidence | Confidence |
| --- | ---: | --- | --- | --- |
| Product fit | 15 | 3 to 4 | /home keeps payment actions for Trade and exposes Vault | High |
| Navigation | 15 | 3 to 4 | /wallets adds role labels and a single setup route | High |
| Friction | 15 | 3 to 4 | /vault locks the recipient instead of copying an address | Medium |
| Transaction safety | 15 | 2 to 4 | lib/signingAccount.ts rejects stale Hold signers and non-transfer calls | High for tested cases |
| State completeness | 10 | 3 to 4 | app/vault.tsx handles empty, insufficient, offline and pending states; not all device-tested | Medium |
| Mobile accessibility | 10 | 3 to 3 | Named controls, scroll and full addresses checked at 360 px, no screen-reader test | Medium |
| Hierarchy | 8 | 3 to 4 | Active role and destination appear before the amount | High |
| Consistency | 5 | 4 to 5 | RecoveryScreen, AssetMark, Input, Button and PressScale reused | High |
| Motion and performance | 4 | 4 to 4 | Existing press feedback, one extra balance batch for the other account | Medium |
| Data honesty | 3 | 4 to 5 | Explicit testnet, quick-session and local-only notices; missing data not shown as zero | High |

## 4. Findings and checks

- High, transaction safety, /send and /fx. A name alone cannot constrain a previously opened
  signer. Recheck the active address and role at signing in lib/wallet.ts and lib/signingAccount.ts.
  Acceptance: a previously acquired Hold signer refuses messages, typed data, authorizations and sends.
- High, settlement, /vault. A lost RPC response could be mistaken for a failed send and lead to
  a duplicate. hooks/useSend.ts uses the signed transaction hash for lookup and reports uncertainty.
  Acceptance: tests/vault.test.ts records one mock submission, matching hash and no retry.
- Medium, role confusion, /home and /wallets. Identical shortcuts invite use of the wrong balance.
  Separate active labels and actions in app/(tabs)/home.tsx and app/wallets.tsx.
  Acceptance: opening /fx while using Hold redirects to /vault; Trade can open Swap.
- Medium, recovery, /vault. Browser quick sessions and regular web wallets have different
  lifetimes. components/wallet/VaultSetup.tsx explains this. lib/walletAccounts.ts refuses mixed
  storage. Acceptance: same-tab quick reload restores the pair without retaining imported credentials.

## 5. Navigation and labels

1. On localhost, create two disposable test wallets using Create test wallet. Add the second via
   Home > T Pay > Create another wallet. Do not import real keys for this test.
2. Home > T Pay > T Pay Vault > Choose Hold > Choose Trade > Review your Vault > Pair these wallets.
3. Hold has Receive, Vault, History and Wallets. Trade keeps Pay, Request, Groups and Swap.
4. In Vault choose Switch, verify both addresses and confirm. Switch changes the active wallet only.
5. With test funds, choose USDC, EURC or cirBTC and a positive amount. Leave native USDC for fees.
   Check both addresses, token contract, amount, chain and fee cap (0.02 test USDC) before confirming.
   Verify a successful receipt and the matching Transfer log on ArcScan. If pending, check the
   hash and both balances before attempting another transfer.
6. Only from Hold, Unpair Vault requires its last six address characters. This checks intent,
   not identity. Neither wallet is deleted and no assets move.

## 6. Change boundaries

- Now: one explicit pair per local directory, fixed destinations, token-specific precision,
  one-use transfer signer, fee cap and receipt verification. No new dependencies.
- Next: funded test transfers in each direction, native-device recovery and offline tests.
- Later: consider independent custody or onchain limits separately, not implied by this UI.
- Hide: normal payment and swap shortcuts on Hold, removal while paired, setup on an existing pair.

## 7. Verification

- Local web, 1280x720 and 360x740: created two disposable wallets, verified single-wallet prompt,
  disjoint roles, pairing, switching both ways, same-tab reload, insufficient balance, token change,
  wrong unpair suffix, cancellation, Hold redirect and Trade Swap entry. No transaction submitted.
- Arc Testnet RPC, chain 5042002, block 77387112: balanceOf returned zero for all three tokens
  on both temporary addresses. Block 77387359: six read-only eth_call simulations of transfer(0)
  returned true. These calls test contract compatibility only; zero is not a valid Vault amount.
- npm run type-check, npm run lint, npm test (110 passed, including 9 Vault cases), git diff --check,
  Expo web and iOS exports passed. Six nonzero transfers were signed with throwaway fixture keys
  and decoded with ethers against a mock transport, not sent to a network.

## 8. Residual risks

Hold is not cold storage. Existing approvals, use of keys outside T Pay, device compromise and
restoration on another device are outside this policy. Use independent backups. Web quick wallets
may be lost when closing the tab. Regular web wallets are temporary. No mainnet, funded transfer,
physical iOS device, Android or production security audit was tested. Metro still warns about
@noble/hashes and rpc-websockets export resolution; native hash/sign behavior remains unverified.
