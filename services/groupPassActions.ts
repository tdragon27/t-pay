import { encodeFunctionData, parseAbi, parseEventLogs, type Address, type Hex } from 'viem';
import { ERC20_ABI } from '@/lib/viemClient';
import {
  GROUP_BATCH,
  GROUP_INVOICE_MANAGER,
  GROUP_USDC,
  type GroupPass,
  type GroupSeat,
} from '@/utils/groupPass';
import { passAbi, passContract } from '@/utils/groupPassContract';
import {
  actionSigner,
  api,
  batchAbi,
  client,
  estimateFee,
  verifyChain,
  type Session,
} from './groupPassClient';

const paidAbi = parseAbi([
  'event InvoicePaid(uint256 indexed id,address indexed creator,address indexed payer,uint256 amountUsdc)',
]);
export type PassAction = { to: Address; data: Hex; account: Address; fee: string };

export async function prepareAction(account: Address, data: Hex, amount: bigint): Promise<PassAction> {
  await verifyChain();
  if (!passContract) throw new Error('Settlement contract is not configured.');
  const manager = await client.readContract({
    address: passContract,
    abi: passAbi,
    functionName: 'invoices',
  });
  if (manager.toLowerCase() !== GROUP_INVOICE_MANAGER.toLowerCase())
    throw new Error('Unexpected pass contract.');
  const tx =
    amount === 0n
      ? { account, to: passContract, data }
      : {
          account,
          to: GROUP_BATCH as Address,
          data: encodeFunctionData({
            abi: batchAbi,
            functionName: 'aggregate3',
            args: [
              [
                {
                  target: GROUP_USDC,
                  allowFailure: false,
                  callData: encodeFunctionData({
                    abi: ERC20_ABI,
                    functionName: 'approve',
                    args: [passContract, amount],
                  }),
                },
                { target: passContract, allowFailure: false, callData: data },
              ],
            ],
          }),
        };
  return { ...tx, fee: await estimateFee(tx) };
}
export async function sendAction(session: Session, tx: PassAction, onHash: (hash: Hex) => void) {
  const signer = await actionSigner(session);
  if (signer.address.toLowerCase() !== tx.account.toLowerCase())
    throw new Error('Wallet changed. Review again.');
  await client.call({ account: tx.account, to: tx.to, data: tx.data });
  const hash = await signer.send(tx.to, tx.data);
  onHash(hash);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 18000, pollingInterval: 1000 });
  if (receipt.status !== 'success') throw new Error('Transaction reverted on Arc Testnet.');
  return hash;
}
export async function prepareRefund(group: GroupPass, seat: GroupSeat, session: Session) {
  if (!seat.payer || !seat.paymentHash || seat.checkedIn || seat.refunded)
    throw new Error('This ticket cannot be refunded.');
  const receipt = await client.getTransactionReceipt({ hash: seat.paymentHash });
  const match = parseEventLogs({ abi: paidAbi, logs: receipt.logs, eventName: 'InvoicePaid' }).some(
    (event) =>
      event.address.toLowerCase() === GROUP_INVOICE_MANAGER.toLowerCase() &&
      event.args.id === BigInt(seat.invoiceId) &&
      event.args.creator.toLowerCase() === session.address.toLowerCase() &&
      event.args.amountUsdc === BigInt(seat.amount) &&
      event.args.payer.toLowerCase() === seat.payer?.toLowerCase(),
  );
  if (receipt.status !== 'success' || !match) throw new Error('Cannot verify original payer.');
  const result = await api<{ payer: Address; until: number; proof: Hex; refunded?: boolean }>(
    `/groups/${group.id}/refund`,
    { invoiceId: seat.invoiceId },
    session,
  );
  if (result.refunded || result.payer.toLowerCase() !== seat.payer.toLowerCase())
    throw new Error('Refund unavailable. Refresh the list.');
  const call = encodeFunctionData({
    abi: passAbi,
    functionName: 'refund',
    args: [BigInt(seat.invoiceId), result.payer, BigInt(result.until), result.proof],
  });
  return prepareAction(session.address, call, BigInt(seat.amount));
}
export function confirmRefund(id: Hex, invoiceId: string, hash: Hex, session: Session) {
  return api(`/groups/${id}/refund`, { invoiceId, hash }, session);
}
