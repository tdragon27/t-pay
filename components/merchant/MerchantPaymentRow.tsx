import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Colors, FontFamily, FontSize, Radius, Spacing } from '@/constants/theme';
import type { MerchantInvoice, MerchantInvoiceStatus } from '@/services/merchantService';
import { shortenAddress } from '@/utils/format';

type MerchantPaymentRowVariant = 'pending' | 'received' | 'history';

const STATUS_COPY: Record<MerchantInvoiceStatus, string> = {
  open: 'Pending',
  paid: 'Received',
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
  if (absoluteMs < 86_400_000) return `${Math.max(1, Math.round(absoluteMs / 3_600_000))}h ${suffix}`;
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
  const timestamp = variant === 'received'
    ? invoice.paidAt ?? invoice.blockTimestamp ?? invoice.updatedAt
    : invoice.createdAt;
  const secondary = variant === 'pending'
    ? `Created ${formatRelativeTime(timestamp)} · Expires ${formatRelativeTime(invoice.expiresAt)}`
    : variant === 'received'
      ? `${invoice.payerAddress ? `From ${shortenAddress(invoice.payerAddress, 5)}` : 'Payer unavailable'} · ${formatRelativeTime(timestamp)}`
      : formatRelativeTime(timestamp);

  return (
    <TouchableOpacity
      style={styles.row}
      activeOpacity={0.78}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open ${invoice.label || 'payment request'}`}
    >
      <View style={[styles.icon, { backgroundColor: `${accent}14` }]}>
        <Ionicons
          name={invoice.status === 'paid' ? 'arrow-down-outline' : 'time-outline'}
          size={18}
          color={accent}
        />
      </View>
      <View style={styles.copy}>
        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>{invoice.label || 'Payment request'}</Text>
          <View style={[styles.badge, { backgroundColor: `${accent}14` }]}>
            <Text style={[styles.badgeText, { color: accent }]}>{STATUS_COPY[invoice.status]}</Text>
          </View>
        </View>
        <Text style={styles.amount}>{invoice.amount || '0'} {invoice.tokenSymbol}</Text>
        <Text style={styles.meta} numberOfLines={1}>{secondary}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={Colors.text3} />
    </TouchableOpacity>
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
    width: 40,
    height: 40,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, gap: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: {
    flex: 1,
    color: Colors.text1,
    fontSize: FontSize.sm,
    fontFamily: FontFamily.bodySemiBold,
  },
  amount: {
    color: Colors.text1,
    fontSize: FontSize.md,
    fontFamily: FontFamily.mono,
    fontWeight: '700',
  },
  meta: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.body },
  badge: { borderRadius: Radius.full, paddingHorizontal: 8, paddingVertical: 4 },
  badgeText: { fontSize: 10, fontFamily: FontFamily.bodySemiBold },
});
