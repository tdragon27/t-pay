const { createPublicClient, getAddress, http, parseAbi, parseEventLogs } = require('viem');

const chainId = 5042002;
const invoiceManager = '0x4F558D1BE50c32e599527b18c459353707E04707';
const usdc = '0x3600000000000000000000000000000000000000';
const batch = '0x522fAf9A91c41c443c66765030741e4AaCe147D0';
const tag = /^TPAY-GROUP-V1:[0-9a-f]{32}$/;
const abi = parseAbi([
  'event InvoiceCreated(uint256 indexed id,address indexed creator,address indexed payer,uint256 amountUsdc,uint256 dueAt,string invoiceNumber,string metadataCid)',
  'event InvoicePaid(uint256 indexed id,address indexed creator,address indexed payer,uint256 amountUsdc)',
  'function getInvoice(uint256 id) view returns ((address creator,address payer,uint256 amountUsdc,uint256 dueAt,uint256 paidAt,uint8 status,string metadataCid,string invoiceNumber))',
  'function usdc() view returns (address)',
]);

function parseGroupReceipt(receipt, organizer) {
  if (
    receipt.status !== 'success' ||
    receipt.from.toLowerCase() !== organizer.toLowerCase() ||
    receipt.to?.toLowerCase() !== batch.toLowerCase()
  )
    return null;
  const events = parseEventLogs({
    abi,
    eventName: 'InvoiceCreated',
    logs: receipt.logs.filter((log) => log.address.toLowerCase() === invoiceManager.toLowerCase()),
    strict: true,
  });
  if (events.length < 2 || events.length > 50) return null;
  const { creator, dueAt, invoiceNumber: name, metadataCid } = events[0].args;
  if (
    creator.toLowerCase() !== organizer.toLowerCase() ||
    !tag.test(metadataCid) ||
    !name.trim() ||
    name.length > 60 ||
    /[\u0000-\u001f\u007f]/.test(name) ||
    dueAt <= 0n ||
    dueAt > 4_102_444_800n
  )
    return null;
  const amounts = events.map(({ args }) => args.amountUsdc);
  const total = amounts.reduce((sum, amount) => sum + amount, 0n);
  const seatCount = BigInt(events.length);
  if (total < seatCount || total > 1_000_000_000n) return null;
  const ids = new Set();
  for (const [index, { args }] of events.entries()) {
    const expected = total / seatCount + (BigInt(index) < total % seatCount ? 1n : 0n);
    if (
      args.creator !== creator ||
      args.dueAt !== dueAt ||
      args.invoiceNumber !== name ||
      args.metadataCid !== metadataCid ||
      !/^0x0{40}$/i.test(args.payer) ||
      args.amountUsdc !== expected ||
      ids.has(args.id)
    )
      return null;
    ids.add(args.id);
  }
  return {
    id: receipt.transactionHash.toLowerCase(),
    name,
    merchant: getAddress(creator),
    dueAt: Number(dueAt) * 1000,
    block: String(receipt.blockNumber),
    seats: events.map(({ args }, index) => ({
      invoiceId: String(args.id),
      number: index + 1,
      amount: String(args.amountUsdc),
    })),
  };
}

function parsePaymentReceipt(receipt, group, seat, payer) {
  if (receipt.status !== 'success') return null;
  const [event] = parseEventLogs({
    abi,
    eventName: 'InvoicePaid',
    logs: receipt.logs.filter((log) => log.address.toLowerCase() === invoiceManager.toLowerCase()),
    strict: true,
  }).filter(
    ({ args }) =>
      args.id === BigInt(seat.invoice_id) &&
      args.creator.toLowerCase() === group.merchant.toLowerCase() &&
      args.amountUsdc === BigInt(seat.amount) &&
      (!payer || args.payer.toLowerCase() === payer.toLowerCase()),
  );
  return event
    ? { payer: event.args.payer.toLowerCase(), hash: receipt.transactionHash.toLowerCase() }
    : null;
}

function createChain() {
  const client = createPublicClient({
    transport: http('https://rpc.testnet.arc.io', { timeout: 6000, retryCount: 0 }),
  });
  let ready;
  function verifyChain() {
    if (!ready)
      ready = Promise.all([
        client.getChainId(),
        client.readContract({ address: invoiceManager, abi, functionName: 'usdc' }),
      ])
        .then(([id, token]) => {
          if (id !== chainId || token.toLowerCase() !== usdc)
            throw new Error('Arc Testnet and the invoice token could not be verified.');
        })
        .catch((error) => {
          ready = undefined;
          throw error;
        });
    return ready;
  }
  async function receipt(hash) {
    try {
      return await client.getTransactionReceipt({ hash });
    } catch (error) {
      if (error.name === 'TransactionReceiptNotFoundError') return null;
      throw error;
    }
  }
  async function discover(group, seat) {
    const id = BigInt(seat.invoice_id);
    const invoice = await client.readContract({
      address: invoiceManager,
      abi,
      functionName: 'getInvoice',
      args: [id],
    });
    if (invoice.status !== 1) return null;
    // Find the payment's timestamp on chain to keep eth_getLogs within a small range.
    let low = BigInt(group.created_block);
    let high = await client.getBlockNumber();
    while (low < high) {
      const mid = (low + high) / 2n;
      const block = await client.getBlock({ blockNumber: mid });
      if (block.timestamp < invoice.paidAt) low = mid + 1n;
      else high = mid;
    }
    const first = low;
    high = await client.getBlockNumber();
    while (low < high) {
      const mid = (low + high + 1n) / 2n;
      const block = await client.getBlock({ blockNumber: mid });
      if (block.timestamp > invoice.paidAt) high = mid - 1n;
      else low = mid;
    }
    const events = await client.getContractEvents({
      address: invoiceManager,
      abi,
      eventName: 'InvoicePaid',
      args: { id },
      fromBlock: first,
      toBlock: low,
      strict: true,
    });
    const hash = events[0]?.transactionHash;
    if (!hash) return null;
    const confirmed = await receipt(hash);
    return confirmed && parsePaymentReceipt(confirmed, group, seat);
  }
  return { verifyChain, receipt, discover, client };
}

module.exports = { createChain, parseGroupReceipt, parsePaymentReceipt, invoiceManager, batch };
