export type FxErrorKind =
  | 'route_unavailable'
  | 'timeout'
  | 'network'
  | 'insufficient_balance'
  | 'configuration'
  | 'unknown';

function rawFxError(error: unknown, fallback = 'Swap request failed.') {
  return (
    (error as { shortMessage?: string })?.shortMessage
    || (error as { message?: string })?.message
    || String(error || fallback)
  );
}

export function classifyFxError(error: unknown): FxErrorKind {
  const details: string[] = [];
  let item = error;
  for (let i = 0; item && i < 5; i++) {
    const part = item as { message?: string; details?: string; cause?: unknown };
    details.push(rawFxError(item), part.message ?? '', part.details ?? '');
    item = part.cause;
  }
  const lower = details.join(' ').toLowerCase();

  if (
    lower.includes('no route available')
    || lower.includes('no swap route')
    || lower.includes('route or resource not found')
    || lower.includes('route is available')
  ) {
    return 'route_unavailable';
  }
  if (lower.includes('timed out') || lower.includes('timeout')) return 'timeout';
  if (
    lower.includes('http request failed')
    || lower.includes('enotfound')
    || lower.includes('network request failed')
    || lower.includes('failed to fetch')
    || lower.includes('fetch failed')
    || lower.includes('unable to reach')
  ) {
    return 'network';
  }
  if (lower.includes('insufficient')) return 'insufficient_balance';
  if (
    lower.includes('kit key')
    || lower.includes('not configured')
    || lower.includes('not supported')
  ) {
    return 'configuration';
  }
  return 'unknown';
}

export function friendlyFxError(
  error: unknown,
  options?: { fromSymbol?: string; toSymbol?: string; fallback?: string; execution?: boolean },
) {
  const raw = rawFxError(error, options?.fallback)
    .replace(/KIT_KEY:[A-Za-z0-9._-]+:[A-Za-z0-9._-]+/g, '[REDACTED]')
    .split('\n')[0]
    ?.trim() || options?.fallback || 'Swap request failed.';
  const kind = classifyFxError(error);
  if (options?.execution && (kind === 'timeout' || kind === 'network' || kind === 'unknown')) {
    return 'Swap not confirmed. Check Activity and ArcScan before sending again.';
  }
  const pair = options?.fromSymbol && options?.toSymbol
    ? `${options.fromSymbol} to ${options.toSymbol}`
    : 'this pair';

  if (kind === 'route_unavailable') {
    return `No swap route is available for ${pair} right now. Try reversing the pair or choose another asset.`;
  }
  if (kind === 'timeout') {
    return 'The quote took too long. Check your connection and try again.';
  }
  if (kind === 'network') {
    return 'Could not reach Arc or Circle for a quote. No transaction was sent. Refresh and try again.';
  }
  if (kind === 'insufficient_balance') return 'Insufficient funds for this amount or network fee.';
  if (kind === 'configuration') return 'Swap is not configured for this asset on Arc Testnet.';
  return options?.fallback ?? raw;
}
