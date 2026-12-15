import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { encodeAbiParameters, encodeEventTopics, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { getGroupIdFromLink, splitGroupTotal } from '../utils/groupPass';

const { openStore } = require('../backend-samples/group-pass/store.cjs');
const { makeServer } = require('../backend-samples/group-pass/server.cjs');
const {
  parseGroupReceipt,
  parsePaymentReceipt,
  invoiceManager,
  batch,
} = require('../backend-samples/group-pass/chain.cjs');
// Known public fixture keys. They are used only to sign local test challenges.
const host = privateKeyToAccount(`0x${'1'.padStart(64, '0')}`);
const alice = privateKeyToAccount(`0x${'2'.padStart(64, '0')}`);
const bob = privateKeyToAccount(`0x${'3'.padStart(64, '0')}`);
const createHash = `0x${'a'.repeat(64)}`;
const aliceHash = `0x${'b'.repeat(64)}`;
const bobHash = `0x${'c'.repeat(64)}`;
const deadline = 1_900_000_000n;
const zero = `0x${'0'.repeat(40)}` as const;
const abi = parseAbi([
  'event InvoiceCreated(uint256 indexed id,address indexed creator,address indexed payer,uint256 amountUsdc,uint256 dueAt,string invoiceNumber,string metadataCid)',
  'event InvoicePaid(uint256 indexed id,address indexed creator,address indexed payer,uint256 amountUsdc)',
]);
function created(id: bigint, amount = 4_000_000n) {
  return {
    address: invoiceManager,
    topics: encodeEventTopics({
      abi,
      eventName: 'InvoiceCreated',
      args: { id, creator: host.address, payer: zero },
    }),
    data: encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }, { type: 'string' }, { type: 'string' }],
      [amount, deadline, 'Arc Workshop', `TPAY-GROUP-V1:${'0'.repeat(32)}`],
    ),
  };
}
function paid(id: bigint, payer: typeof alice.address, hash: string) {
  return {
    status: 'success',
    transactionHash: hash,
    to: batch,
    from: payer,
    logs: [
      {
        address: invoiceManager,
        topics: encodeEventTopics({
          abi,
          eventName: 'InvoicePaid',
          args: { id, creator: host.address, payer },
        }),
        data: encodeAbiParameters([{ type: 'uint256' }], [4_000_000n]),
      },
    ],
  };
}
const creation = {
  status: 'success',
  from: host.address,
  to: batch,
  transactionHash: createHash,
  blockNumber: 123n,
  logs: [created(9n), created(10n), created(11n)],
};

test('equal-price seats preserve exact USDC totals and reject invalid shares', () => {
  assert.deepEqual(splitGroupTotal('12', 3), [4_000_000n, 4_000_000n, 4_000_000n]);
  assert.deepEqual(splitGroupTotal('1', 3), [333_334n, 333_333n, 333_333n]);
  assert.throws(() => splitGroupTotal('1.0000001', 3));
  assert.throws(() => splitGroupTotal('0.000001', 3));
  assert.throws(() => splitGroupTotal('1001', 2));
  assert.equal(splitGroupTotal('12', 50).length, 50);
  assert.throws(() => splitGroupTotal('12', 51));
});

test('only configured-origin group QR links resolve to a checkout', () => {
  const base = 'https://example.com';
  assert.equal(getGroupIdFromLink(`${base}/group-pass/${createHash}?desk=1`, base), createHash);
  assert.equal(getGroupIdFromLink(`https://another.example/group-pass/${createHash}`, base), null);
  assert.equal(getGroupIdFromLink(`${base}/group-pass/not-an-invoice`, base), null);
});

test('creation receipt binds seats to verified Arc invoice IDs and organizer', () => {
  const group = parseGroupReceipt(creation, host.address);
  assert.deepEqual(
    group.seats.map((seat: { invoiceId: string }) => seat.invoiceId),
    ['9', '10', '11'],
  );
  assert.equal(parseGroupReceipt(creation, alice.address), null);
  assert.equal(parseGroupReceipt({ ...creation, status: 'reverted' }, host.address), null);
  assert.equal(parseGroupReceipt({ ...creation, logs: [created(9n), created(9n)] }, host.address), null);
  assert.equal(
    parseGroupReceipt({ ...creation, logs: [created(9n), created(10n, 8_000_000n)] }, host.address),
    null,
  );
});

test('payment proof rejects a same-price payment for a different invoice or wallet', () => {
  const group = parseGroupReceipt(creation, host.address);
  const receipt = paid(10n, bob.address, bobHash);
  assert.equal(
    parsePaymentReceipt(receipt, group, { invoice_id: '9', amount: '4000000' }, bob.address),
    null,
  );
  assert.equal(
    parsePaymentReceipt(receipt, group, { invoice_id: '10', amount: '4000000' }, alice.address),
    null,
  );
  assert.equal(
    parsePaymentReceipt(
      { ...receipt, status: 'reverted' },
      group,
      { invoice_id: '10', amount: '4000000' },
      bob.address,
    ),
    null,
  );
  assert.deepEqual(
    parsePaymentReceipt(receipt, group, { invoice_id: '10', amount: '4000000' }, bob.address),
    { payer: bob.address.toLowerCase(), hash: bobHash },
  );
});

test('HTTP Group Pass pays seats out of order and consumes a private QR once across restarts', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'tpay-group-test-'));
  const dbPath = join(temp, 'group.sqlite');
  const store = openStore(dbPath);
  const receipts = new Map([
    [createHash, creation],
    [aliceHash, paid(9n, alice.address, aliceHash)],
    [bobHash, paid(10n, bob.address, bobHash)],
  ]);
  const server = makeServer({
    store,
    chain: {
      verifyChain: async () => {},
      receipt: async (hash: string) => receipts.get(hash),
      discover: async () => null,
    },
    site: 'http://localhost:8094',
  });
  const root = '/api/group-pass';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}${root}`;
  async function request(path: string, data?: object, token?: string) {
    const response = await fetch(`${base}${path}`, {
      method: data ? 'POST' : 'GET',
      headers: {
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }
  async function login(account: typeof host) {
    const { body } = await request('/challenge', { address: account.address });
    const proof = { nonce: body.nonce, signature: await account.signMessage({ message: body.message }) };
    const result = await request('/session', proof);
    assert.equal(result.status, 200);
    assert.equal((await request('/session', proof)).status, 401);
    return result.body.token as string;
  }
  try {
    const hostToken = await login(host);
    const aliceToken = await login(alice);
    const bobToken = await login(bob);
    assert.equal((await request('/groups', { hash: createHash }, aliceToken)).status, 400);
    assert.equal((await request('/groups', { hash: createHash }, hostToken)).status, 200);
    const group = `/groups/${createHash}`;
    const second = await request(`${group}/payment`, { invoiceId: '10', hash: bobHash }, bobToken);
    assert.deepEqual(
      second.body.seats.map((seat: { paid: boolean }) => seat.paid),
      [false, true, false],
    );
    const bobCode = second.body.seats[1].code;
    assert.match(bobCode, /^tpay-checkin:v1:[0-9a-f]{48}$/);
    assert.equal(
      (await request(`${group}/payment`, { invoiceId: '9', hash: bobHash }, bobToken)).status,
      409,
    );
    const first = await request(`${group}/payment`, { invoiceId: '9', hash: aliceHash }, aliceToken);
    assert.deepEqual(
      first.body.seats.map((seat: { paid: boolean }) => seat.paid),
      [true, true, false],
    );
    assert.equal(first.body.seats[1].code, undefined);
    assert.equal((await request(group)).body.seats[1].code, undefined);
    assert.equal((await request(`${group}/check-in`, { code: bobCode }, bobToken)).status, 403);
    assert.equal((await request('/tickets')).status, 401);
    const mine = await request('/tickets', undefined, bobToken);
    assert.equal(mine.body.length, 1);
    assert.equal(mine.body[0].invoiceId, '10');
    assert.equal(mine.body[0].code, undefined);
    assert.equal((await request('/groups', undefined, hostToken)).body[0].received, '8000000');
    const desk = `${group}/check-in`;
    const begin = await request(desk, { code: bobCode }, hostToken);
    assert.equal(begin.body.status, 'waiting');
    assert.equal((await request(desk, { code: bobCode }, hostToken)).status, 409);
    const prove = { code: bobCode, key: begin.body.key };
    assert.equal((await request(desk, prove, hostToken)).body.status, 'waiting');
    const nonce = (await request(group, undefined, bobToken)).body.seats[1].scan.id;
    const accept = { nonce, approve: true, invoiceId: '10' };
    assert.equal((await request(`${group}/consent`, accept, aliceToken)).status, 409);
    assert.equal((await request(`${group}/consent`, accept, bobToken)).status, 200);
    assert.equal((await request(desk, { code: bobCode, key: 'a'.repeat(48) }, hostToken)).status, 409);
    const results = await Promise.all([request(desk, prove, hostToken), request(desk, prove, hostToken)]);
    assert.deepEqual(results.map((result) => result.body.status).sort(), [
      'already_checked_in',
      'checked_in',
    ]);
    assert.equal((await request(group, undefined, bobToken)).body.seats[1].code, undefined);
    assert.equal(
      store.reserveRefund(createHash, '10', host.address.toLowerCase(), Date.now() + 10000),
      undefined,
    );
    store.reserveRefund(createHash, '9', host.address.toLowerCase(), Date.now() + 10000);
    assert.equal((await request(desk, { code: first.body.seats[0].code }, hostToken)).status, 409);
    store.syncRefund('9', true, Date.now());
    assert.equal((await request('/groups', undefined, hostToken)).body[0].refunded, '4000000');
    assert.equal((await request('/tickets', undefined, aliceToken)).body[0].refunded, true);
    const reopened = openStore(dbPath);
    try {
      assert.equal(reopened.checkIn(createHash, bobCode, host.address).status, 'already_checked_in');
    } finally {
      reopened.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
