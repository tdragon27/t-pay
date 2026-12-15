import assert from 'node:assert/strict';
import test from 'node:test';
import { HDNodeWallet, Wallet } from 'ethers';
import { mnemonicToSeedSync } from '@scure/bip39';
import { createNewWallet, deriveFromMnemonic, generateAdvancedSecretWords, importFromPrivateKey, requireSecureRandom, validateMnemonic } from '../lib/walletCrypto';
import { createWalletVault, LEGACY_KEYS, VAULT_KEY, WalletSaveUnverifiedError } from '../lib/walletVault';
import { chooseRecoveryPositions, matchesExpectedAddress, matchesRecoveryProof } from '../utils/recoveryProof';

// Public BIP39 / Ethereum test fixtures. Never fund these addresses.
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const phrase24 = Array(23).fill('abandon').concat('art').join(' ');
const secret = 'apple window orange';
const proof = { positions: [0, 3, 7, 11], answers: ['abandon', 'abandon', 'abandon', 'about'] };
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  let failWrite = false;
  let failDelete = false;
  const storage = {
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => { if (failWrite) throw new Error('Injected write failure'); data.set(key, value); },
    removeItem: async (key: string) => { if (failDelete) throw new Error('Injected delete failure'); data.delete(key); },
  };
  return { data, vault: createWalletVault(storage), failWrites: () => { failWrite = true; }, failDeletes: () => { failDelete = true; } };
}
test('BIP39 published seed vector matches the installed implementation', () => {
  assert.equal(Buffer.from(mnemonicToSeedSync(phrase, 'TREZOR')).toString('hex'),
    'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04');
});
test('12/24-word derivation matches ethers, including arbitrary passphrases', async () => {
  for (const mnemonic of [phrase, phrase24]) for (const passphrase of ['', secret, ' TREZOR ', 'caf\u00e9']) {
    const ours = await deriveFromMnemonic(mnemonic, passphrase);
    const reference = HDNodeWallet.fromPhrase(mnemonic, passphrase);
    assert.equal(ours.address, reference.address);
    assert.equal(ours.privateKey, reference.privateKey);
  }
});
test('passphrase NFKD is preserved without case or whitespace folding', async () => {
  assert.equal((await deriveFromMnemonic(phrase, 'caf\u00e9')).address, (await deriveFromMnemonic(phrase, 'cafe\u0301')).address);
  const original = await deriveFromMnemonic(phrase, 'Secret');
  assert.notEqual(original.address, (await deriveFromMnemonic(phrase, 'secret')).address);
  assert.notEqual(original.address, (await deriveFromMnemonic(phrase, 'Secret ')).address);
});
test('known private key address and invalid private key boundaries', async () => {
  assert.equal((await importFromPrivateKey('1'.padStart(64, '0'))).address, '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf');
  for (const key of ['0'.repeat(64), 'f'.repeat(64), 'zz', '1'.repeat(63)]) await assert.rejects(importFromPrivateKey(key));
});
test('generation uses 24 valid words and independent three-word passphrase', async () => {
  const passphrase = generateAdvancedSecretWords();
  const wallet = await createNewWallet(passphrase);
  assert.equal(wallet.mnemonic!.split(' ').length, 24);
  assert.equal(passphrase.split(' ').length, 3);
  assert.equal(validateMnemonic(wallet.mnemonic!), true);
  assert.equal((await deriveFromMnemonic(wallet.mnemonic!, passphrase)).address, wallet.address);
  assert.notEqual((await deriveFromMnemonic(wallet.mnemonic!)).address, wallet.address);
});
test('missing CSPRNG fails closed', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    assert.throws(requireSecureRandom); assert.throws(generateAdvancedSecretWords); await assert.rejects(createNewWallet());
  }
  finally { Object.defineProperty(globalThis, 'crypto', descriptor); }
});
test('backup challenge requires four distinct correct positions', () => {
  assert.equal(matchesRecoveryProof(phrase, proof), true);
  assert.equal(matchesRecoveryProof(phrase, { ...proof, answers: ['wrong', ...proof.answers.slice(1)] }), false);
  assert.equal(matchesRecoveryProof(phrase, { positions: [0, 0, 0, 0], answers: Array(4).fill('abandon') }), false);
  for (const length of [12, 15, 18, 21, 24]) assert.equal(new Set(chooseRecoveryPositions(length)).size, 4);
  assert.throws(() => chooseRecoveryPositions(27));
});
test('single record persists matched identity and never persists passphrase', async () => {
  const m = memory(); const wallet = await deriveFromMnemonic(phrase, secret);
  await m.vault.save(wallet, { proof: { ...proof, passphrase: secret }, expectedCurrentAddress: null });
  assert.equal(m.data.get(VAULT_KEY)!.includes(secret), false);
  const stored = await m.vault.read();
  assert.equal(stored?.address, wallet.address); assert.equal(stored?.kind, 'passphrase'); assert.ok(stored?.verifiedAt);
});
test('invalid backup proof or wrong recovery address never changes stored wallet', async () => {
  const m = memory(); const wallet = await deriveFromMnemonic(phrase);
  await m.vault.save(wallet);
  const before = m.data.get(VAULT_KEY);
  await assert.rejects(m.vault.save(wallet, { proof: { ...proof, passphrase: secret } }));
  await assert.rejects(m.vault.verifyBackup(wallet.address, phrase, secret));
  assert.equal(m.data.get(VAULT_KEY), before);
});
test('private-key replacement clears seed and backup status', async () => {
  const m = memory(); await m.vault.save(await deriveFromMnemonic(phrase), { proof });
  const replacement = await importFromPrivateKey('2'.padStart(64, '0'));
  await m.vault.save(replacement);
  const record = await m.vault.read();
  assert.equal(record?.mnemonic, undefined); assert.equal(record?.verifiedAt, null); assert.equal(record?.kind, 'private-key');
});
test('failed write preserves the old record', async () => {
  const m = memory(); const original = await deriveFromMnemonic(phrase);
  await m.vault.save(original); m.failWrites();
  await assert.rejects(m.vault.save(await deriveFromMnemonic(phrase, secret)));
  assert.equal((await m.vault.read())?.address, original.address);
});
test('legacy mismatched seed is not advertised as a backup', async () => {
  const key = (await importFromPrivateKey('2'.padStart(64, '0'))).privateKey;
  const m = memory({ [LEGACY_KEYS.privateKey]: key, [LEGACY_KEYS.mnemonic]: phrase });
  assert.equal((await m.vault.read())?.mnemonic, undefined);
  assert.equal((await m.vault.read())?.privateKey, key);
});
test('legacy advanced wallet remains usable but requires recovery verification', async () => {
  const wallet = await deriveFromMnemonic(phrase, secret);
  const m = memory({ [LEGACY_KEYS.privateKey]: wallet.privateKey, [LEGACY_KEYS.mnemonic]: phrase, [LEGACY_KEYS.advanced]: '1' });
  assert.equal((await m.vault.read())?.needsRecoveryVerification, true);
  await m.vault.verifyBackup(wallet.address, phrase, secret);
  assert.equal((await m.vault.read())?.needsRecoveryVerification, false);
  assert.equal(m.data.has(LEGACY_KEYS.mnemonic), false);
});
test('wipe tombstone prevents legacy resurrection when deletion fails', async () => {
  const wallet = await deriveFromMnemonic(phrase);
  const m = memory({ [LEGACY_KEYS.privateKey]: wallet.privateKey }); m.failDeletes();
  await m.vault.wipe(); assert.equal(await m.vault.read(), null);
});
test('corrupt v2 record never silently falls back to legacy key', async () => {
  const m = memory({ [VAULT_KEY]: '{bad', [LEGACY_KEYS.privateKey]: (await deriveFromMnemonic(phrase)).privateKey });
  await assert.rejects(m.vault.read(), /could not be verified/);
});
test('replacement requires the reviewed current address and address comparison is strict', async () => {
  const m = memory(); const a = await deriveFromMnemonic(phrase); const b = await deriveFromMnemonic(phrase, secret);
  await m.vault.save(a);
  await assert.rejects(m.vault.save(b, { expectedCurrentAddress: null }));
  assert.equal((await m.vault.read())?.address, a.address);
  assert.equal(matchesExpectedAddress(a.address, a.address.toLowerCase()), true);
  assert.equal(matchesExpectedAddress(a.address, b.address), false);
  assert.equal(matchesExpectedAddress(a.address, '0x123'), false);
});
test('derived signing key produces an independently verifiable signature', async () => {
  const wallet = await deriveFromMnemonic(phrase, secret);
  const { verifyMessage } = await import('ethers');
  const signature = await new Wallet(wallet.privateKey).signMessage('T Pay public recovery test');
  assert.equal(verifyMessage('T Pay public recovery test', signature), wallet.address);
});

test('concurrent replacements are serialized and reject a stale address review', async () => {
  const m = memory(); const a = await deriveFromMnemonic(phrase); const b = await deriveFromMnemonic(phrase, secret);
  const c = await deriveFromMnemonic(phrase, 'other passphrase');
  await m.vault.save(a);
  const results = await Promise.allSettled([
    m.vault.save(b, { expectedCurrentAddress: a.address }),
    m.vault.save(c, { expectedCurrentAddress: a.address }),
  ]);
  assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].status, 'rejected');
  assert.equal((await m.vault.read())?.address, b.address);
});
test('a failed operation does not poison the serialized vault queue', async () => {
  const m = memory(); const wallet = await deriveFromMnemonic(phrase);
  await assert.rejects(m.vault.save({ ...wallet, address: '0x0000000000000000000000000000000000000000' }));
  await m.vault.save(wallet); assert.equal((await m.vault.read())?.address, wallet.address);
});
test('legacy 12-word recovery is recognized without carrying forward the old checkbox', async () => {
  const wallet = await deriveFromMnemonic(phrase);
  const m = memory({ [LEGACY_KEYS.privateKey]: wallet.privateKey, [LEGACY_KEYS.mnemonic]: phrase, tpay_backup_confirmed_v1: 'true' });
  const record = await m.vault.read();
  assert.equal(record?.wordCount, 12); assert.equal(record?.verifiedAt, null); assert.equal(record?.mnemonic, phrase);
});
test('valid recovery check never replaces the signing key', async () => {
  const m = memory(); const wallet = await deriveFromMnemonic(phrase, ' Arbitrary PASSphrase ');
  await m.vault.save(await importFromPrivateKey(wallet.privateKey));
  await m.vault.verifyBackup(wallet.address, phrase, ' Arbitrary PASSphrase ');
  const record = await m.vault.read();
  assert.equal(record?.privateKey, wallet.privateKey); assert.equal(record?.kind, 'passphrase'); assert.ok(record?.verifiedAt);
  assert.equal(m.data.get(VAULT_KEY)!.includes(' Arbitrary PASSphrase '), false);
});
test('clearing storage after commit failure never exposes mixed v1/v2 credentials', async () => {
  const a = await deriveFromMnemonic(phrase); const b = await deriveFromMnemonic(phrase, secret);
  const m = memory({ [LEGACY_KEYS.privateKey]: a.privateKey, [LEGACY_KEYS.mnemonic]: phrase });
  m.failDeletes(); await m.vault.save(b);
  assert.equal((await m.vault.read())?.privateKey, b.privateKey);
  assert.equal((await m.vault.read())?.kind, 'passphrase');
});
test('read-back failure leaves a complete retryable record rather than mismatched keys', async () => {
  const data = new Map<string, string>(); let failRead = false; let failOnce = true;
  const vault = createWalletVault({
    getItem: async (key) => { if (failRead) { failRead = false; throw new Error('Read timeout'); } return data.get(key) ?? null; },
    setItem: async (key, value) => { data.set(key, value); failRead = failOnce; failOnce = false; },
    removeItem: async (key) => { data.delete(key); },
  });
  const wallet = await deriveFromMnemonic(phrase);
  await assert.rejects(vault.save(wallet, { expectedCurrentAddress: null }), WalletSaveUnverifiedError);
  assert.equal((await vault.read())?.address, wallet.address);
  await vault.save(wallet, { expectedCurrentAddress: null });
  assert.equal((await vault.read())?.address, wallet.address);
});
