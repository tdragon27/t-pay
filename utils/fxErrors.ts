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
  const lower = rawFxError(error).toLowerCase();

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
    lower.includes('network request failed')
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
  options?: { fromSymbol?: string; toSymbol?: string; fallback?: string },
) {
  const raw = rawFxError(error, options?.fallback)
    .replace(/KIT_KEY:[A-Za-z0-9._-]+:[A-Za-z0-9._-]+/g, '[REDACTED]')
    .split('\n')[0]
    ?.trim() || options?.fallback || 'Swap request failed.';
  const kind = classifyFxError(raw);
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
    return 'Circle could not return a quote right now. Check your connection and try again.';
  }
  if (kind === 'insufficient_balance' || kind === 'configuration') return raw;
  return raw.length > 180 ? `${raw.slice(0, 177)}...` : raw;
}
