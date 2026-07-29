import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { MerchantPaymentRow } from '@/components/merchant/MerchantPaymentRow';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { UtilityBackButton } from '@/components/ui/UtilityBackButton';
import { Colors, FontFamily, FontSize, Radius, Spacing, Typography } from '@/constants/theme';
import {
  buildMerchantCsv,
  loadMerchantInvoicesWithStatus,
  subscribeToMerchantInvoices,
  type MerchantInvoice,
  type MerchantInvoiceStatus,
} from '@/services/merchantService';
import { useWalletStore } from '@/store/walletStore';

type InvoiceFilter = 'all' | MerchantInvoiceStatus;

const FILTERS: Array<{ value: InvoiceFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Pending' },
  { value: 'paid', label: 'Received' },
  { value: 'expired', label: 'Expired' },
  { value: 'cancelled', label: 'Cancelled' },
];

function isInvoiceFilter(value?: string): value is InvoiceFilter {
  return Boolean(value && FILTERS.some((filter) => filter.value === value));
}

function readableLoadError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (/network|fetch|timeout/i.test(message)) return 'Payment history is temporarily unavailable. Check your connection and retry.';
  return 'Payment history could not be refreshed.';
}

function FilterPill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.pill, active && styles.pillActive]} onPress={onPress} activeOpacity={0.76}>
      <Text style={[styles.pillText, active && styles.pillTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function PaymentHistoryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ filter?: string }>();
  const address = useWalletStore((state) => state.address);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [invoices, setInvoices] = useState<MerchantInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<InvoiceFilter>(isInvoiceFilter(params.filter) ? params.filter : 'all');
  const horizontalPadding = width >= 768 ? 32 : 16;

  useEffect(() => {
    if (isInvoiceFilter(params.filter)) setFilter(params.filter);
  }, [params.filter]);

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
      setError(result.warning ?? null);
    } catch (loadError) {
      setError(readableLoadError(loadError));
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
      (next, syncMode) => {
        setInvoices(next);
        if (syncMode !== 'degraded') setError(null);
        setLoading(false);
      },
      undefined,
      (subscriptionError) => setError(readableLoadError(subscriptionError)),
    );
  }, [address]);

  const sortedInvoices = useMemo(
    () => [...invoices].sort((left, right) => (right.paidAt ?? right.createdAt) - (left.paidAt ?? left.createdAt)),
    [invoices],
  );
  const filteredInvoices = useMemo(
    () => sortedInvoices.filter((invoice) => filter === 'all' || invoice.status === filter),
    [filter, sortedInvoices],
  );
  const pendingCount = invoices.filter((invoice) => invoice.status === 'open').length;
  const receivedCount = invoices.filter((invoice) => invoice.status === 'paid').length;

  async function handleExport() {
    if (invoices.length === 0) return;
    await Share.share({ title: 'tpay-payment-history.csv', message: buildMerchantCsv(invoices) });
  }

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
          paddingBottom: insets.bottom + 112,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={Colors.primary} />}
      >
        <View style={styles.page}>
          <View style={styles.header}>
            <UtilityBackButton />
            <View style={styles.headerCopy}>
              <Text style={styles.title}>Payment history</Text>
              <Text style={styles.subtitle}>Track pending requests and confirmed receipts.</Text>
            </View>
            <TouchableOpacity
              style={[styles.iconButton, invoices.length === 0 && styles.iconButtonDisabled]}
              onPress={() => void handleExport()}
              disabled={invoices.length === 0}
              accessibilityLabel="Export payment history as CSV"
            >
              <Ionicons name="download-outline" size={19} color={invoices.length === 0 ? Colors.text3 : Colors.text2} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.addButton} onPress={() => router.push('/merchant-request' as any)} accessibilityLabel="Create payment request">
              <Ionicons name="add" size={22} color={Colors.bg} />
            </TouchableOpacity>
          </View>

          {error ? (
            <TouchableOpacity style={styles.errorBanner} onPress={() => void load(true)} activeOpacity={0.78}>
              <Ionicons name="cloud-offline-outline" size={18} color={Colors.warning} />
              <Text style={styles.errorText}>{error}</Text>
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          ) : null}

          {!loading && invoices.length > 0 ? (
            <View style={styles.summaryRow}>
              <View style={styles.summaryCard}>
                <Text style={styles.summaryLabel}>Pending</Text>
                <Text style={styles.summaryValue}>{pendingCount}</Text>
              </View>
              <View style={styles.summaryCard}>
                <Text style={styles.summaryLabel}>Received</Text>
                <Text style={[styles.summaryValue, styles.summaryValueSuccess]}>{receivedCount}</Text>
              </View>
              <View style={styles.summaryCard}>
                <Text style={styles.summaryLabel}>Total</Text>
                <Text style={styles.summaryValue}>{invoices.length}</Text>
              </View>
            </View>
          ) : null}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {FILTERS.map((option) => (
              <FilterPill
                key={option.value}
                label={option.label}
                active={filter === option.value}
                onPress={() => setFilter(option.value)}
              />
            ))}
          </ScrollView>

          {loading ? (
            <View style={styles.loadingStack}>
              {[0, 1, 2].map((item) => <Skeleton key={item} style={styles.rowSkeleton} />)}
            </View>
          ) : invoices.length === 0 ? (
            <Card style={styles.emptyCard}>
              <View style={styles.emptyIcon}>
                <Ionicons name="receipt-outline" size={24} color={Colors.primary} />
              </View>
              <Text style={styles.emptyTitle}>No payments yet</Text>
              <Text style={styles.emptyText}>Create your first request to receive USDC on Arc Testnet.</Text>
              <Button label="Create payment request" onPress={() => router.push('/merchant-request' as any)} style={styles.emptyButton} />
            </Card>
          ) : filteredInvoices.length === 0 ? (
            <Card style={styles.filteredEmptyCard}>
              <Text style={styles.filteredEmptyTitle}>No {FILTERS.find((item) => item.value === filter)?.label.toLowerCase()} payments</Text>
              <Text style={styles.emptyText}>Choose another filter to view your merchant records.</Text>
            </Card>
          ) : (
            <Card style={styles.listCard}>
              {filteredInvoices.map((invoice) => (
                <MerchantPaymentRow
                  key={invoice.id}
                  invoice={invoice}
                  variant={invoice.status === 'paid' ? 'received' : invoice.status === 'open' ? 'pending' : 'history'}
                  onPress={() => openInvoice(invoice)}
                />
              ))}
            </Card>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  page: { width: '100%', maxWidth: 1024, alignSelf: 'center', gap: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  headerCopy: { flex: 1, gap: 3 },
  title: { color: Colors.text1, ...Typography.screenTitle },
  subtitle: { color: Colors.text2, fontSize: FontSize.sm, lineHeight: 19 },
  iconButton: { width: 42, height: 42, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  iconButtonDisabled: { opacity: 0.55 },
  addButton: { width: 42, height: 42, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: Colors.warningBg, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,181,71,0.28)' },
  errorText: { flex: 1, color: Colors.text2, fontSize: FontSize.sm, lineHeight: 19 },
  retryText: { color: Colors.warning, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  summaryCard: { flex: 1, minWidth: 120, minHeight: 76, justifyContent: 'space-between', padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: Colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  summaryLabel: { color: Colors.text3, fontSize: FontSize.xs },
  summaryValue: { color: Colors.text1, fontSize: FontSize.xl, fontFamily: FontFamily.mono, fontWeight: '700' },
  summaryValueSuccess: { color: Colors.success },
  filterRow: { gap: Spacing.sm, paddingRight: Spacing.sm },
  pill: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: Radius.full, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, backgroundColor: Colors.surface },
  pillActive: { backgroundColor: Colors.primaryGlow, borderColor: Colors.primaryDim },
  pillText: { color: Colors.text2, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  pillTextActive: { color: Colors.primary },
  loadingStack: { gap: Spacing.sm },
  rowSkeleton: { height: 88, borderRadius: Radius.lg },
  listCard: { paddingVertical: 0 },
  emptyCard: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl },
  emptyIcon: { width: 52, height: 52, borderRadius: Radius.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryGlow },
  emptyTitle: { color: Colors.text1, fontSize: FontSize.lg, fontFamily: FontFamily.displayBold },
  emptyText: { color: Colors.text2, fontSize: FontSize.sm, lineHeight: 20, textAlign: 'center', maxWidth: 360 },
  emptyButton: { marginTop: Spacing.sm, maxWidth: 340 },
  filteredEmptyCard: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.lg },
  filteredEmptyTitle: { color: Colors.text1, fontSize: FontSize.md, fontFamily: FontFamily.bodySemiBold },
});
