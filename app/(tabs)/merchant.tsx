import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { MintTide } from '@/components/brand/MintGlass';
import { TpayMark } from '@/components/brand/TpayMark';
import { MerchantPaymentRow } from '@/components/merchant/MerchantPaymentRow';
import { Button } from '@/components/ui/Button';
import { PressScale } from '@/components/ui/PressScale';
import { Skeleton } from '@/components/ui/Skeleton';
import { Colors, FontFamily, Radius, Typography } from '@/constants/theme';
import {
  loadMerchantInvoicesWithStatus,
  subscribeToMerchantInvoices,
  type MerchantInvoice,
  type MerchantSyncMode,
} from '@/services/merchantService';
import { summarizeMerchantReceived } from '@/utils/merchantSummary';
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

function readableSyncError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (/network|fetch|timeout|cloud sync|backend/i.test(message))
    return 'Merchant sync is temporarily unavailable. Local records remain available.';
  return 'Merchant records could not be refreshed. Please try again.';
}

function SectionHeader({
  title,
  action,
  onPress,
}: {
  title: string;
  action?: string;
  onPress?: () => void;
}) {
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
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const [invoices, setInvoices] = useState<MerchantInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncMode, setSyncMode] = useState<MerchantSyncMode>('local');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [filter, setFilter] = useState<'open' | 'paid'>('open');

  const load = useCallback(
    async (refresh = false) => {
      if (!address) {
        setInvoices([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (refresh) setRefreshing(true);
      else setLoading(true);
      try {
        const result = await loadMerchantInvoicesWithStatus({
          merchantAddress: address,
          preferBackend: true,
        });
        setInvoices(result.invoices);
        setSyncMode(result.syncMode);
        setSyncError(result.warning ?? null);
      } catch (error) {
        setSyncError(readableSyncError(error));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [address],
  );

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
    return invoices.filter(
      (invoice) => invoice.merchantAddress.toLowerCase() === address.toLowerCase(),
    );
  }, [address, invoices]);

  const pending = useMemo(
    () =>
      merchantInvoices
        .filter((invoice) => invoice.status === 'open')
        .sort((left, right) => right.createdAt - left.createdAt)
        .slice(0, 4),
    [merchantInvoices],
  );
  const received = useMemo(
    () =>
      merchantInvoices
        .filter((invoice) => invoice.status === 'paid')
        .sort((left, right) => (right.paidAt ?? right.updatedAt) - (left.paidAt ?? left.updatedAt))
        .slice(0, 4),
    [merchantInvoices],
  );
  const receivedToday = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return merchantInvoices.filter(
      (invoice) =>
        invoice.status === 'paid' &&
        (invoice.paidAt ?? invoice.blockTimestamp ?? invoice.updatedAt) >= today.getTime(),
    );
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
  const goToHistory = (filter: 'all' | 'open' | 'paid' = 'all') =>
    router.push({
      pathname: '/(tabs)/invoices' as any,
      params: { filter },
    });
  const openInvoice = (invoice: MerchantInvoice) =>
    router.push({
      pathname: '/merchant-request' as any,
      params: { invoiceId: invoice.id },
    });

  const visibleInvoices = filter === 'open' ? pending : received;
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 20,
          paddingBottom: tabBarHeight + insets.bottom + 16,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={Colors.primary}
          />
        }
      >
        <View style={styles.dashboard}>
          <View style={styles.header}>
            <TpayMark size={43} />
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>T PAY BUSINESS</Text>
              <Text style={styles.title}>Merchant</Text>
            </View>
            <PressScale
              contentStyle={styles.settings}
              onPress={() => router.push('/settings')}
              accessibilityRole="button"
              accessibilityLabel="Open settings"
            >
              <Ionicons name="settings-outline" size={20} color={Colors.text2} />
            </PressScale>
          </View>
          <View style={styles.statusLine}>
            <Text style={styles.caption}>Arc Testnet</Text>
            <Text style={[styles.caption, syncMode === 'degraded' && styles.warning]}>
              {syncLabel}
            </Text>
          </View>

          <View style={styles.summary}>
            <View style={styles.summaryArt} pointerEvents="none"><MintTide /></View>
            <PressScale
              style={styles.metric}
              contentStyle={styles.metricContent}
              onPress={() => goToHistory('paid')}
              accessibilityRole="button"
              accessibilityLabel="Received today, open payment history"
            >
              <Text style={styles.caption}>Received today</Text>
              <Text style={styles.metricValue}>
                {loading ? '...' : summarizeMerchantReceived(receivedToday)}
              </Text>
              <Text style={styles.caption}>
                {loading ? 'Syncing records' : receivedToday.length + ' confirmed payments'}
              </Text>
            </PressScale>
            <View style={styles.metricDivider} />
            <PressScale
              style={styles.metric}
              contentStyle={styles.metricContent}
              onPress={() => goToHistory('open')}
              accessibilityRole="button"
              accessibilityLabel="Open awaiting requests"
            >
              <Text style={styles.caption}>Awaiting payment</Text>
              <Text style={styles.metricValue}>{loading ? '...' : pendingCount}</Text>
              <Text style={styles.caption}>Open requests</Text>
            </PressScale>
          </View>
          <Button
            label="New payment request"
            icon={<Ionicons name="add" size={20} color={Colors.bg} />}
            onPress={goToCreate}
          />
          <Button label="Group Pass" variant="secondary" onPress={() => router.push('/group-pass' as never)} />
          {syncError ? (
            <PressScale
              contentStyle={styles.errorBanner}
              onPress={() => void load(true)}
              accessibilityRole="button"
              accessibilityLabel="Retry merchant sync"
            >
              <Ionicons name="cloud-offline-outline" size={18} color={Colors.warning} />
              <Text style={styles.errorText}>{syncError}</Text>
              <Text style={styles.warning}>Retry</Text>
            </PressScale>
          ) : null}

          <View style={styles.section}>
            <SectionHeader
              title="Payment requests"
              action="View all"
              onPress={() => goToHistory(filter)}
            />
            <View style={styles.filters}>
              {(['open', 'paid'] as const).map((value) => (
                <PressScale
                  key={value}
                  style={styles.filter}
                  contentStyle={[styles.filterContent, filter === value && styles.filterActive]}
                  onPress={() => setFilter(value)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: filter === value }}
                >
                  <Text style={[styles.filterText, filter === value && styles.filterTextActive]}>
                    {value === 'open' ? 'Awaiting' : 'Received'} (
                    {value === 'open' ? pendingCount : receivedCount})
                  </Text>
                </PressScale>
              ))}
            </View>
            {loading && merchantInvoices.length === 0 ? (
              <View style={styles.stack}>
                <Skeleton style={styles.rowSkeleton} />
                <Skeleton style={styles.rowSkeleton} />
              </View>
            ) : visibleInvoices.length ? (
              visibleInvoices.map((invoice) => (
                <MerchantPaymentRow
                  key={invoice.id}
                  invoice={invoice}
                  variant={filter === 'open' ? 'pending' : 'received'}
                  onPress={() => openInvoice(invoice)}
                />
              ))
            ) : (
              <View style={styles.empty}>
                <Ionicons
                  name={filter === 'open' ? 'receipt-outline' : 'wallet-outline'}
                  size={26}
                  color={Colors.text3}
                />
                <Text style={styles.emptyTitle}>
                  {filter === 'open' ? 'No requests waiting' : 'No confirmed payments yet'}
                </Text>
                <Text style={styles.emptyText}>
                  {filter === 'open'
                    ? 'Create a request and share its QR or link with your customer.'
                    : 'Payments appear here once their settlement is confirmed.'}
                </Text>
              </View>
            )}
          </View>
          {filter === 'open' && received.length > 0 ? (
            <View style={styles.section}>
              <SectionHeader
                title="Recently received"
                action="History"
                onPress={() => goToHistory('paid')}
              />
              {received.slice(0, 2).map((invoice) => (
                <MerchantPaymentRow
                  key={invoice.id}
                  invoice={invoice}
                  variant="received"
                  onPress={() => openInvoice(invoice)}
                />
              ))}
            </View>
          ) : null}

          <View style={styles.section}>
            <PressScale
              contentStyle={styles.toolsToggle}
              onPress={() => setToolsOpen(!toolsOpen)}
              accessibilityRole="button"
              accessibilityState={{ expanded: toolsOpen }}
            >
              <View style={styles.headerCopy}>
                <Text style={styles.sectionTitle}>More tools</Text>
                <Text style={styles.caption}>Recurring, payouts and reports</Text>
              </View>
              <Ionicons
                name={toolsOpen ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={Colors.text2}
              />
            </PressScale>
            {toolsOpen
              ? TOOLS.map((tool) => (
                  <PressScale
                    key={tool.title}
                    contentStyle={styles.toolRow}
                    onPress={() => router.push(tool.route as any)}
                    accessibilityRole="button"
                    accessibilityLabel={tool.title}
                  >
                    <Ionicons name={tool.icon} size={20} color={Colors.text2} />
                    <View style={styles.headerCopy}>
                      <Text style={styles.toolTitle}>{tool.title}</Text>
                      <Text style={styles.caption}>{tool.detail}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={17} color={Colors.text3} />
                  </PressScale>
                ))
              : null}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  dashboard: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 18 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headerCopy: { flex: 1, gap: 4 },
  eyebrow: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 10,
    letterSpacing: 1.6,
    color: Colors.text2,
  },
  title: { color: Colors.text1, ...Typography.screenTitle },
  settings: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.md,
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  statusLine: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -12 },
  caption: { color: Colors.text2, fontFamily: FontFamily.body, fontSize: 11, lineHeight: 17 },
  summaryArt: { ...StyleSheet.absoluteFillObject, opacity: 0.26 },
  summary: {
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: Radius.lg,
    paddingVertical: 20,
    borderWidth: 1,
    borderColor: '#3A7E70',
  },
  metric: { flex: 1 },
  metricContent: { paddingHorizontal: 16, gap: 8 },
  metricValue: {
    color: Colors.text1,
    fontFamily: FontFamily.displaySemiBold,
    fontSize: 22,
    lineHeight: 28,
  },
  metricDivider: { width: StyleSheet.hairlineWidth, backgroundColor: Colors.border },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: Radius.md,
    backgroundColor: Colors.warningBg,
  },
  errorText: {
    flex: 1,
    color: Colors.text2,
    fontFamily: FontFamily.body,
    fontSize: 12,
    lineHeight: 18,
  },
  warning: { color: Colors.warning, fontFamily: FontFamily.body, fontSize: 12 },
  section: { gap: 12 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionTitle: { color: Colors.text1, fontSize: 18, fontFamily: FontFamily.displaySemiBold },
  sectionAction: { color: Colors.primary, fontSize: 12, fontFamily: FontFamily.bodyMedium },
  filters: {
    flexDirection: 'row',
    gap: 4,
    borderRadius: Radius.md,
    backgroundColor: Colors.surface,
    padding: 4,
  },
  filter: { flex: 1 },
  filterContent: { minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  filterActive: { backgroundColor: Colors.elevated },
  filterText: { fontFamily: FontFamily.bodyMedium, fontSize: 12, color: Colors.text2 },
  filterTextActive: { color: Colors.text1 },
  stack: { gap: 12 },
  rowSkeleton: { height: 66, borderRadius: Radius.md },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 28, paddingHorizontal: 16 },
  emptyTitle: { color: Colors.text1, fontSize: 14, fontFamily: FontFamily.bodyMedium },
  emptyText: {
    color: Colors.text2,
    fontSize: 12,
    lineHeight: 19,
    textAlign: 'center',
    fontFamily: FontFamily.body,
    maxWidth: 280,
  },
  toolsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  toolRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12 },
  toolTitle: { color: Colors.text1, fontFamily: FontFamily.bodyMedium, fontSize: 13 },
});
