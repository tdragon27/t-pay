import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyMessage, Transaction } from 'ethers';
import { createNewWallet, deriveFromMnemonic, generateAdvancedSecretWords, importFromPrivateKey } from '../lib/walletCrypto';
import { createWalletVault, LEGACY_KEYS, VAULT_KEY, WalletSaveUnverifiedError, type VaultStorage } from '../lib/walletVault';
import { ACCOUNTS_KEY, createWalletAccounts, assertActive, recordKey, MAX_WALLETS } from '../lib/walletAccounts';
import { signingAccount } from '../lib/signingAccount';
import { browserWallets } from '../lib/browserWallets';
import { quickTestSession } from '../lib/quickTestWallet';

function storage() {
  const rows = new Map<string, string>();
  const store: VaultStorage = {
    getItem: async key => rows.get(key) ?? null,
    setItem: async (key, value) => { rows.set(key, value); },
    removeItem: async key => { rows.delete(key); },
  };
  return { rows, store, accounts: createWalletAccounts(store) };
}

test('v1 legacy and v2 original survive adding, switching and reloading a separate wallet', async () => {
  const a = await deriveFromMnemonic(Array(11).fill('abandon').concat('about').join(' '));
  const b = await createNewWallet(generateAdvancedSecretWords());
  for (const legacy of [true, false]) {
    const { rows, store, accounts } = storage();
    if (legacy) {
      rows.set(LEGACY_KEYS.privateKey, a.privateKey);
      rows.set(LEGACY_KEYS.mnemonic, a.mnemonic!);
    } else await createWalletVault(store).save(a);
    const before = rows.get(VAULT_KEY);
    await accounts.add(b, { expectedCurrentAddress: a.address });
    assert.equal(rows.get(VAULT_KEY), before);
    assert.equal((await accounts.read())?.kind, 'passphrase');
    const list = JSON.stringify(await accounts.list());
    assert.ok(!list.includes(b.privateKey) && !list.includes(a.mnemonic!) && !list.includes(b.mnemonic!));
    assert.ok(!Array.from(rows.values()).join('').includes(b.recoveryPassphrase!));
    await assert.rejects(accounts.verifyBackup(b.address, b.mnemonic!, ''), /different/);
    await accounts.verifyBackup(b.address, b.mnemonic!, b.recoveryPassphrase!);
    await accounts.select(a.address, b.address);
    const reopened = createWalletAccounts(store);
    assert.equal((await reopened.read())?.address, a.address);
    assert.equal((await reopened.read())?.wordCount, 12);
    await reopened.select(b.address, a.address);
    assert.ok((await reopened.read())?.verifiedAt);
  }
});

test('duplicate imports, concurrent adds and stale removal cannot change an unrelated record', async () => {
  const { accounts } = storage();
  const a = await createNewWallet();
  const b = await createNewWallet();
  const c = await createNewWallet();
  await accounts.add(a, { expectedCurrentAddress: null });
  await assert.rejects(accounts.add(await importFromPrivateKey(a.privateKey), { expectedCurrentAddress: a.address }), /already saved/);
  const results = await Promise.allSettled([b, c].map(w => accounts.add(w, { expectedCurrentAddress: a.address })));
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected']);
  await assert.rejects(accounts.removeActive(a.address), /changed/);
  await assert.rejects(accounts.select(c.address, b.address), /not found/);
  await assert.rejects(accounts.verifyBackup(a.address, a.mnemonic!, ''), /changed/);
  assert.equal((await accounts.list()).entries.length, 2);
  assert.equal(await accounts.removeActive(b.address), a.address);
  assert.equal((await accounts.read())?.mnemonic, a.mnemonic);
  assert.equal(await accounts.removeActive(a.address), null);
  assert.equal(await accounts.read(), null);
});

test('tampered directory and mismatched signing keys fail closed', async () => {
  const { accounts, rows } = storage();
  const a = await createNewWallet();
  const b = await createNewWallet();
  await accounts.add(a, { expectedCurrentAddress: null });
  await accounts.add(b, { expectedCurrentAddress: a.address });
  const [one, two] = (await accounts.list()).entries.map(recordKey);
  rows.set(one, rows.get(two)!);
  await assert.rejects(accounts.select(a.address, b.address), /changed/);
  assert.equal((await accounts.read())?.address, b.address);
  rows.set(ACCOUNTS_KEY, 'invalid');
  await assert.rejects(accounts.read(), /verified/);
  await assert.rejects(accounts.add(a, { expectedCurrentAddress: null }), /verified/);
});

test('index write failure preserves old active wallet; retry after uncertain write is idempotent', async () => {
  const { accounts, store, rows } = storage();
  const a = await createNewWallet();
  const b = await createNewWallet();
  await accounts.add(a, { expectedCurrentAddress: null });
  const write = store.setItem;
  store.setItem = async (key, value) => {
    if (key === ACCOUNTS_KEY) throw new Error('full');
    await write(key, value);
  };
  await assert.rejects(accounts.add(b, { expectedCurrentAddress: a.address }), WalletSaveUnverifiedError);
  assert.equal((await accounts.read())?.address, a.address);
  store.setItem = async (key, value) => {
    await write(key, value);
    if (key === ACCOUNTS_KEY) throw new Error('read back');
  };
  await assert.rejects(accounts.add(b, { expectedCurrentAddress: a.address }), WalletSaveUnverifiedError);
  store.setItem = write;
  await accounts.add(b, { expectedCurrentAddress: a.address });
  assert.equal((await accounts.list()).entries.length, 2);
  assert.equal(rows.size, 3);
});

test('interrupted deletion resumes without erasing any other wallet or resurrecting legacy credentials', async () => {
  const { store, accounts, rows } = storage();
  const a = await createNewWallet();
  const b = await createNewWallet();
  rows.set(LEGACY_KEYS.privateKey, a.privateKey);
  await accounts.add(b, { expectedCurrentAddress: a.address });
  await accounts.select(a.address, b.address);
  const write = store.setItem;
  store.setItem = async (key, value) => {
    if (key === VAULT_KEY) throw new Error('interrupted');
    await write(key, value);
  };
  await assert.rejects(accounts.removeActive(a.address), /interrupted/);
  store.setItem = write;
  const reopened = createWalletAccounts(store);
  assert.equal((await reopened.read())?.address, b.address);
  assert.ok(!rows.has(LEGACY_KEYS.privateKey));
  assert.equal((await reopened.list()).entries.length, 1);
});

test('local test tab restores quick wallets only; ordinary imports and advanced secrets never enter the snapshot', async () => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  let data: string | null = null;
  const session = quickTestSession({
    getItem: () => data, setItem: (_, value) => { data = value; }, removeItem: () => { data = null; },
  }, async () => key);
  const open = () => createWalletAccounts(browserWallets(session), true);
  const a = await createNewWallet(), b = await createNewWallet(), c = await createNewWallet(generateAdvancedSecretWords());
  const old = storage();
  await createWalletVault(old.store).save(a);
  await session.retain(old.rows.get(VAULT_KEY)!);
  const accounts = open();
  await accounts.add(b, { expectedCurrentAddress: a.address }, true);
  await accounts.add(c, { expectedCurrentAddress: b.address });
  assert.equal((await accounts.list()).entries.length, 3);
  assert.ok(!String(data).includes(a.privateKey));
  const snapshot = (await session.load())!;
  assert.ok(!snapshot.includes(c.address) && !snapshot.includes(c.privateKey) && !snapshot.includes(c.mnemonic!));
  await accounts.select(b.address, c.address);
  const reopened = open();
  assert.equal((await reopened.read())?.address, b.address);
  assert.equal((await reopened.list()).entries.length, 2);
  await reopened.removeActive(b.address);
  assert.equal((await open().read())?.address, a.address);
  await reopened.removeActive(a.address);
  assert.equal(data, null);
});

test('Arc Testnet offline signing checks sender again after switching or locking, without broadcasting', async () => {
  const a = await createNewWallet();
  const b = await createNewWallet();
  let selected: string | null = a.address;
  const signer = signingAccount(a.privateKey, async expected => assertActive(expected, selected));
  const message = 'T Pay local account test';
  const signature = await signer.signMessage({ message });
  assert.equal(verifyMessage(message, signature).toLowerCase(), a.address.toLowerCase());
  const tx = { chainId: 5042002, to: b.address, value: 0n, gas: 21000n, nonce: 0, gasPrice: 1n, type: 'legacy' as const };
  const signed = Transaction.from(await signer.signTransaction(tx));
  assert.equal(signed.chainId, 5042002n);
  assert.equal(signed.from?.toLowerCase(), a.address.toLowerCase());
  selected = b.address;
  await assert.rejects(signer.signTransaction(tx), /changed/);
  await assert.rejects(signer.signMessage({ message }), /changed/);
  selected = null;
  await assert.rejects(signer.signTransaction(tx), /changed/);
});

test('wallet limit keeps the index compact without overwriting a saved record', async () => {
  const { accounts, rows } = storage();
  for (let i = 0; i < MAX_WALLETS; i++) {
    const key = await importFromPrivateKey((await createNewWallet()).privateKey);
    await accounts.add(key, { expectedCurrentAddress: (await accounts.list()).active });
  }
  const last = (await accounts.list()).active;
  assert.ok(rows.get(ACCOUNTS_KEY)!.length < 2000);
  await assert.rejects(accounts.add(await createNewWallet(), { expectedCurrentAddress: last }), /limit/);
  assert.equal((await accounts.read())?.address, last);
});
