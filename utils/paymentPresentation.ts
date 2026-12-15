import type { PaymentIntentStatus } from './tpayLogic';

export function requestPresentation(status: PaymentIntentStatus, txHash?: string) {
  if (status === 'confirmed')
    return {
      mark: 'confirmed' as const,
      title: 'Payment received',
      detail: 'Confirmed on Arc Testnet',
      showQr: false,
    };
  if (status === 'failed' || status === 'expired' || status === 'cancelled')
    return {
      mark: 'failed' as const,
      title:
        status === 'failed'
          ? 'Payment failed'
          : status === 'expired'
            ? 'Request expired'
            : 'Request cancelled',
      detail: 'This request is no longer payable.',
      showQr: false,
    };
  if (txHash || status === 'submitting' || status === 'submitted' || status === 'unknown')
    return {
      mark: 'waiting' as const,
      title: 'Confirming payment',
      detail: 'Waiting for a confirmed receipt',
      showQr: false,
    };
  return {
    mark: 'waiting' as const,
    title: 'Waiting for payment',
    detail: 'Share this QR or payment link',
    showQr: true,
  };
}
