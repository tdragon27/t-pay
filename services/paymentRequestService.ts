// services/paymentRequestService.ts
// Smart QR v2 parser/builder for T Pay checkout, requests, split bills, markets, and wallet sends.

import { ARC_TESTNET_DEFAULTS } from '../constants/chains';
import { resolveArcTestnetTokenMetadata } from '../constants/tokens';

export type SmartQrType = 'invoice' | 'pay' | 'request' | 'split' | 'market' | 'send' | 'profile' | 'merchant';

export interface SmartQrTokenMetadata {
  token?: string;
  tokenAddress?: string;
  tokenDecimals?: number;
  chainId?: number;
  amountBaseUnits?: string;
  requestId?: string;
  createdAt?: number;
  expiresAt?: number;
  status?: 'draft' | 'pending' | 'confirmed' | 'expired' | 'cancelled';
}

interface ParsedSmartQrTokenMetadata {
  token: string;
  tokenAddress: `0x${string}`;
  tokenDecimals: number;
  chainId: number;
  amountBaseUnits?: string;
  requestId?: string;
  createdAt?: number;
  expiresAt?: number;
  status?: SmartQrTokenMetadata['status'];
}

export type ParsedPaymentRequest =
  | {
      kind: 'invoice';
      invoiceId: string;
      merchant?: `0x${string}`;
      amount?: string;
      token?: string;
      tokenAddress?: `0x${string}`;
      tokenDecimals?: number;
      chainId?: number;
      amountBaseUnits?: string;
      requestId?: string;
      createdAt?: number;
      expiresAt?: number;
      status?: SmartQrTokenMetadata['status'];
      settleMode?: 'contract' | 'transfer';
      label?: string;
      raw: string;
    }
  | {
      kind: 'market';
      marketId: string;
      label?: string;
      raw: string;
    }
  | {
      kind: 'send';
      address: `0x${string}`;
      amount?: string;
      token?: string;
      tokenAddress?: `0x${string}`;
      tokenDecimals?: number;
      chainId?: number;
      amountBaseUnits?: string;
      requestId?: string;
      label?: string;
      raw: string;
    }
  | {
      kind: 'request';
      address: `0x${string}`;
      amount?: string;
      token?: string;
      tokenAddress?: `0x${string}`;
      tokenDecimals?: number;
      chainId?: number;
      amountBaseUnits?: string;
      requestId?: string;
      createdAt?: number;
      status?: SmartQrTokenMetadata['status'];
      label?: string;
      raw: string;
    }
  | {
      kind: 'split';
      address: `0x${string}`;
      amount?: string;
      token?: string;
      tokenAddress?: `0x${string}`;
      tokenDecimals?: number;
      chainId?: number;
      amountBaseUnits?: string;
      requestId?: string;
      label?: string;
      splitId?: string;
      participantId?: string;
      raw: string;
    }
  | {
      kind: 'profile';
      address: `0x${string}`;
      label?: string;
      raw: string;
    }
  | {
      kind: 'merchant';
      merchant: `0x${string}`;
      label?: string;
      raw: string;
    }
  | {
      kind: 'unknown';
      reason: string;
      raw: string;
    };

export type SmartQrPayload =
  | ({
      type: 'invoice';
      invoiceId: string;
      merchant?: string;
      amount?: string;
      label?: string;
      settleMode?: 'contract' | 'transfer';
    } & SmartQrTokenMetadata)
  | ({ type: 'request'; address: string; amount?: string; label?: string } & SmartQrTokenMetadata)
  | ({ type: 'split'; address: string; amount?: string; label?: string; splitId?: string; participantId?: string } & SmartQrTokenMetadata)
  | { type: 'market'; marketId: string; label?: string }
  | ({ type: 'send'; address: string; amount?: string; label?: string } & SmartQrTokenMetadata)
  | { type: 'profile'; address: string; label?: string }
  | { type: 'merchant'; merchant: string; label?: string };

export const MAX_PAYMENT_REQUEST_LENGTH = 4096;

const ADDRESS_RE = /0x[0-9a-fA-F]{40}/;
const SUPPORTED_PAYMENT_REQUEST_SCHEMES = new Set(['tpay:', 'https:', 'http:', 'ethereum:', 'exp:']);

function decode(value?: string | null) {
  if (!value) return undefined;
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

function getLeadingScheme(raw: string) {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(raw);
  return match ? `${match[1].toLowerCase()}:` : undefined;
}

function isSupportedInputScheme(raw: string) {
  if (raw.startsWith('{')) return true;
  const scheme = getLeadingScheme(raw);
  return !scheme || SUPPORTED_PAYMENT_REQUEST_SCHEMES.has(scheme);
}

function getQueryValue(raw: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`[?&]${escaped}=([^&#]+)`, 'i').exec(raw);
  return decode(match?.[1]);
}

function normalizeAmount(rawAmount?: string) {
  if (!rawAmount) return undefined;
  const trimmed = rawAmount.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  return trimmed;
}

function optionalInteger(value?: string | number | null) {
  if (value == null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

export function paymentRequestAmountToBaseUnits(amount: string, decimals: number): string | null {
  const normalized = normalizeAmount(amount);
  if (!normalized || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) return null;

  const [whole = '0', fraction = ''] = normalized.split('.');
  if (fraction.length > decimals) return null;
  try {
    const scale = 10n ** BigInt(decimals);
    return (BigInt(whole) * scale + BigInt(fraction.padEnd(decimals, '0') || '0')).toString();
  } catch {
    return null;
  }
}

export function matchesPaymentRequestTransfer(input: {
  requestChainId: number;
  observedChainId: number;
  requestTokenAddress: string;
  observedTokenAddress: string;
  recipientAddress: string;
  observedRecipientAddress: string;
  amountBaseUnits: string;
  observedValue: bigint;
}) {
  if (input.requestChainId !== input.observedChainId) return false;
  if (input.requestTokenAddress.toLowerCase() !== input.observedTokenAddress.toLowerCase()) return false;
  if (input.recipientAddress.toLowerCase() !== input.observedRecipientAddress.toLowerCase()) return false;
  if (!/^\d+$/.test(input.amountBaseUnits)) return false;
  return input.observedValue >= BigInt(input.amountBaseUnits);
}

function resolvePaymentTokenMetadata(input: SmartQrTokenMetadata & { amount?: string }, defaultSymbol = 'USDC'):
  | { ok: true; metadata: ParsedSmartQrTokenMetadata }
  | { ok: false; reason: string } {
  const token = resolveArcTestnetTokenMetadata({
    symbol: input.token ?? defaultSymbol,
    address: input.tokenAddress,
    decimals: input.tokenDecimals,
    chainId: input.chainId ?? ARC_TESTNET_DEFAULTS.CHAIN_ID,
  });

  if (!token) {
    return { ok: false, reason: 'Payment token metadata does not match a supported Arc Testnet asset.' };
  }

  const amount = normalizeAmount(input.amount);
  const computedBaseUnits = amount ? paymentRequestAmountToBaseUnits(amount, token.decimals) : undefined;
  if (amount && !computedBaseUnits) {
    return { ok: false, reason: `Payment amount exceeds ${token.symbol} decimal precision.` };
  }
  if (input.amountBaseUnits && !/^\d+$/.test(input.amountBaseUnits)) {
    return { ok: false, reason: 'Payment amount base units are invalid.' };
  }
  if (input.amountBaseUnits && computedBaseUnits && input.amountBaseUnits !== computedBaseUnits) {
    return { ok: false, reason: 'Payment amount does not match its token base units.' };
  }

  return {
    ok: true,
    metadata: {
      token: token.symbol,
      tokenAddress: token.contractAddress,
      tokenDecimals: token.decimals,
      chainId: token.chainId,
      amountBaseUnits: input.amountBaseUnits ?? computedBaseUnits ?? undefined,
      requestId: input.requestId,
      createdAt: optionalInteger(input.createdAt),
      expiresAt: optionalInteger(input.expiresAt),
      status: input.status,
    },
  };
}

function tokenMetadataFromQuery(raw: string): SmartQrTokenMetadata {
  return {
    token: firstValue(raw, ['token', 'symbol']),
    tokenAddress: firstValue(raw, ['tokenAddress', 'token_address', 'contractAddress', 'contract']),
    tokenDecimals: optionalInteger(firstValue(raw, ['tokenDecimals', 'token_decimals', 'decimals'])),
    chainId: optionalInteger(firstValue(raw, ['chainId', 'chain_id'])),
    amountBaseUnits: firstValue(raw, ['amountBaseUnits', 'amount_base_units', 'rawAmount']),
    requestId: firstValue(raw, ['requestId', 'request_id']),
    createdAt: optionalInteger(firstValue(raw, ['createdAt', 'created_at'])),
    expiresAt: optionalInteger(firstValue(raw, ['expiresAt', 'expires_at'])),
    status: firstValue(raw, ['status']) as SmartQrTokenMetadata['status'],
  };
}

function firstValue(raw: string, names: string[]) {
  for (const name of names) {
    const value = getQueryValue(raw, name);
    if (value) return value;
  }
  return undefined;
}

function queryAddress(raw: string, names: string[]) {
  const value = firstValue(raw, names);
  const address = value?.match(ADDRESS_RE)?.[0] ?? raw.match(ADDRESS_RE)?.[0];
  return address as `0x${string}` | undefined;
}

function parseEip681Amount(raw: string) {
  const amount = firstValue(raw, ['amount', 'value']);
  if (amount) return normalizeAmount(amount);

  const uint256 = getQueryValue(raw, 'uint256');
  if (!uint256 || !/^\d+$/.test(uint256)) return undefined;

  // Most USDC transfer QR payloads encode uint256 in 6-decimal token units.
  if (uint256.length <= 6) return `0.${uint256.padStart(6, '0')}`.replace(/0+$/, '').replace(/\.$/, '');
  return `${uint256.slice(0, -6)}.${uint256.slice(-6)}`.replace(/0+$/, '').replace(/\.$/, '');
}

function parsePathMarketId(raw: string) {
  const match = /(?:market|markets)\/(\d+)/i.exec(raw);
  return match?.[1];
}

function parseJsonPayload(raw: string): ParsedPaymentRequest | null {
  if (!raw.startsWith('{')) return null;
  try {
    const json = JSON.parse(raw) as Partial<SmartQrPayload> & { tpay?: string; v?: number };
    if (!json || typeof json !== 'object' || !json.type) return null;
    return parseSmartPayload(json as SmartQrPayload, raw);
  } catch {
    return null;
  }
}

function parseSmartPayload(payload: SmartQrPayload, raw: string): ParsedPaymentRequest {
  if (payload.type === 'invoice' && payload.invoiceId) {
    const merchant = payload.merchant?.match(ADDRESS_RE)?.[0] as `0x${string}` | undefined;
    const amount = normalizeAmount(payload.amount);
    const resolved = resolvePaymentTokenMetadata({ ...payload, amount });
    if (!resolved.ok) return { kind: 'unknown', reason: resolved.reason, raw };
    return {
      kind: 'invoice',
      invoiceId: payload.invoiceId,
      merchant,
      amount,
      ...resolved.metadata,
      settleMode: payload.settleMode,
      label: payload.label,
      raw,
    };
  }

  if (payload.type === 'market' && payload.marketId) {
    return { kind: 'market', marketId: String(payload.marketId), label: payload.label, raw };
  }

  if ((payload.type === 'send' || payload.type === 'request' || payload.type === 'split' || payload.type === 'profile') && 'address' in payload) {
    const address = payload.address?.match(ADDRESS_RE)?.[0] as `0x${string}` | undefined;
    if (!address) return { kind: 'unknown', reason: 'Smart QR address is invalid.', raw };
    if (payload.type === 'profile') return { kind: 'profile', address, label: payload.label, raw };
    const amount = normalizeAmount(payload.amount);
    const resolved = resolvePaymentTokenMetadata({ ...payload, amount });
    if (!resolved.ok) return { kind: 'unknown', reason: resolved.reason, raw };
    if (payload.type === 'request') return { kind: 'request', address, amount, ...resolved.metadata, label: payload.label, raw };
    if (payload.type === 'split') return { kind: 'split', address, amount, ...resolved.metadata, label: payload.label, splitId: payload.splitId, participantId: payload.participantId, raw };
    return { kind: 'send', address, amount, ...resolved.metadata, label: payload.label, raw };
  }

  if (payload.type === 'merchant') {
    const merchant = payload.merchant?.match(ADDRESS_RE)?.[0] as `0x${string}` | undefined;
    if (merchant) return { kind: 'merchant', merchant, label: payload.label, raw };
  }

  return { kind: 'unknown', reason: 'Smart QR payload is missing required fields.', raw };
}

export function buildSmartQrLink(payload: SmartQrPayload) {
  const path = payload.type === 'invoice' ? 'pay' : payload.type;
  const params = new URLSearchParams({ v: '2', type: payload.type });

  Object.entries(payload).forEach(([key, value]) => {
    if (key === 'type' || value === undefined || value === null || value === '') return;
    params.set(key, String(value));
  });

  // Triple-slash keeps `pay` as a path (rather than a URL host), which lets
  // Expo Router preserve query parameters when iOS opens the link from Camera.
  return `tpay:///${path}?${params.toString()}`;
}

export function parsePaymentRequest(input: string): ParsedPaymentRequest {
  if (input.length > MAX_PAYMENT_REQUEST_LENGTH) {
    return { kind: 'unknown', reason: 'QR code is too large.', raw: input.slice(0, MAX_PAYMENT_REQUEST_LENGTH) };
  }

  const raw = input.trim();
  if (!raw) {
    return { kind: 'unknown', reason: 'QR code is empty.', raw: input };
  }

  if (!isSupportedInputScheme(raw)) {
    return { kind: 'unknown', reason: 'Unsupported payment link scheme.', raw };
  }

  const jsonRequest = parseJsonPayload(raw);
  if (jsonRequest) return jsonRequest;

  const smartType = (getQueryValue(raw, 'type') ?? getQueryValue(raw, 'kind'))?.toLowerCase() as SmartQrType | undefined;

  const invoiceId = firstValue(raw, ['invoiceId', 'invoice_id', 'id']);
  const looksLikePayRoute =
    smartType === 'invoice' ||
    smartType === 'pay' ||
    /^tpay:\/\/pay/i.test(raw) ||
    /\/pay(\?|$)/i.test(raw) ||
    /--\/pay(\?|$)/i.test(raw);

  if (invoiceId && looksLikePayRoute) {
    const merchant = queryAddress(raw, ['merchant', 'merchantAddress']);
    const amount = normalizeAmount(firstValue(raw, ['amount', 'value']));
    const resolved = resolvePaymentTokenMetadata({ ...tokenMetadataFromQuery(raw), amount });
    if (!resolved.ok) return { kind: 'unknown', reason: resolved.reason, raw };
    return {
      kind: 'invoice',
      invoiceId,
      merchant,
      amount,
      ...resolved.metadata,
      settleMode: firstValue(raw, ['settleMode', 'settle_mode']) === 'contract' ? 'contract' : 'transfer',
      label: firstValue(raw, ['label', 'memo', 'note']),
      raw,
    };
  }

  const marketId = firstValue(raw, ['marketId', 'market_id', smartType === 'market' ? 'id' : 'market']) ?? parsePathMarketId(raw);
  const looksLikeMarketRoute =
    smartType === 'market' ||
    /^tpay:\/\/market/i.test(raw) ||
    /^tpay:\/\/markets/i.test(raw) ||
    /\/market(s)?(\/|\?|$)/i.test(raw) ||
    /--\/market(s)?(\/|\?|$)/i.test(raw);

  if (marketId && looksLikeMarketRoute) {
    return { kind: 'market', marketId, label: firstValue(raw, ['label', 'question']), raw };
  }

  const looksLikeRequest = smartType === 'request' || /^tpay:\/\/request/i.test(raw) || /\/request(\?|$)/i.test(raw);
  if (looksLikeRequest) {
    const address = queryAddress(raw, ['address', 'recipient', 'to', 'payee', 'requester']);
    if (address) {
      const amount = normalizeAmount(firstValue(raw, ['amount', 'value']));
      const resolved = resolvePaymentTokenMetadata({ ...tokenMetadataFromQuery(raw), amount });
      if (!resolved.ok) return { kind: 'unknown', reason: resolved.reason, raw };
      return { kind: 'request', address, amount, ...resolved.metadata, label: firstValue(raw, ['label', 'memo', 'note']), raw };
    }
  }

  const looksLikeSplit = smartType === 'split' || /^tpay:\/\/split/i.test(raw) || /\/split(\?|$)/i.test(raw);
  if (looksLikeSplit) {
    const address = queryAddress(raw, ['address', 'recipient', 'to', 'collector']);
    if (address) {
      const amount = normalizeAmount(firstValue(raw, ['amount', 'share', 'shareAmount', 'value']));
      const resolved = resolvePaymentTokenMetadata({ ...tokenMetadataFromQuery(raw), amount });
      if (!resolved.ok) return { kind: 'unknown', reason: resolved.reason, raw };
      return { kind: 'split', address, amount, ...resolved.metadata, label: firstValue(raw, ['label', 'memo', 'note']), splitId: firstValue(raw, ['splitId', 'split_id', 'id']), participantId: firstValue(raw, ['participantId', 'participant_id', 'partId']), raw };
    }
  }

  const looksLikeProfile = smartType === 'profile' || /^tpay:\/\/profile/i.test(raw) || /\/profile(\?|$)/i.test(raw);
  if (looksLikeProfile) {
    const address = queryAddress(raw, ['address', 'wallet', 'user']);
    if (address) return { kind: 'profile', address, label: firstValue(raw, ['label', 'name']), raw };
  }

  const looksLikeMerchant = smartType === 'merchant' || /^tpay:\/\/merchant/i.test(raw) || /\/merchant(\?|$)/i.test(raw);
  if (looksLikeMerchant) {
    const merchant = queryAddress(raw, ['merchant', 'merchantAddress', 'address']);
    if (merchant) return { kind: 'merchant', merchant, label: firstValue(raw, ['label', 'name']), raw };
  }

  const address = raw.match(ADDRESS_RE)?.[0];
  if (address) {
    const amount = parseEip681Amount(raw);
    const queryMetadata = tokenMetadataFromQuery(raw);
    const hasTokenMetadata = Boolean(queryMetadata.token || queryMetadata.tokenAddress || queryMetadata.tokenDecimals != null || queryMetadata.chainId != null);
    const resolved = hasTokenMetadata || raw.toLowerCase().startsWith('ethereum:')
      ? resolvePaymentTokenMetadata({ ...queryMetadata, amount })
      : null;
    if (resolved && !resolved.ok) return { kind: 'unknown', reason: resolved.reason, raw };
    return {
      kind: 'send',
      address: address as `0x${string}`,
      amount,
      ...(resolved?.ok ? resolved.metadata : {}),
      label: firstValue(raw, ['label', 'memo', 'note']),
      raw,
    };
  }

  return { kind: 'unknown', reason: 'QR code is not a supported T Pay payment request or wallet address.', raw };
}

export function buildSendParamsFromRequest(
  request: Extract<ParsedPaymentRequest, { kind: 'send' | 'request' | 'split' | 'profile' }>,
) {
  return {
    address: request.address,
    ...(request.kind !== 'profile' && request.amount ? { amount: request.amount } : {}),
    ...(request.kind !== 'profile' && request.token ? { token: request.token } : {}),
    ...(request.kind !== 'profile' && request.tokenAddress ? { tokenAddress: request.tokenAddress } : {}),
    ...(request.kind !== 'profile' && request.tokenDecimals != null ? { tokenDecimals: String(request.tokenDecimals) } : {}),
    ...(request.kind !== 'profile' && request.chainId != null ? { chainId: String(request.chainId) } : {}),
    ...(request.kind !== 'profile' && request.amountBaseUnits ? { amountBaseUnits: request.amountBaseUnits } : {}),
    ...(request.kind !== 'profile' && request.requestId ? { requestId: request.requestId } : {}),
    ...(request.kind === 'split' && request.splitId ? { splitId: request.splitId } : {}),
    ...(request.kind === 'split' && request.participantId ? { participantId: request.participantId } : {}),
  };
}
