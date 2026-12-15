import test from 'node:test';
import assert from 'node:assert/strict';
import { quickTestAllowed, quickTestSession, previewStorage } from '../lib/quickTestWallet';
import { createWalletVault } from '../lib/walletVault';
import { createNewWallet } from '../lib/walletCrypto';

async function browser() {
  const items = new Map<string, string>();
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const session = quickTestSession({
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, value) => { items.set(k, value); },
    removeItem: (k) => { items.delete(k); },
  }, async () => key);
  function open() {
    const adapter = previewStorage(session);
    return { vault: createWalletVault(adapter.storage), adapter };
  }
  return { items, open };
}

test('quick creation is opt-in for loopback Arc testnet only', () => {
  assert.ok(quickTestAllowed('1', 'testnet', '5042002', 'localhost'));
  assert.ok(quickTestAllowed('1', 'testnet', '5042002', '127.0.0.1'));
  assert.ok(!quickTestAllowed(undefined, 'testnet', '5042002', 'localhost'));
  assert.ok(!quickTestAllowed('1', 'production', '5042002', 'localhost'));
  assert.ok(!quickTestAllowed('1', 'testnet', '1', 'localhost'));
  assert.ok(!quickTestAllowed('1', 'testnet', '5042002', 'localhost.example.com'));
  assert.ok(!quickTestAllowed('1', 'testnet', '5042002', '192.168.1.6'));
});

test('a new quick wallet survives tab reload, has no backup proof and is removed on wipe', async () => {
  const { items, open } = await browser();
  const { adapter, vault } = open();
  const wallet = await createNewWallet();
  await adapter.retainNew(wallet.address, () => vault.save(wallet, { expectedCurrentAddress: null }));
  assert.ok(adapter.active());
  assert.equal(items.size, 1);
  const encoded = [...items.values()][0];
  assert.ok(!encoded.includes(wallet.mnemonic!) && !encoded.includes(wallet.privateKey));
  const reloaded = open();
  const record = await reloaded.vault.read();
  assert.equal(record?.address, wallet.address);
  assert.equal(record?.verifiedAt, null);
  assert.equal(record?.wordCount, 24);
  await assert.rejects(reloaded.adapter.retainNew(wallet.address, () => reloaded.vault.save(wallet)));
  await reloaded.vault.verifyBackup(wallet.address, wallet.mnemonic!, '');
  assert.ok((await open().vault.read())?.verifiedAt);
  await reloaded.vault.wipe();
  assert.equal(items.size, 0);
  assert.equal(await open().vault.read(), null);
});

test('regular saves and imports stay memory-only and cannot revive an old quick wallet', async () => {
  const { items, open } = await browser();
  const { adapter, vault } = open();
  const normal = await createNewWallet();
  await vault.save(normal);
  assert.equal(items.size, 0);
  assert.equal(await open().vault.read(), null);
  const quick = await createNewWallet();
  await assert.rejects(adapter.retainNew(quick.address, () => vault.save(quick, { expectedCurrentAddress: null })));
  assert.equal((await vault.read())?.address, normal.address);
  const other = open();
  await other.adapter.retainNew(quick.address, () => other.vault.save(quick, { expectedCurrentAddress: null }));
  await other.vault.save(normal, { expectedCurrentAddress: quick.address });
  assert.equal(items.size, 0);
  assert.equal(await open().vault.read(), null);
});

test('a damaged test session does not replace itself with a different wallet', async () => {
  const { items, open } = await browser();
  const { adapter, vault } = open();
  const wallet = await createNewWallet();
  await adapter.retainNew(wallet.address, () => vault.save(wallet, { expectedCurrentAddress: null }));
  const [slot, text] = [...items][0];
  const copy = JSON.parse(text);
  copy.data[0] ^= 1;
  items.set(slot, JSON.stringify(copy));
  await assert.rejects(open().vault.read(), /reopen/);
  await assert.rejects(open().vault.save(wallet, { expectedCurrentAddress: null }));
});
