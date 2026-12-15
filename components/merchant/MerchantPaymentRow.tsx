import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PressScale } from '@/components/ui/PressScale';

import { Colors, FontFamily, FontSize, Radius, Spacing } from '@/constants/theme';
import type { MerchantInvoice, MerchantInvoiceStatus } from '@/services/merchantService';
import { shortenAddress } from '@/utils/format';

type MerchantPaymentRowVariant = 'pending' | 'received' | 'history';

const STATUS_COPY: Record<MerchantInvoiceStatus, string> = {
  open: 'Awaiting',
  paid: 'Confirmed',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

function statusColor(status: MerchantInvoiceStatus) {
  if (status === 'paid') return Colors.success;
  if (status === 'expired') return Colors.warning;
  if (status === 'cancelled') return Colors.error;
  return Colors.primary;
}

function safeDate(timestamp?: number) {
  if (!timestamp || !Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatRelativeTime(timestamp?: number) {
  const date = safeDate(timestamp);
  if (!date) return 'Time unavailable';

  const deltaMs = date.getTime() - Date.now();
  const absoluteMs = Math.abs(deltaMs);
  const suffix = deltaMs >= 0 ? 'from now' : 'ago';
  if (absoluteMs < 60_000) return deltaMs >= 0 ? 'in under a minute' : 'just now';
  if (absoluteMs < 3_600_000) return `${Math.max(1, Math.round(absoluteMs / 60_000))}m ${suffix}`;
  if (absoluteMs < 86_400_000)
    return `${Math.max(1, Math.round(absoluteMs / 3_600_000))}h ${suffix}`;
  return date.toLocaleDateString();
}

export function merchantStatusLabel(status: MerchantInvoiceStatus) {
  return STATUS_COPY[status];
}

export function MerchantPaymentRow({
  invoice,
  onPress,
  variant = 'history',
}: {
  invoice: MerchantInvoice;
  onPress: () => void;
  variant?: MerchantPaymentRowVariant;
}) {
  const accent = statusColor(invoice.status);
  const timestamp =
    variant === 'received'
      ? (invoice.paidAt ?? invoice.blockTimestamp ?? invoice.updatedAt)
      : invoice.createdAt;
  const secondary =
    variant === 'pending'
      ? `Expires ${formatRelativeTime(invoice.expiresAt)}`
      : variant === 'received'
        ? `${invoice.payerAddress ? `From ${shortenAddress(invoice.payerAddress, 5)}` : 'Payer unavailable'} · ${formatRelativeTime(timestamp)}`
        : formatRelativeTime(timestamp);

  return (
    <PressScale
      contentStyle={styles.row}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${invoice.label || 'Payment request'}. ${invoice.amount} ${invoice.tokenSymbol}. ${STATUS_COPY[invoice.status]}`}
    >
      <View style={[styles.icon, { backgroundColor: `${accent}14` }]}>
        <Ionicons
          name={invoice.status === 'paid' ? 'arrow-down-outline' : 'time-outline'}
          size={18}
          color={accent}
        />
      </View>
      <View style={styles.copy}>
        <Text style={styles.title} numberOfLines={1}>
          {invoice.label || 'Payment request'}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {secondary}
        </Text>
      </View>
      <View style={styles.amountCopy}>
        <Text style={styles.amount}>
          {invoice.amount || '0'} {invoice.tokenSymbol}
        </Text>
        <Text style={[styles.badgeText, { color: accent }]}>{STATUS_COPY[invoice.status]}</Text>
      </View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 2,
    paddingVertical: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, minWidth: 0, gap: 5 },
  amountCopy: { alignItems: 'flex-end', maxWidth: '48%', gap: 5 },
  title: {
    color: Colors.text1,
    fontSize: FontSize.sm,
    fontFamily: FontFamily.bodySemiBold,
  },
  amount: {
    color: Colors.text1,
    fontSize: 12,
    fontFamily: FontFamily.mono,
    textAlign: 'right',
  },
  meta: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.body },
  badgeText: { fontSize: 11, fontFamily: FontFamily.body },
});
