const { randomBytes } = require('node:crypto');
const { parseAbi, isAddress, zeroAddress, parseEventLogs } = require('viem');

const abi = parseAbi([
  'function funds(bytes32) view returns(address sponsor,address merchant,address organizer,uint256 ends,uint256 cap,uint256 budget,uint256 spent,uint256 uses,bool closed)',
  'function orders(bytes32,bytes32) view returns(uint256 ticket,uint256 total,uint256 benefit)',
  'function used(uint256) view returns(bool)',
  'event Spent(bytes32 indexed group,uint256 indexed ticket,bytes32 indexed order,uint256 total,uint256 benefit)',
]);

function createSponsor(store, chain, settlement, fail) {
  const { address, sign } = settlement;
  const read = (functionName, args) => chain.client.readContract({ address, abi, functionName, args });
  function amount(raw) {
    if (typeof raw !== 'string' || !/^[1-9][0-9]{0,9}$/.test(raw) || BigInt(raw) > 1000000000n)
      fail(400, 'Enter an amount up to 1,000 USDC.');
    return raw;
  }
  function wallet(value) {
    if (
      typeof value !== 'string' ||
      !isAddress(value) ||
      [zeroAddress, address.toLowerCase()].includes(value.toLowerCase())
    )
      fail(400, 'Check the wallet address.');
    return value.toLowerCase();
  }
  async function verifyOrder(group, order, hash) {
    if (order.tx) return order;
    let payment;
    if (hash) {
      if (typeof hash !== 'string' || !/^0x[a-f0-9]{64}$/i.test(hash)) fail(400, 'Invalid hash.');
      const receipt = await chain.receipt(hash);
      const event =
        receipt?.status === 'success' &&
        parseEventLogs({ abi, eventName: 'Spent', logs: receipt.logs }).find(
          (log) =>
            log.address.toLowerCase() === address.toLowerCase() &&
            log.args.group === group.id &&
            log.args.order === order.id,
        );
      if (!event) fail(409, 'This receipt does not confirm this purchase.');
      payment = [event.args.ticket, event.args.total, event.args.benefit];
    } else payment = await read('orders', [group.id, order.id]);
    const [ticket, total, benefit] = payment;
    if (ticket > 0n) {
      if (String(total) !== order.amount || !store.getSeat(group.id, String(ticket)))
        fail(409, 'Order does not match the pass.');
      store.settleOrder(order.id, String(ticket), String(benefit), hash?.toLowerCase());
      return store.order(group.id, order.id);
    }
    return order;
  }
  return async function sponsor(group, user, data) {
    const id = group.id;
    const host = group.merchant.toLowerCase();
    const now = Math.floor(Date.now() / 1000);
    const action = data.action;
    const seats = store.getSeats(id);
    if (action === 'plan') {
      if (user !== host) fail(403, 'Only the group organizer can invite a sponsor.');
      const cap = amount(data.cap);
      if (BigInt(cap) * BigInt(seats.length) > 1000000000n) fail(400, 'Total budget exceeds 1,000 USDC.');
      if (![1, 24, 72].includes(data.hours)) fail(400, 'Invalid sponsorship window.');
      const ends = Math.min(now + data.hours * 3600, Math.floor(group.due_at / 1000) + 86400);
      if (ends <= now) fail(409, 'The event is closed.');
      if (!store.plan(id, wallet(data.sponsor), wallet(data.merchant), cap, ends, seats.length))
        fail(409, 'A sponsor was already invited.');
    }
    const c = store.campaign(id);
    if (!c) {
      if (action !== 'status') fail(404, 'Set up a sponsor first.');
      return { campaign: null };
    }
    await chain.verifyChain();
    const [sponsorAddress, merchant, organizer, expires, cap, budget, spent, uses, closed] = await read(
      'funds',
      [id],
    );
    const funded = sponsorAddress !== zeroAddress;
    if (
      funded &&
      (sponsorAddress.toLowerCase() !== c.sponsor ||
        merchant.toLowerCase() !== c.merchant ||
        organizer.toLowerCase() !== host ||
        Number(expires) !== c.ends ||
        String(cap) !== c.cap ||
        budget !== cap * BigInt(c.seats))
    )
      fail(409, 'Fund terms do not match Arc.');
    const live = funded && !closed && now < c.ends;
    if (action === 'fund') {
      if (user !== c.sponsor || funded || c.ends <= now)
        fail(403, 'This invitation is not available for funding.');
      return {
        proof: await sign('string,bytes32,address,address,address,uint256,uint256,uint256', [
          'fund',
          id,
          user,
          host,
          c.merchant,
          BigInt(c.cap),
          BigInt(c.seats),
          BigInt(c.ends),
        ]),
      };
    }
    if (action === 'order') {
      if (!live || user !== c.merchant) fail(403, 'Only the designated merchant can open a live invoice.');
      return store.newOrder('0x' + randomBytes(32).toString('hex'), id, amount(data.amount));
    }
    let order;
    if (data.order) {
      if (typeof data.order !== 'string' || !/^0x[a-f0-9]{64}$/.test(data.order)) fail(400, 'Invalid order.');
      order = store.order(id, data.order);
      if (!order) fail(404, 'Invoice not found for this group.');
      order = await verifyOrder(group, order, data.hash);
    }
    if (action === 'spend') {
      if (!order || order.invoice_id || !live || user === c.merchant)
        fail(409, 'This purchase is not available.');
      const seat = seats.find((row) => row.invoice_id === data.invoiceId);
      if (!seat?.checked_at || seat.payer !== user || seat.until_ms)
        fail(403, 'Check in with the wallet that bought this ticket.');
      const ticket = BigInt(seat.invoice_id);
      if (await read('used', [ticket])) fail(409, 'This pass was already redeemed.');
      const until = Math.min(c.ends, now + 180);
      return {
        until,
        proof: await sign('string,bytes32,uint256,address,address,bytes32,uint256,uint256', [
          'spend',
          id,
          ticket,
          user,
          c.merchant,
          order.id,
          BigInt(order.amount),
          BigInt(until),
        ]),
      };
    }
    if (!['plan', 'status'].includes(action)) fail(400, 'Unknown action.');
    const mine = seats.filter((s) => s.checked_at && s.payer === user);
    const used = funded ? await Promise.all(mine.map((s) => read('used', [BigInt(s.invoice_id)]))) : [];
    return {
      campaign: {
        ...c,
        funded,
        closed,
        live,
        budget: String(budget),
        spent: String(spent),
        uses: Number(uses),
      },
      order,
      orders: store.orderList(id, user),
      used: mine.filter((_, i) => used[i]).map((s) => s.invoice_id),
    };
  };
}
module.exports = { createSponsor };
