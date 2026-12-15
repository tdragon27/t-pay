import test from 'node:test';
import assert from 'node:assert/strict';
import { passBenefit } from '../components/group-pass/passBenefit';
import type { GroupSeat } from '../utils/groupPass';
import type { SponsorState } from '../utils/sponsoredPass';

const seat: GroupSeat = {
  invoiceId: '41', number: 2, checkedIn: false,
  amount: '1000000', paid: true, mine: true,
};
const wallet = '0x0000000000000000000000000000000000000001';
const status: SponsorState = {
  campaign: {
    merchant: wallet, sponsor: wallet, seats: 2, ends: 4102444800, cap: '5123456',
    funded: true, closed: false, live: true, budget: '10246912', spent: '0', uses: 0,
  },
  used: [],
};

test('ticket and home show the live USDC cap, not the ticket price', () => {
  assert.equal(passBenefit(seat, status)?.limit, '5.123456');
  assert.equal(passBenefit({ ...seat, checkedIn: true }, status)?.limit, '5.123456');
});

test('hide benefits on stale, incomplete, expired, inactive or claimed campaigns', () => {
  assert.equal(passBenefit(seat), null);
  assert.equal(passBenefit(seat, { campaign: null }), null);
  assert.equal(passBenefit(seat, { ...status, used: undefined }), null);
  assert.equal(passBenefit(seat, { ...status, used: ['41'] }), null);
  for (const change of [{ ends: 1 }, { closed: true }, { funded: false }, { live: false }]) {
    assert.equal(passBenefit(seat, { ...status, campaign: { ...status.campaign!, ...change } }), null);
  }
});

test('unpaid, refunded, pending refund or another wallet never get a sponsored stub', () => {
  for (const change of [{ mine: false }, { refunded: true }, { refundPending: true }, { paid: false }]) {
    assert.equal(passBenefit({ ...seat, ...change }, status), null);
  }
});
