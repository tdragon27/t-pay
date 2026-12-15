import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import QRCode from 'react-native-qrcode-svg';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { safeBack } from '@/utils/navigation';
import { Button } from '@/components/ui/Button';
import { PaymentStatusMark } from '@/components/payment/PaymentStatusMark';
import { safeOpenTx } from '@/utils/safeOpenUrl';
import { Colors, FontFamily, FontSize, Radius, Spacing, Typography } from '@/constants/theme';
import {
  getMerchantInvoiceById,
  subscribeToMerchantInvoice,
  type MerchantInvoice,
} from '@/services/merchantService';
import { formatCurrency, shortenAddress } from '@/utils/format';
import { copyToClipboard } from '@/utils/copyToClipboard';

function statusColor(status: MerchantInvoice['status']) {
  if (status === 'paid') return Colors.success;
  if (status === 'expired') return Colors.warning;
  if (status === 'cancelled') return Colors.error;
  return Colors.primary;
}

function formatCountdown(ms: number) {
  if (ms <= 0) return 'Expired';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  if (days > 0) return `${days}d ${hours}h`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export default function MerchantPosScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ invoiceId?: string }>();
  const [invoice, setInvoice] = useState<MerchantInvoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const paidFeedbackInvoiceId = useRef<string | null>(null);
  const qrSize = Math.max(180, Math.min(width - 96, 280));
  const qrShellSize = qrSize + 40;
  const stackActions = width < 390;

  const remainingMs = invoice ? Math.max(0, invoice.expiresAt - now) : 0;
  const accent = invoice ? statusColor(invoice.status) : Colors.primary;
  const isPaid = invoice?.status === 'paid';
  const isOpen = invoice?.status === 'open' && remainingMs > 0;

  const posSubtitle = useMemo(() => {
    if (!invoice) return 'Waiting for payment request details';
    if (invoice.status === 'paid')
      return 'Payment confirmed on Arc. You can hand over the goods/service.';
    if (invoice.status === 'expired')
      return 'This request has expired. Create a new QR for the customer.';
    if (invoice.status === 'cancelled') return 'This request was cancelled.';
    return 'Keep this screen open while the customer scans and pays.';
  }, [invoice]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;

    async function hydrate() {
      if (!params.invoiceId) {
        setError('Open Fullscreen QR from a payment request.');
        setLoading(false);
        return;
      }

      try {
        const found = await getMerchantInvoiceById(params.invoiceId);
        if (!active) return;
        if (!found) setError('Payment request not found. Create a new request and try again.');
        else setInvoice(found);
      } catch {
        if (active)
          setError('Unable to load this payment request. Check your connection and retry.');
      } finally {
        if (active) setLoading(false);
      }
    }

    hydrate();
    return () => {
      active = false;
    };
  }, [params.invoiceId]);

  useEffect(() => {
    if (!params.invoiceId) return;
    return subscribeToMerchantInvoice(
      params.invoiceId,
      (nextInvoice) => {
        if (!nextInvoice) return;
        setInvoice(nextInvoice);
        setSyncWarning(null);
        if (nextInvoice.status === 'paid' && paidFeedbackInvoiceId.current !== nextInvoice.id) {
          paidFeedbackInvoiceId.current = nextInvoice.id;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      },
      2_000,
      () =>
        setSyncWarning('Live status is temporarily unavailable. Pull back and reopen to retry.'),
    );
  }, [params.invoiceId]);

  async function copyLink() {
    if (!invoice) return;
    await copyToClipboard(invoice.deepLink, { successMessage: 'Payment link copied' });
  }

  async function shareLink() {
    if (!invoice) return;
    await Share.share({
      title: 'T Pay POS Invoice',
      message: `${invoice.label}\n${invoice.deepLink}`,
    });
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.center}>
          <ActivityIndicator color={Colors.primary} />
          <Text style={styles.loadingText}>Loading POS invoice...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !invoice) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconBtn}>
            <Ionicons name="arrow-back" size={22} color={Colors.text1} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Fullscreen QR</Text>
          <View style={{ width: 42 }} />
        </View>
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={34} color={Colors.error} />
          <Text style={styles.errorText}>{error ?? 'Invoice unavailable.'}</Text>
          <Button
            label="Back to Merchant"
            onPress={() => router.replace('/(tabs)/merchant' as any)}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconBtn}>
          <Ionicons name="arrow-back" size={22} color={Colors.text1} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Fullscreen QR</Text>
        <TouchableOpacity
          onPress={copyLink}
          style={styles.iconBtn}
          disabled={!isOpen}
          accessibilityLabel="Copy payment link"
          accessibilityState={{ disabled: !isOpen }}
        >
          <Ionicons name="copy-outline" size={19} color={Colors.text2} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.body}>
          {syncWarning ? (
            <View style={styles.syncWarning}>
              <Ionicons name="cloud-offline-outline" size={17} color={Colors.warning} />
              <Text style={styles.syncWarningText}>{syncWarning}</Text>
            </View>
          ) : null}
          <LinearGradient
            colors={['#075246', '#001713']}
            style={[styles.statusCard, { borderColor: `${accent}55` }]}
          >
            <View
              style={[
                styles.statusIcon,
                { backgroundColor: `${accent}1F`, borderColor: `${accent}55` },
              ]}
            >
              <Ionicons
                name={isPaid ? 'checkmark-circle-outline' : 'qr-code-outline'}
                size={32}
                color={accent}
              />
            </View>
            <Text style={styles.statusTitle}>
              {isPaid
                ? `Received ${invoice.amount} ${invoice.tokenSymbol}`
                : invoice.status === 'open'
                  ? 'Waiting for payment'
                  : invoice.status}
            </Text>
            <Text style={styles.statusSubtitle}>{posSubtitle}</Text>
          </LinearGradient>

          <View style={styles.amountBlock}>
            <Text style={styles.amount}>
              {invoice.amount} {invoice.tokenSymbol}
            </Text>
            <Text style={styles.displayAmount}>
              {formatCurrency(Number(invoice.displayAmount || 0), invoice.displayCurrency)}
            </Text>
            <Text style={styles.label}>{invoice.label}</Text>
          </View>

          <View
            style={[
              styles.qrShell,
              { width: qrShellSize, height: qrShellSize },
              isPaid && styles.qrShellPaid,
            ]}
          >
            {isPaid ? (
              <View style={styles.paidOverlay}>
                <PaymentStatusMark status="confirmed" size={72} />
                <Text style={styles.paidOverlayText}>Payment received</Text>
              </View>
            ) : isOpen ? (
              <QRCode
                value={invoice.qrValue}
                size={qrSize}
                color={Colors.text1}
                backgroundColor={Colors.surface}
              />
            ) : (
              <View style={styles.paidOverlay}>
                <PaymentStatusMark status="failed" size={64} />
                <Text style={styles.label}>Request {invoice.status}</Text>
              </View>
            )}
          </View>

          <View style={styles.metaGrid}>
            <View style={styles.metaBox}>
              <Text style={styles.metaLabel}>{isOpen ? 'Expires in' : 'Status'}</Text>
              <Text style={[styles.metaValue, { color: isOpen ? Colors.warning : accent }]}>
                {isOpen ? formatCountdown(remainingMs) : isPaid ? 'Confirmed' : invoice.status}
              </Text>
            </View>
            <View style={styles.metaBox}>
              <Text style={styles.metaLabel}>Network</Text>
              <Text style={styles.metaValue}>Arc Testnet</Text>
            </View>
            <View style={styles.metaBoxWide}>
              <Text style={styles.metaLabel}>Merchant</Text>
              <Text style={styles.metaValue}>{shortenAddress(invoice.merchantAddress, 7)}</Text>
            </View>
          </View>

          {isOpen ? (
            <View style={[styles.actions, stackActions && styles.actionsStacked]}>
              <Button
                label="Share"
                variant="secondary"
                onPress={shareLink}
                style={!stackActions ? styles.flexAction : undefined}
              />
              <Button
                label="Preview payment"
                onPress={() =>
                  router.push({ pathname: '/pay' as any, params: { invoiceId: invoice.id } })
                }
                style={!stackActions ? styles.flexAction : undefined}
              />
            </View>
          ) : invoice.txHash ? (
            <Button
              label="View transaction"
              variant="secondary"
              onPress={() => void safeOpenTx(invoice.txHash!)}
            />
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.sm,
  },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  headerTitle: { color: Colors.text1, ...Typography.sectionTitle },
  scrollContent: { flexGrow: 1, padding: Spacing.md, paddingBottom: Spacing.xl },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', gap: Spacing.md },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: Spacing.lg },
  loadingText: { color: Colors.text2, fontSize: FontSize.sm },
  errorText: { color: Colors.error, fontSize: FontSize.md, textAlign: 'center', lineHeight: 22 },
  statusCard: {
    borderRadius: 28,
    padding: Spacing.lg,
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
  },
  statusIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  statusTitle: {
    color: Colors.text1,
    fontSize: 24,
    lineHeight: 30,
    fontFamily: FontFamily.displaySemiBold,
    textTransform: 'capitalize',
    textAlign: 'center',
  },
  statusSubtitle: { color: Colors.text2, ...Typography.body, textAlign: 'center' },
  amountBlock: { alignItems: 'center', gap: 5 },
  amount: {
    color: Colors.text1,
    fontSize: 42,
    lineHeight: 48,
    fontFamily: FontFamily.mono,
    fontWeight: '700',
    letterSpacing: -1.4,
    textAlign: 'center',
  },
  displayAmount: {
    color: Colors.primary,
    fontSize: FontSize.lg,
    fontFamily: FontFamily.bodySemiBold,
  },
  label: { color: Colors.text2, fontSize: FontSize.sm, textAlign: 'center' },
  qrShell: {
    alignSelf: 'center',
    borderRadius: 34,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  qrShellPaid: { backgroundColor: Colors.successBg, borderColor: 'rgba(0,232,143,0.32)' },
  paidOverlay: { alignItems: 'center', gap: 10 },
  paidOverlayText: { color: Colors.success, fontSize: 26, fontFamily: FontFamily.displaySemiBold },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metaBox: {
    flex: 1,
    minWidth: '47%',
    padding: 14,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  metaBoxWide: {
    width: '100%',
    padding: 14,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  metaLabel: {
    color: Colors.text3,
    fontSize: FontSize.xs,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 5,
  },
  metaValue: { color: Colors.text1, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  actions: { flexDirection: 'row', gap: 10 },
  actionsStacked: { flexDirection: 'column' },
  flexAction: { flex: 1 },
  syncWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: Radius.md,
    backgroundColor: Colors.warningBg,
  },
  syncWarningText: { flex: 1, color: Colors.text2, fontSize: FontSize.xs, lineHeight: 18 },
});
