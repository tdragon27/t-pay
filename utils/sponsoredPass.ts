import { parseUnits, type Address, type Hex } from 'viem';
import { getGroupIdFromLink, isGroupHash } from './groupPass';

export type Campaign = {
  sponsor: Address;
  merchant: Address;
  cap: string;
  seats: number;
  ends: number;
  funded: boolean;
  closed: boolean;
  live: boolean;
  budget: string;
  spent: string;
  uses: number;
};
export type Order = { id: Hex; amount: string; invoice_id?: string; benefit?: string; tx?: Hex };
export type SponsorState = { campaign: Campaign | null; order?: Order; orders?: Order[]; used?: string[] };
export function toUSDC(text: string) {
  const raw = text.trim().replace(',', '.');
  if (!/^\d{1,4}(?:\.\d{1,6})?$/.test(raw)) throw new Error('Use up to six decimal places.');
  const value = parseUnits(raw, 6);
  if (value <= 0n || value > 1000000000n) throw new Error('Enter more than 0 and at most 1,000 USDC.');
  return value;
}
export function checkoutAmounts(raw: string, limit: string) {
  const total = BigInt(raw);
  const cap = BigInt(limit);
  if (total <= 0n || cap <= 0n) throw new Error('Invalid purchase.');
  const benefit = total < cap ? total : cap;
  return { total, benefit, guest: total - benefit };
}
export function groupScanPath(data: string, origin: string) {
  const id = getGroupIdFromLink(data, origin);
  if (!id) return null;
  const params = new URL(data).searchParams;
  const order = params.get('order');
  if (params.has('order') && (!isGroupHash(order) || params.getAll('order').length !== 1))
    throw new Error('Invalid sponsored invoice.');
  return (
    '/group-pass/' +
    id +
    (order ? '?order=' + order.toLowerCase() : params.get('sponsor') === '1' ? '?sponsor=1' : '')
  );
}
