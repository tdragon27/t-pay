import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutAmounts, groupScanPath, toUSDC } from '../utils/sponsoredPass';
import { type Hex, createPublicClient, custom } from 'viem';

test('sponsored checkout uses base units and caps the benefit at the actual cost', () => {
  assert.deepEqual(checkoutAmounts('3000000', '2000000'), {
    guest: 1000000n,
    total: 3000000n,
    benefit: 2000000n,
  });
  assert.equal(checkoutAmounts('1', '2000000').benefit, 1n);
  assert.equal(toUSDC('0,000001'), 1n);
  for (const raw of ['1.0000001', '0', '1e2', '1001', '-1']) assert.throws(() => toUSDC(raw));
});
test('group scanner preserves shop order but never gives desk privilege', () => {
  const origin = 'https://example.com',
    id = '0x' + 'a'.repeat(64),
    order = '0x' + 'b'.repeat(64);
  const path = '/group-pass/' + id;
  assert.equal(
    groupScanPath(origin + path + '?order=' + order + '&desk=1', origin),
    path + '?order=' + order,
  );
  assert.equal(groupScanPath(origin + path + '?sponsor=1', origin), path + '?sponsor=1');
  assert.throws(() => groupScanPath(origin + path + '?order=oops', origin));
  assert.equal(groupScanPath('https://other.com' + path, origin), null);
});

const fs = require('node:fs');
const path = require('node:path');
const dir = path.resolve(__dirname, '../contracts');
test(
  'local EVM: paid tickets, guest consent, shop co-pay, offline recovery and refund',
  {
    skip:
      !fs.existsSync(path.join(dir, 'artifacts/src/SponsoredPass.sol/SponsoredPass.json')) ||
      !fs.existsSync(path.join(dir, 'node_modules/hardhat')),
  },
  async () => {
    const { openStore } = require('../backend-samples/group-pass/store.cjs');
    const { createSettlement } = require('../backend-samples/group-pass/settlement.cjs');
    const { createSponsor } = require('../backend-samples/group-pass/sponsor.cjs');
    const db = openStore(':memory:');
    const cwd = process.cwd();
    try {
      process.chdir(dir);
      const { ethers, network } = require('../contracts/node_modules/hardhat');
      const [host, sponsor, shop, guest, other] = await ethers.getSigners();
      const verifier = ethers.Wallet.createRandom();
      const token = await ethers.deployContract('MockUSDC');
      const invoices = await ethers.deployContract('InvoiceManager', [token.target, host.address, 0]);
      const pass = await ethers.deployContract('SponsoredPass', [invoices.target, verifier.address]);
      const client = createPublicClient({
        transport: custom({ request: (args) => network.provider.request(args) }),
        cacheTime: 0,
      });
      const settlement = createSettlement(client, {
        config: { address: pass.target, verifier: verifier.address },
        key: verifier.privateKey,
        chainId: 31337,
        manager: invoices.target,
      });
      const route = createSponsor(
        db,
        {
          client,
          verifyChain: async () => {},
          receipt: (hash: Hex) => client.getTransactionReceipt({ hash }),
        },
        settlement,
        (status: number, msg: string) => {
          throw new Error(msg);
        },
      );
      const id = ethers.id('Sponsor integration'),
        dueAt = Date.now() + 7200000;
      const seats = ['1', '2'].map((invoiceId, i) => ({ number: i + 1, invoiceId, amount: '4000000' }));
      db.publish({ id, name: 'Meetup', merchant: host.address, dueAt, block: '1', seats });
      const group = db.getGroup(id);
      const request = (who: typeof host, action: string, params = {}) =>
        route(group, who.address.toLowerCase(), { ...params, action });
      await token.mint(guest.address, 9000000);
      await token.connect(guest).approve(invoices.target, 8000000);
      for (const seat of seats) {
        await invoices.createInvoice(
          ethers.ZeroAddress,
          seat.amount,
          Math.floor(dueAt / 1000),
          'Meetup',
          'group',
        );
        const tx = await invoices.connect(guest).payInvoice(seat.invoiceId);
        db.recordPayment(id, seat.invoiceId, { payer: guest.address.toLowerCase(), hash: tx.hash });
      }
      const invite = { sponsor: sponsor.address, merchant: shop.address, cap: '2000000', hours: 1 };
      await assert.rejects(request(other, 'plan', invite));
      const { campaign: c } = await request(host, 'plan', invite);
      assert.equal(c.funded, false);
      await assert.rejects(request(guest, 'fund'));
      const grant = await request(sponsor, 'fund');
      await token.mint(sponsor.address, 4000000);
      await token.connect(sponsor).approve(pass.target, 4000000);
      await pass.connect(sponsor).fund(id, host.address, shop.address, c.cap, c.seats, c.ends, grant.proof);
      await assert.rejects(request(guest, 'order', { amount: '3000000' }));
      const order = (await request(shop, 'order', { amount: '3000000' })).id;
      const payload = { invoiceId: '1', order };
      await assert.rejects(request(guest, 'spend', payload));
      const code = 'tpay-checkin:v1:' + db.getSeat(id, '1').code;
      const scan = db.checkIn(id, code, host.address);
      const pending = db.getSeats(id)[0];
      assert.ok(db.consent(id, '1', guest.address.toLowerCase(), pending.nonce, true, Date.now()));
      assert.equal(db.checkIn(id, code, host.address, scan.key).status, 'checked_in');
      await assert.rejects(request(other, 'spend', payload));
      const redeem = await request(guest, 'spend', payload);
      await token.connect(guest).approve(pass.target, 1000000);
      const tx = await pass.connect(guest).spend(id, 1, order, 3000000, redeem.until, redeem.proof);
      const remote = await request(shop, 'status', { order });
      assert.equal(remote.order.invoice_id, '1');
      assert.equal(remote.campaign.spent, '2000000');
      assert.equal(String(await token.balanceOf(shop.address)), '3000000');
      assert.equal((await request(guest, 'status', { order, hash: tx.hash })).order.tx, tx.hash);
      await assert.rejects(request(guest, 'spend', payload));
      const proof = await settlement.refund(db, group, host.address.toLowerCase(), { invoiceId: '2' }, () => {
        throw new Error('Unexpected refusal');
      });
      await token.approve(pass.target, 4000000);
      const refund = await pass.refund(2, guest.address, proof.until, proof.proof);
      assert.ok(await settlement.reconcile(db, db.getSeat(id, '2'), refund.hash));
      assert.equal(db.getSeats(id)[1].confirmed, 1);
    } finally {
      db.close();
      process.chdir(cwd);
    }
  },
);
