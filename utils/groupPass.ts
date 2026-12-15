import { formatUnits } from 'viem';

export const GROUP_CHAIN_ID = 5042002;
export const GROUP_RPC = 'https://rpc.testnet.arc.io';
export const GROUP_EXPLORER = 'https://explorer.testnet.arc.io';
export const GROUP_INVOICE_MANAGER = '0x4F558D1BE50c32e599527b18c459353707E04707';
export const GROUP_USDC = '0x3600000000000000000000000000000000000000';
export const GROUP_BATCH = '0x522fAf9A91c41c443c66765030741e4AaCe147D0';
export const GROUP_MAX_SEATS = 50;
export const GROUP_TAG = 'TPAY-GROUP-V1:';
export const GROUP_CODE_PREFIX = 'tpay-checkin:v1:';

export type GroupHash = `0x${string}`;
export type GroupAddress = `0x${string}`;
export interface GroupSeat {
  invoiceId: string;
  number: number;
  amount: string;
  paid: boolean;
  checkedIn: boolean;
  paymentHash?: GroupHash;
  mine?: boolean;
  payer?: GroupAddress;
  checkedAt?: number;
  scan?: { id: string; expires: number; approved?: boolean };
  refundPending?: boolean;
  refunded?: boolean;
  refundHash?: GroupHash;
  code?: string;
}
export interface GroupPass {
  id: GroupHash;
  name: string;
  merchant: GroupAddress;
  dueAt: number;
  admissionsEnd: number;
  seats: GroupSeat[];
}

export function isGroupHash(value: unknown): value is GroupHash {
  return typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);
}

export function getGroupIdFromLink(value: string, origin?: string): GroupHash | null {
  try {
    const url = new URL(value);
    if (!origin || url.origin !== new URL(origin).origin || url.username || url.password) return null;
    const id = /^\/group-pass\/(0x[0-9a-f]{64})\/?$/i.exec(url.pathname)?.[1];
    return isGroupHash(id) ? (id.toLowerCase() as GroupHash) : null;
  } catch {
    return null;
  }
}

export function splitGroupTotal(total: string, count: number): bigint[] {
  if (!Number.isInteger(count) || count < 2 || count > GROUP_MAX_SEATS) {
    throw new Error(`Choose 2 to ${GROUP_MAX_SEATS} seats.`);
  }
  const amount = total.trim().replace(',', '.');
  const parts = /^(\d{1,4})(?:\.(\d{1,6}))?$/.exec(amount);
  if (!parts) throw new Error('Enter a total in USDC with up to 6 decimal places.');
  const units = BigInt(parts[1]) * 1_000_000n + BigInt((parts[2] ?? '').padEnd(6, '0'));
  if (units < BigInt(count) || units > 1_000_000_000n)
    throw new Error('Enter a positive share per seat and a total no greater than 1,000 USDC.');
  return Array.from(
    { length: count },
    (_, index) => units / BigInt(count) + (BigInt(index) < units % BigInt(count) ? 1n : 0n),
  );
}

export function displayGroupAmount(raw: bigint | string): string {
  return formatUnits(BigInt(raw), 6);
}

export function validateGroupName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error('Enter an event name of 1 to 60 characters.');
  }
  return name;
}

export interface PassSummary {
  id: GroupHash;
  name: string;
  dueAt: number;
  total: number;
  paid: number;
  checked: number;
  received: string;
  refunded: string;
}

export interface MyPass {
  id: GroupHash;
  name: string;
  number: number;
  invoiceId: string;
  checkedAt: number | null;
  refunded: boolean;
  amount: string;
  dueAt: number;
}
