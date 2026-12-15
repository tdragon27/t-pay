import { encodeFunctionData, type Hex } from 'viem';
import { api, client, type Session } from './groupPassClient';
import { prepareAction } from './groupPassActions';
import { type GroupPass, type GroupSeat } from '@/utils/groupPass';
import { passAbi, passContract } from '@/utils/groupPassContract';
import { checkoutAmounts, type Campaign, type Order, type SponsorState } from '@/utils/sponsoredPass';

export function sponsorRequest<T = SponsorState>(group: GroupPass, session: Session, data: object) {
  return api<T>(`/groups/${group.id}/sponsor`, data, session);
}

export async function prepareSponsorAction(
  group: GroupPass,
  session: Session,
  c: Campaign,
  action: 'fund' | 'spend' | 'withdraw',
  order?: Order,
  seat?: GroupSeat,
) {
  const account = session.address;
  if (action === 'fund') {
    if (c.seats !== group.seats.length || c.sponsor.toLowerCase() !== account.toLowerCase())
      throw new Error('Sponsor details changed.');
    const { proof } = await sponsorRequest<{ proof: Hex }>(group, session, { action });
    const data = encodeFunctionData({
      abi: passAbi,
      functionName: 'fund',
      args: [group.id, group.merchant, c.merchant, BigInt(c.cap), BigInt(c.seats), BigInt(c.ends), proof],
    });
    return prepareAction(account, data, BigInt(c.cap) * BigInt(c.seats));
  }
  const [sponsor, merchant, organizer, ends, cap, budget, spent, , closed] = await client.readContract({
    address: passContract,
    abi: passAbi,
    functionName: 'funds',
    args: [group.id],
  });
  if (
    closed ||
    sponsor.toLowerCase() !== c.sponsor ||
    merchant.toLowerCase() !== c.merchant ||
    organizer.toLowerCase() !== group.merchant.toLowerCase() ||
    String(cap) !== c.cap ||
    Number(ends) !== c.ends ||
    String(budget) !== c.budget ||
    String(spent) !== c.spent
  )
    throw new Error('The fund changed. Refresh and review again.');
  if (action === 'withdraw') {
    return prepareAction(
      account,
      encodeFunctionData({ abi: passAbi, functionName: 'withdraw', args: [group.id] }),
      0n,
    );
  }
  if (!seat?.mine || !seat.checkedIn || !order || order.invoice_id)
    throw new Error('Choose an eligible, checked-in ticket.');
  const { guest, total } = checkoutAmounts(order.amount, c.cap);
  const { proof, until } = await sponsorRequest<{ proof: Hex; until: number }>(group, session, {
    action,
    order: order.id,
    invoiceId: seat.invoiceId,
  });
  const data = encodeFunctionData({
    abi: passAbi,
    functionName: 'spend',
    args: [group.id, BigInt(seat.invoiceId), order.id, total, BigInt(until), proof],
  });
  return prepareAction(account, data, guest);
}
