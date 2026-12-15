const { encodeAbiParameters, keccak256, parseAbiParameters, parseAbi, getAddress } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const deployment = require('../../contracts/deployments/groupPassTestnet.json');
const { invoiceManager } = require('./chain.cjs');

const abi = parseAbi([
  'function refunded(uint256) view returns (bool)',
  'function invoices() view returns (address)',
  'function verifier() view returns (address)',
  'event PassRefunded(uint256 indexed invoice,address indexed organizer,address indexed payer,uint256 amount)',
]);
const hash = (types, args) => keccak256(encodeAbiParameters(parseAbiParameters(types), args));

function createSettlement(client, override) {
  const config = override?.config ?? deployment;
  const address = config.address;
  const chainId = override?.chainId ?? 5042002;
  const contract = { address, abi };
  let signer;
  async function sign(types, args) {
    if (!signer) {
      const key =
        override?.key ??
        readFileSync(
          path.join(
            process.env.LOCALAPPDATA || require('node:os').homedir(),
            'TPay-Testnet',
            'group-verifier.key',
          ),
          'utf8',
        ).trim();
      const candidate = privateKeyToAccount(key);
      const [network, manager, verifier] = await Promise.all([
        client.getChainId(),
        client.readContract({ ...contract, functionName: 'invoices' }),
        client.readContract({ ...contract, functionName: 'verifier' }),
      ]);
      if (
        network !== chainId ||
        manager !== getAddress(override?.manager ?? invoiceManager) ||
        verifier !== candidate.address ||
        verifier !== getAddress(config.verifier)
      )
        throw Error('Wrong settlement configuration');
      signer = candidate;
    }
    const digest = hash('uint256,address,bytes32', [BigInt(chainId), address, hash(types, args)]);
    return signer.signMessage({ message: { raw: digest } });
  }
  async function reconcile(store, seat, tx) {
    const id = BigInt(seat.invoice_id);
    const block = await client.getBlock({ blockTag: 'latest' });
    const done = await client.readContract({
      ...contract,
      functionName: 'refunded',
      args: [id],
      blockNumber: block.number,
    });
    let verified;
    if (done && tx) {
      const receipt = await client.getTransactionReceipt({ hash: tx });
      const { parseEventLogs } = require('viem');
      if (
        receipt.status === 'success' &&
        parseEventLogs({ abi, eventName: 'PassRefunded', logs: receipt.logs }).some(
          (log) => log.address.toLowerCase() === address.toLowerCase() && log.args.invoice === id,
        )
      )
        verified = tx;
    }
    store.syncRefund(seat.invoice_id, done, Number(block.timestamp) * 1000, verified);
    return done;
  }
  async function refund(store, group, wallet, data, fail) {
    const seat = store.getSeat(group.id, data.invoiceId);
    if (!seat?.payer || seat.checked_at || wallet !== group.merchant.toLowerCase())
      fail(403, 'Only the organizer can refund an unused, paid pass.');
    if (await reconcile(store, seat, data.hash)) return { refunded: true };
    if (data.hash) fail(409, 'Refund not confirmed yet. Verify your transaction before trying again.');
    const lock = store.reserveRefund(
      group.id,
      seat.invoice_id,
      wallet,
      Math.floor(Date.now() / 1000 + 180) * 1000,
    );
    if (!lock || lock.confirmed) fail(409, 'This seat is no longer available for refund.');
    const until = lock.until_ms / 1000;
    const proof = await sign('string,uint256,address,address,uint256,uint256', [
      'refund',
      BigInt(seat.invoice_id),
      wallet,
      seat.payer,
      BigInt(seat.amount),
      BigInt(until),
    ]);
    return { payer: seat.payer, until, proof };
  }
  return { refund, reconcile, sign, address };
}
module.exports = { createSettlement };
