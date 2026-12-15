import test from 'node:test';
import assert from 'node:assert/strict';
import { Transaction } from 'ethers';
import {
  createWalletClient, custom, encodeFunctionData, erc20Abi, encodeEventTopics, keccak256, toHex,
  type Hex, type TransactionReceipt,
} from 'viem';
import { arcTestnet } from '../constants/chains';
import { ARC_TESTNET_TOKENS as tokens } from '../constants/tokens';
import { browserWallets } from '../lib/browserWallets';
import { quickTestSession } from '../lib/quickTestWallet';
import { createNewWallet } from '../lib/walletCrypto';
import { createWalletAccounts, parseDirectory } from '../lib/walletAccounts';
import { signingAccount, vaultSigningAccount } from '../lib/signingAccount';
import { checkSigningRole, checkVaultTransaction, matchesVaultReceipt, reviewVaultTransfer, vaultAmount, vaultRole } from '../lib/vaultPolicy';

async function fixture() {
  const hold = await createNewWallet(), trade = await createNewWallet();
  const pair = { hold: hold.address, trade: trade.address };
  const move = reviewVaultTransfer(pair, hold.address, 'USDC', '1.25');
  const tx = {
    chainId: arcTestnet.id, type: 'eip1559' as const, to: tokens.USDC.contractAddress,
    value: 0n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, gas: 70_000n, nonce: 0,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [move.to, move.amount] }),
  };
  return { hold, trade, pair, move, tx };
}

test('pair persists across wallet changes, a third wallet, deletion of an unrelated wallet and reload', async () => {
  const { hold, trade, pair } = await fixture();
  const third = await createNewWallet();
  const storage = browserWallets();
  const accounts = createWalletAccounts(storage);
  await accounts.add(hold, { expectedCurrentAddress: null });
  await assert.rejects(accounts.pair(pair, hold.address), /different/);
  await accounts.add(trade, { expectedCurrentAddress: hold.address });
  await assert.rejects(accounts.pair(pair, hold.address), /changed/);
  await assert.rejects(accounts.pair({ ...pair, trade: hold.address }, trade.address), /different/);
  await accounts.pair(pair, trade.address);
  await assert.rejects(accounts.pair({ trade: hold.address, hold: trade.address }, trade.address), /Unpair/);
  await assert.rejects(accounts.removeActive(trade.address), /Unpair/);
  await assert.rejects(accounts.unpair(pair, trade.address, hold.address.slice(-6)), /Hold/);
  await accounts.add(third, { expectedCurrentAddress: trade.address });
  assert.equal(vaultRole((await accounts.list()).vault, third.address), null);
  await accounts.removeActive(third.address);
  const reopened = createWalletAccounts(storage);
  assert.deepEqual((await reopened.list()).vault, pair);
  await assert.rejects(reopened.removeActive(hold.address), /Unpair/);
  await assert.rejects(reopened.unpair(pair, hold.address, ''), /confirm/);
  await reopened.unpair(pair, hold.address, hold.address.slice(-6));
  assert.equal((await reopened.list()).vault, undefined);
  assert.equal((await reopened.read())?.address, hold.address);
  assert.equal((await reopened.list()).entries.length, 2);
});

test('a corrupted pairing fails closed, legacy directories are still accepted', async () => {
  const { pair } = await fixture();
  const old = { version: 1, active: pair.hold, entries: [{ id: 1, address: pair.hold }] };
  assert.equal(parseDirectory(JSON.stringify(old)).vault, undefined);
  for (const vault of [null, {}, pair, { ...pair, trade: pair.hold }]) {
    assert.throws(() => parseDirectory(JSON.stringify({ ...old, vault })), /verified/);
  }
});

test('only a complete quick pair survives encrypted browser reload; imported credentials are not retained', async () => {
  const { pair, hold, trade } = await fixture();
  let raw: string | null = null;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const session = quickTestSession({
    getItem: () => raw, setItem: (_, v) => { raw = v; }, removeItem: () => { raw = null; },
  }, async () => key);
  const open = () => createWalletAccounts(browserWallets(session), true);
  const a = open();
  await a.add(hold, { expectedCurrentAddress: null }, true);
  await a.add(trade, { expectedCurrentAddress: hold.address });
  await assert.rejects(a.pair(pair, trade.address), /storage/);
  assert.ok(!(await session.load())!.includes(trade.address));
  const b = open();
  await b.add(trade, { expectedCurrentAddress: hold.address }, true);
  await b.pair(pair, trade.address);
  await b.select(hold.address, trade.address);
  assert.deepEqual((await open().list()).vault, pair);
  assert.equal((await open().read())?.address, pair.hold);
  assert.ok(!String(raw).includes(hold.privateKey));
});

test('normal signer checks Hold restrictions even when acquired before pairing', async () => {
  const { pair, hold, trade, tx } = await fixture();
  let current: typeof pair | undefined;
  const guard = async (address: Hex) => checkSigningRole(current, address);
  const stale = signingAccount(hold.privateKey, guard);
  current = pair;
  await assert.rejects(stale.signTransaction(tx), /Hold/);
  await assert.rejects(stale.signMessage({ message: 'test' }), /Hold/);
  await assert.rejects(stale.sign({ hash: keccak256(tx.data) }), /Hold/);
  await assert.rejects(stale.signTypedData({ types: { Note: [] }, primaryType: 'Note', message: {} }), /Hold/);
  await assert.rejects(stale.signAuthorization({ chainId: arcTestnet.id, nonce: 0, address: trade.address }), /Hold/);
  const ordinary = signingAccount(trade.privateKey, guard);
  assert.equal(Transaction.from(await ordinary.signTransaction(tx)).from, trade.address);
});

test('Viem writeContract reaches a mock transport with the correct signed transfer in each direction for each Arc token', async () => {
  const { pair, hold, trade, tx } = await fixture();
  for (const source of [hold, trade]) {
    for (const token of Object.values(tokens)) {
      const move = reviewVaultTransfer(pair, source.address, token.symbol, token.decimals === 8 ? '0.00000001' : '0.000001');
      const account = vaultSigningAccount(source.privateKey, move, async from => checkSigningRole(pair, from, move));
      const broadcasts: Hex[] = [];
      const client = createWalletClient({
        account, chain: arcTestnet,
        transport: custom({ async request({ method, params }) {
          if (method === 'eth_chainId') return toHex(arcTestnet.id);
          if (method !== 'eth_sendRawTransaction') throw new Error('Unexpected RPC: ' + method);
          broadcasts.push(params[0]);
          return keccak256(params[0]);
        } }, { retryCount: 0 }),
      });
      await client.writeContract({
        address: token.contractAddress, abi: erc20Abi, functionName: 'transfer', args: [move.to, move.amount],
        nonce: 0, gas: tx.gas, maxFeePerGas: tx.maxFeePerGas, maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
      });
      assert.equal(broadcasts.length, 1);
      const signed = Transaction.from(broadcasts[0]);
      assert.equal(signed.from, source.address);
      assert.equal(signed.chainId, 5042002n);
      assert.equal(signed.to?.toLowerCase(), token.contractAddress.toLowerCase());
      assert.equal(signed.data, encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [source === hold ? trade.address : hold.address, 1n] }));
      await assert.rejects(account.signTransaction(tx), /one reviewed/);
    }
  }
});

test('a lost RPC response retains the signed hash for lookup with no retry or second signature', async () => {
  const { pair, move, hold, tx } = await fixture();
  const signed: Hex[] = [];
  const attempted: Hex[] = [];
  const client = createWalletClient({
    account: vaultSigningAccount(hold.privateKey, move, async from => checkSigningRole(pair, from, move), hash => signed.push(hash)),
    chain: arcTestnet,
    transport: custom({ async request({ method, params }) {
      if (method === 'eth_chainId') return toHex(arcTestnet.id);
      if (method !== 'eth_sendRawTransaction') throw new Error('Unexpected RPC: ' + method);
      attempted.push(keccak256(params[0]));
      throw new Error('Lost connection');
    } }, { retryCount: 0 }),
  });
  await assert.rejects(client.writeContract({
    address: tx.to, abi: erc20Abi, functionName: 'transfer', args: [move.to, move.amount],
    nonce: 0, gas: tx.gas, maxFeePerGas: tx.maxFeePerGas, maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
  }));
  assert.equal(attempted.length, 1);
  assert.deepEqual(signed, attempted);
});

test('Hold blocks approvals, other recipients, wrong amounts, chains, assets, native value, authorization and fee overflow', async () => {
  const { pair, move, hold, tx } = await fixture();
  const badCalls = [
    { chainId: 1 }, { to: tokens.EURC.contractAddress }, { value: 1n }, { type: 'legacy' },
    { authorizationList: [] }, { gas: 9_000_000n }, { gasPrice: 2n }, { data: '0x' as Hex },
    { data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [move.to, move.amount] }) },
    { data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [move.from, move.amount] }) },
    { data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [move.to, move.amount + 1n] }) },
  ];
  for (const patch of badCalls) assert.throws(() => checkVaultTransaction(move, { ...tx, ...patch }), /reviewed/);
  assert.throws(() => checkSigningRole(undefined, hold.address, move), /changed/);
  assert.throws(() => checkSigningRole(pair, hold.address, { ...move, to: hold.address }), /changed/);
  const stale = vaultSigningAccount(hold.privateKey, move, async () => checkSigningRole(pair, pair.trade, move));
  await assert.rejects(stale.signTransaction(tx), /changed/);
  await assert.rejects(stale.signMessage(), /one reviewed/);
});

test('Vault never rounds extra decimals, zero or malformed amounts into a transfer', () => {
  for (const value of ['1.0000001', '1e5', '-1', '0', '', '1,200.00', '9'.repeat(80)]) {
    assert.equal(vaultAmount(value, 6), null);
  }
  assert.equal(vaultAmount('0,000001', 6), 1n);
  assert.equal(vaultAmount('0.00000001', 8), 1n);
});

test('receipt must match hash, event contract, sender, recipient and exact amount', async () => {
  const { move } = await fixture();
  const hash = keccak256('0x01');
  const event = {
    address: tokens.USDC.contractAddress,
    blockHash: hash, blockNumber: 1n, transactionHash: hash, transactionIndex: 0,
    logIndex: 0, removed: false,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: move.from, to: move.to } }) as [Hex, Hex, Hex],
    data: toHex(move.amount, { size: 32 }),
  };
  const receipt: Pick<TransactionReceipt, 'status' | 'transactionHash' | 'logs'> = {
    status: 'success', transactionHash: hash, logs: [event],
  };
  assert.ok(matchesVaultReceipt(move, hash, receipt));
  assert.ok(!matchesVaultReceipt(move, hash, { ...receipt, status: 'reverted' }));
  assert.ok(!matchesVaultReceipt(move, keccak256('0x02'), receipt));
  assert.ok(!matchesVaultReceipt({ ...move, symbol: 'EURC' }, hash, receipt));
  assert.ok(!matchesVaultReceipt({ ...move, from: move.to }, hash, receipt));
  assert.ok(!matchesVaultReceipt({ ...move, to: move.from }, hash, receipt));
  assert.ok(!matchesVaultReceipt({ ...move, amount: 5n }, hash, receipt));
});
