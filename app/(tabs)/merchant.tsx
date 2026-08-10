import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { MerchantPaymentRow } from '@/components/merchant/MerchantPaymentRow';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { MotionView } from '@/components/ui/MotionView';
import { Skeleton } from '@/components/ui/Skeleton';
import { Colors, FontFamily, FontSize, Radius, Spacing, Typography } from '@/constants/theme';
import {
  loadMerchantInvoicesWithStatus,
  subscribeToMerchantInvoices,
  type MerchantInvoice,
  type MerchantSyncMode,
} from '@/services/merchantService';
import { useWalletStore } from '@/store/walletStore';

type ToolRoute = '/(tabs)/recurring' | '/batch-payout' | '/merchant-analytics';

const TOOLS: Array<{
  title: string;
  detail: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: ToolRoute;
}> = [
  {
    title: 'Recurring payments',
    detail: 'Manage scheduled payment plans',
    icon: 'repeat-outline',
    route: '/(tabs)/recurring',
  },
  {
    title: 'Batch payout',
    detail: 'Send funds to multiple wallets',
    icon: 'paper-plane-outline',
    route: '/batch-payout',
  },
  {
    title: 'Reports',
    detail: 'Review settlement performance',
    icon: 'bar-chart-outline',
    route: '/merchant-analytics',
  },
];

function formatUsdc(value: number) {
  return `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`;
}

function summarizeReceived(invoices: MerchantInvoice[]) {
  if (invoices.length === 0) return 'None';
  const totals = new Map<string, number>();
  for (const invoice of invoices) {
    totals.set(invoice.tokenSymbol, (totals.get(invoice.tokenSymbol) ?? 0) + (Number(invoice.amount) || 0));
  }
  if (totals.size !== 1) return `${invoices.length} payments`;
  const [symbol, total] = Array.from(totals.entries())[0];
  if (symbol === 'USDC') return formatUsdc(total);
  return `${total.toLocaleString('en-US', { maximumFractionDigits: symbol === 'cirBTC' ? 8 : 4 })} ${symbol}`;
}

function readableSyncError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (/network|fetch|timeout|cloud sync|backend/i.test(message)) return 'Merchant sync is temporarily unavailable. Local records remain available.';
  return 'Merchant records could not be refreshed. Please try again.';
}

function SectionHeader({ title, action, onPress }: { title: string; action?: string; onPress?: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {action && onPress ? (
        <TouchableOpacity onPress={onPress} hitSlop={10} accessibilityRole="button">
          <Text style={styles.sectionAction}>{action}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

export default function MerchantLiteScreen() {
  const router = useRouter();
  const address = useWalletStore((state) => state.address);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const [invoices, setInvoices] = useState<MerchantInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncMode, setSyncMode] = useState<MerchantSyncMode>('local');
  const [toolsOpen, setToolsOpen] = useState(false);
  const horizontalPadding = width >= 768 ? 32 : 16;

  const load = useCallback(async (refresh = false) => {
    if (!address) {
      setInvoices([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    if (refresh) setRefreshing(true);
    else setLoading(true);
    try {
      const result = await loadMerchantInvoicesWithStatus({ merchantAddress: address, preferBackend: true });
      setInvoices(result.invoices);
      setSyncMode(result.syncMode);
      setSyncError(result.warning ?? null);
    } catch (error) {
      setSyncError(readableSyncError(error));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [address]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!address) return;
    return subscribeToMerchantInvoices(
      address,
      (next, nextSyncMode) => {
        setInvoices(next);
        setSyncMode(nextSyncMode ?? 'local');
        if (nextSyncMode !== 'degraded') setSyncError(null);
        setLoading(false);
      },
      undefined,
      (error) => setSyncError(readableSyncError(error)),
    );
  }, [address]);

  const merchantInvoices = useMemo(() => {
    if (!address) return [];
    return invoices.filter((invoice) => invoice.merchantAddress.toLowerCase() === address.toLowerCase());
  }, [address, invoices]);

  const pending = useMemo(
    () => merchantInvoices
      .filter((invoice) => invoice.status === 'open')
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, 4),
    [merchantInvoices],
  );
  const received = useMemo(
    () => merchantInvoices
      .filter((invoice) => invoice.status === 'paid')
      .sort((left, right) => (right.paidAt ?? right.updatedAt) - (left.paidAt ?? left.updatedAt))
      .slice(0, 4),
    [merchantInvoices],
  );
  const receivedToday = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return merchantInvoices
      .filter((invoice) => invoice.status === 'paid' && (invoice.paidAt ?? invoice.blockTimestamp ?? invoice.updatedAt) >= today.getTime());
  }, [merchantInvoices]);
  const pendingCount = merchantInvoices.filter((invoice) => invoice.status === 'open').length;
  const receivedCount = merchantInvoices.filter((invoice) => invoice.status === 'paid').length;
  const syncLabel = refreshing
    ? 'Syncing'
    : syncMode === 'synced'
      ? 'Synced'
      : syncMode === 'degraded'
        ? 'Offline cache'
        : 'On device';

  const goToCreate = () => router.push('/merchant-request' as any);
  const goToHistory = (filter: 'all' | 'open' | 'paid' = 'all') => router.push({
    pathname: '/(tabs)/invoices' as any,
    params: { filter },
  });
  const openInvoice = (invoice: MerchantInvoice) => router.push({
    pathname: '/merchant-request' as any,
    params: { invoiceId: invoice.id },
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: horizontalPadding,
          paddingTop: Spacing.md,
          paddingBottom: tabBarHeight + insets.bottom + 16,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={Colors.primary} />}
      >
        <View style={styles.dashboard}>
          <MotionView variant="fade" style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.title}>Accept payments</Text>
              <Text style={styles.subtitle}>Create a request, share it, and track payment status.</Text>
            </View>
          </MotionView>

          <View style={styles.statusLine}>
            <Text style={styles.networkText}>Arc Testnet · Testnet assets only</Text>
            <View style={[styles.syncPill, syncMode === 'degraded' && styles.syncPillError, syncMode === 'local' && styles.syncPillLocal]}>
              <View style={[styles.syncDot, syncMode === 'degraded' && styles.syncDotError, syncMode === 'local' && styles.syncDotLocal]} />
              <Text style={[styles.syncText, syncMode === 'degraded' && styles.syncTextError, syncMode === 'local' && styles.syncTextLocal]}>
                {syncLabel}
              </Text>
            </View>
          </View>

          <MotionView delay={40}>
            <Button
              label="New payment request"
              icon={<Ionicons name="qr-code-outline" size={20} color={Colors.bg} />}
              onPress={goToCreate}
            />
          </MotionView>

          {syncError ? (
            <TouchableOpacity style={styles.errorBanner} onPress={() => void load(true)} activeOpacity={0.78}>
              <Ionicons name="cloud-offline-outline" size={18} color={Colors.warning} />
              <Text style={styles.errorText}>{syncError}</Text>
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          ) : null}

          {loading ? (
            <View style={styles.loadingStack}>
              <Skeleton style={styles.summarySkeleton} />
              <Skeleton style={styles.rowSkeleton} />
              <Skeleton style={styles.rowSkeleton} />
            </View>
          ) : merchantInvoices.length === 0 ? (
            <Card style={styles.emptyCard}>
              <View style={styles.emptyIcon}>
                <Ionicons name="storefront-outline" size={24} color={Colors.primary} />
              </View>
              <Text style={styles.emptyTitle}>No payment requests yet</Text>
              <Text style={styles.emptyText}>Create a request for a supported Arc Testnet asset, then share its QR or link.</Text>
              <Button label="New payment request" onPress={goToCreate} style={styles.emptyButton} />
            </Card>
          ) : (
            <>
              <View style={styles.summaryBlock}>
                <Text style={styles.eyebrow}>Today</Text>
                <View style={styles.summaryGrid}>
                  <TouchableOpacity style={styles.metricCard} onPress={() => goToHistory('paid')} activeOpacity={0.76}>
                    <Text style={styles.metricLabel}>Received today</Text>
                    <Text style={styles.metricValue}>{summarizeReceived(receivedToday)}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.metricCard} onPress={() => goToHistory('open')} activeOpacity={0.76}>
                    <Text style={styles.metricLabel}>Pending</Text>
                    <Text style={styles.metricValue}>{pendingCount}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.metricCard} onPress={() => goToHistory('paid')} activeOpacity={0.76}>
                    <Text style={styles.metricLabel}>Received</Text>
                    <Text style={styles.metricValue}>{receivedCount}</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.section}>
                <SectionHeader title="Pending payments" action="View all" onPress={() => goToHistory('open')} />
                <Card style={styles.listCard}>
                  {pending.length > 0 ? pending.map((invoice) => (
                    <MerchantPaymentRow key={invoice.id} invoice={invoice} variant="pending" onPress={() => openInvoice(invoice)} />
                  )) : (
                    <View style={styles.compactEmpty}>
                      <Ionicons name="checkmark-circle-outline" size={20} color={Colors.success} />
                      <Text style={styles.compactEmptyText}>No requests are waiting for payment.</Text>
                    </View>
                  )}
                </Card>
              </View>

              <View style={styles.section}>
                <SectionHeader title="Recently received" action="Payment history" onPress={() => goToHistory('paid')} />
                <Card style={styles.listCard}>
                  {received.length > 0 ? received.map((invoice) => (
                    <MerchantPaymentRow key={invoice.id} invoice={invoice} variant="received" onPress={() => openInvoice(invoice)} />
                  )) : (
                    <View style={styles.compactEmpty}>
                      <Ionicons name="wallet-outline" size={20} color={Colors.text3} />
                      <Text style={styles.compactEmptyText}>Confirmed payments will appear here.</Text>
                    </View>
                  )}
                </Card>
              </View>
            </>
          )}

          <View style={styles.section}>
            <TouchableOpacity
              style={styles.toolsToggle}
              onPress={() => setToolsOpen((current) => !current)}
              activeOpacity={0.76}
              accessibilityRole="button"
              accessibilityState={{ expanded: toolsOpen }}
            >
              <View style={styles.toolsToggleCopy}>
                <Text style={styles.sectionTitle}>More tools</Text>
                <Text style={styles.toolsHint}>Recurring, outgoing payouts, and reports</Text>
              </View>
              <Ionicons name={toolsOpen ? 'chevron-up' : 'chevron-down'} size={20} color={Colors.text2} />
            </TouchableOpacity>
            {toolsOpen ? (
              <Card style={styles.toolsCard}>
                {TOOLS.map((tool) => (
                  <TouchableOpacity
                    key={tool.title}
                    style={styles.toolRow}
                    onPress={() => router.push(tool.route as any)}
                    activeOpacity={0.76}
                  >
                    <View style={styles.toolIcon}>
                      <Ionicons name={tool.icon} size={18} color={Colors.primary} />
                    </View>
                    <View style={styles.toolCopy}>
                      <Text style={styles.toolTitle}>{tool.title}</Text>
                      <Text style={styles.toolDetail}>{tool.detail}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={Colors.text3} />
                  </TouchableOpacity>
                ))}
              </Card>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  dashboard: { width: '100%', maxWidth: 1024, alignSelf: 'center', gap: Spacing.lg },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: Spacing.md },
  headerCopy: { flex: 1, gap: 4 },
  title: { color: Colors.text1, ...Typography.screenTitle },
  subtitle: { color: Colors.text2, ...Typography.body },
  statusLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm, marginTop: -12 },
  networkText: { flex: 1, color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.bodyMedium },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: Radius.full,
    backgroundColor: Colors.successBg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0,232,143,0.24)',
  },
  syncPillError: { backgroundColor: Colors.warningBg, borderColor: 'rgba(255,181,71,0.28)' },
  syncPillLocal: { backgroundColor: Colors.elevated, borderColor: Colors.border },
  syncDot: { width: 7, height: 7, borderRadius: Radius.full, backgroundColor: Colors.success },
  syncDotError: { backgroundColor: Colors.warning },
  syncDotLocal: { backgroundColor: Colors.text3 },
  syncText: { color: Colors.success, fontSize: FontSize.xs, fontFamily: FontFamily.bodySemiBold },
  syncTextError: { color: Colors.warning },
  syncTextLocal: { color: Colors.text2 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: Colors.warningBg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,181,71,0.28)',
  },
  errorText: { flex: 1, color: Colors.text2, fontSize: FontSize.sm, lineHeight: 19 },
  retryText: { color: Colors.warning, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  loadingStack: { gap: Spacing.sm },
  summarySkeleton: { height: 88, borderRadius: Radius.lg },
  rowSkeleton: { height: 76, borderRadius: Radius.lg },
  emptyCard: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl },
  emptyIcon: { width: 52, height: 52, borderRadius: Radius.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryGlow },
  emptyTitle: { color: Colors.text1, fontSize: FontSize.lg, fontFamily: FontFamily.displayBold },
  emptyText: { color: Colors.text2, fontSize: FontSize.sm, lineHeight: 20, textAlign: 'center', maxWidth: 360 },
  emptyButton: { marginTop: Spacing.sm, maxWidth: 340 },
  summaryBlock: { gap: Spacing.sm },
  eyebrow: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.bodySemiBold, textTransform: 'uppercase', letterSpacing: 0.8 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  metricCard: {
    flexGrow: 1,
    flexBasis: 180,
    minHeight: 82,
    justifyContent: 'space-between',
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  metricLabel: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.bodyMedium },
  metricValue: { color: Colors.text1, fontSize: FontSize.lg, fontFamily: FontFamily.mono, fontWeight: '700' },
  section: { gap: Spacing.sm },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.md },
  sectionTitle: { color: Colors.text1, fontSize: FontSize.md, fontFamily: FontFamily.displayBold },
  sectionAction: { color: Colors.primary, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  listCard: { paddingVertical: 0 },
  compactEmpty: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.md },
  compactEmptyText: { flex: 1, color: Colors.text2, fontSize: FontSize.sm },
  toolsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
    minHeight: 64,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  toolsToggleCopy: { flex: 1, gap: 3 },
  toolsHint: { color: Colors.text3, fontSize: FontSize.xs },
  toolsCard: { paddingVertical: 0 },
  toolRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: 68, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  toolIcon: { width: 38, height: 38, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryGlow },
  toolCopy: { flex: 1, gap: 3 },
  toolTitle: { color: Colors.text1, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  toolDetail: { color: Colors.text3, fontSize: FontSize.xs },
});
