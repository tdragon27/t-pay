# Wallet creation and recovery hardening

## Product thesis and top jobs

T Pay remains a testnet-first payment wallet. Recovery work supports three jobs:
create a wallet with a usable offline backup, restore the intended address, and
check an existing backup without moving funds or replacing the signing key.
This is not a mainnet security certification.

## App map and scope

The Expo route inventory contains 48 route files. Navigation stays unchanged:

- `/welcome` -> `/create-wallet` or `/import-wallet` -> `/home`.
- Settings -> recovery phrase reveal or `/security-backup`.
- No new top-level destination, transaction route, dependency, blockchain call,
  balance calculation or signing flow was added.

The approved minimal direction is retained: existing dark/cyan tokens, General
Sans headings, Inter body, Space Mono addresses, one 520-point content column,
shared buttons, 44-point reveal/back controls and no decorative animation.

## Findings and acceptance checks

### High: mixed identity and recovery data

Previously, saving an imported private key did not remove the preceding seed.
Separate writes could leave inconsistent recovery metadata. `lib/walletVault.ts`
now writes one versioned SecureStore record, verifies the read-back, serializes
operations and checks key/address/recovery consistency before commit. A rejected
write preserves the prior record; a completed write with a read-back timeout is
reported as unverified and can be retried using the same candidate.
Create/import navigation is blocked while that write is unverified; import keeps
the candidate through backgrounding so retry cannot silently generate another key.

Acceptance: private-key replacement has no mnemonic or inherited backup status;
failed writes, stale address reviews and concurrent replacements cannot mix keys.

### High: checkbox represented as backup verification

The former global `tpay_backup_confirmed_v1` checkbox is not trusted or migrated.
Creation now requires four distinct randomly selected word positions. Advanced
creation additionally requires all three passphrase words. The vault revalidates
that proof before setting the wallet-specific verification timestamp.

Existing wallets can re-enter an offline phrase and exact passphrase in
`security-backup`. Verification derives and compares the active address before
recording a successful check. This does not establish that a backup will remain
available, and it is not an authentication factor or a security score.

Acceptance: wrong words/passphrase cannot set a verified timestamp or replace a
signing key. Imported private-key wallets are labeled honestly, not as 24 words.

### High: import immediately overwrote the active wallet

Import now derives an in-memory candidate, then displays its full address and
derivation path. No write occurs until the user explicitly confirms. An optional
previous public address blocks confirmation on mismatch. Replacing a different
local wallet requires a separate backup acknowledgement and clearly labeled
replacement button; no funds are moved. A stale review is rejected by the vault.

Supported imports: BIP39 English phrases of 12/15/18/21/24 words, T Pay's three
secret words, arbitrary BIP39 passphrases, and raw private keys under Advanced.
Arbitrary passphrases keep significant case/whitespace and use NFKD only. T Pay's
existing generated three-word format retains its established normalization.

Acceptance: candidate address matches the independent derivation tests; incorrect
passphrases are described as opening a different valid wallet, not as invalid or
detectable from an empty balance.

### Medium: secret visibility and misleading terminology

The phrase and passphrase are displayed in separate creation steps. Fields are
masked by default; native multiline is used only while deliberately revealed.
Background/blur hides details, clears typed secrets and invalidates asynchronous
reveal/preview results. The privacy curtain removes children rather than drawing
a transparent overlay over them. Settings phrase reveal uses the same lifecycle
guard. Final success retains the public address, not the staged wallet object.

The UI consistently says "24 words + separate passphrase", not a 27-word BIP39
mnemonic. The Generate new secret words action exists only before save and states
that changing a passphrase changes the address. Browser warnings appear before
generation/import and explain that credentials disappear on tab reload/close.

Acceptance: component tests verify hidden words are absent from rendered markup,
covered content is not rendered, and input controls have accessible labels.
Physical-device screenshot/keyboard validation is still required.

### High: automatic data loss after failed PIN attempts

The ten-attempt wallet wipe was removed. Failed attempts now use bounded,
increasing lock delays. The existing testnet PIN/biometric flag remains disabled;
this change does not silently turn those features on.

## Storage schema and compatibility

`tpay_wallet_record_v2` contains:

```typescript
{
  version: 2;
  address: Hex;
  privateKey: Hex;
  mnemonic?: string;
  kind: 'phrase' | 'passphrase' | 'private-key';
  wordCount: number;
  verifiedAt: number | null;
  needsRecoveryVerification: boolean;
}
```

- The passphrase is never included in the serialized record.
- Native uses the existing SecureStore with WHEN_UNLOCKED_THIS_DEVICE_ONLY.
- Web uses a module-memory adapter, not localStorage. It remains a test preview,
  not a defense against script compromise or a production browser key vault.
- Legacy v1 reads preserve the original private key and address without writing
  a migration automatically. Standard legacy seeds are checked against the key.
- A legacy advanced seed cannot be verified without its passphrase. Signing is
  unchanged, but phrase reveal is blocked until an offline recovery check proves
  the match. The old global checkbox is not evidence of this match.
- Explicit save/recovery verification commits v2 before cleaning v1. Cleanup is
  best-effort and retried on a subsequent explicit save/wipe; a failed cleanup
  can leave old encrypted v1 entries but cannot reactivate them over v2.
- Explicit wipe writes an authoritative tombstone before legacy cleanup. A
  corrupt v2 record does not silently fall back to a previous v1 wallet.
- A corrupt active record fails closed. A dedicated damaged-vault recovery UI is
  not implemented in this change; do not discard a record without an offline
  backup. Read-back failures alone do not mean the secure write failed.

Mutable seed/key byte buffers and HDKey instances are cleaned up after derivation
where possible. JavaScript strings and library-internal copies cannot be reliably
zeroized; no complete-memory-erasure claim is made.

## Scorecard

Scores are a scoped code/flow assessment, not a mainnet readiness score. Visual
and mobile scores remain provisional because final screenshots were unavailable.

| Dimension | Before /5 | After /5 | Evidence / confidence |
|---|---:|---:|---|
| Product fit | 4 | 4 | Recovery supports payment jobs; high |
| Information architecture | 3 | 4 | Separate phrase/passphrase and explicit import review; high |
| Core-flow friction | 3 | 4 | One action per step, more deliberate backup effort; medium |
| Safety and trust | 2 | 4 | Vault/proof/identity tests; not a signing audit; high in scope |
| State completeness | 2 | 4 | Retry, wrong backup, stale review, background and saved states; medium |
| Mobile accessibility | 3 | 3 | Tokens, keyboard avoidance, labeled 44-point controls; device unverified |
| Visual hierarchy | 2 | 3 | Shared recovery shell and restrained layout; provisional |
| Design consistency | 2 | 4 | Shared theme and recovery components; medium |
| Motion/performance | 3 | 4 | Removed bounce/auto-redirect and artificial generation delay; medium |
| Data/testnet honesty | 3 | 4 | Scoped backup status, browser/testnet warnings; high |

## Verification

- `npm test`: 78 passing tests, including 23 wallet/crypto/storage tests and four
  component-render privacy tests. Existing 51 payment tests remain passing.
- `npm run type-check`: passed.
- `npm run lint`: passed without warnings.
- Expo web export and iOS Hermes bundle: passed. Exports are ignored under `.expo`.
- Crypto checks cover the published BIP39 seed vector, independent ethers
  derivation for 12/24 words and arbitrary passphrases, NFKD/case/whitespace,
  private-key bounds, key-derived message verification, and failure without a
  cryptographic RNG. Public test fixtures must never receive funds.
- Storage checks cover failures, stale/concurrent replacements, retry after an
  uncertain write, legacy mismatch/advanced migration, and tombstone behavior.
- UI component tests render actual shared React components with stubbed native
  primitives. These are not end-to-end device/browser tests.
- A non-secret HTML flow draft was rendered in the browser before UI changes.
  Final screenshot inspection was blocked by the browser tool's automatic
  permission/usage denial. No alternate browser-control workaround was used.
- No real wallet seeds, private keys or browser wallet storage were inspected.
  No transaction was signed/broadcast and no real device wallet was replaced.

## Warnings and remaining gates

Metro still reports export-resolution fallbacks for `@noble/hashes/crypto.js`
(root, ethers and Circle App Kit copies), and `rpc-websockets` on iOS. CLI also
reports a NO_COLOR/FORCE_COLOR conflict. No warning was suppressed. The Node
crypto vectors pass, but equivalence of all native Metro-resolved hash/signing
paths is **not yet verified**. iOS bundling is not an execution test on iOS.

Before claiming production readiness:

1. Run create/import/backup checks on real iOS and Android devices, including
   background during generation/save, gestures while saving, keyboard, font
   scaling and screen reader behavior. Never include real secrets in screenshots.
2. Verify native RNG, derivation and signing paths with public known-answer test
   vectors and a development build; review the remaining dependency warnings.
3. Design authenticated key release and centralized signing authorization. The
   existing optional PIN uses a fast salted hash and client-side attempts; it is
   not a hardware-enforced key-release policy. PIN hardening is deferred, not
   represented as fixed by the new backoff behavior.
4. OS-level screenshot/recording prevention and recents shielding are not added
   here. JS hiding is best effort and does not protect every OS snapshot, camera,
   compromised device, leaked derived private key or malicious transaction.
5. Watch-only accounts, hardware/external signers, damaged-vault recovery UX and
   production security gates remain follow-up work, not silently enabled features.

## Sources

- BIP39: https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki
- Expo SDK 54 SecureStore: https://docs.expo.dev/versions/v54.0.0/sdk/securestore/
- UX criteria: local tpay-wallet-ux-auditor product model, scorecard and guardrails.
