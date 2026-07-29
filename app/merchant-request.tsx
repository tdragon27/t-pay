import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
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
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { FX_TOKENS, type FxTokenSymbol } from '@/constants/chains';
import { Colors, FontFamily, FontSize, Radius, Spacing, Typography } from '@/constants/theme';
import { getArcSupportedFxTokenSymbols } from '@/services/fxService';
import {
  cancelMerchantInvoice,
  createMerchantInvoice,
  getMerchantInvoiceById,
  loadMerchantInvoices,
  subscribeToMerchantInvoice,
  subscribeToMerchantInvoices,
  type MerchantInvoice,
} from '@/services/merchantService';
import { assessPaymentRisk } from '@/services/riskService';
import { useWalletStore } from '@/store/walletStore';
import { copyToClipboard } from '@/utils/copyToClipboard';
import {
  decimalInputToBigInt,
  formatCurrency,
  normalizeDecimalInput,
  sanitizeDecimalInput,
  shortenAddress,
} from '@/utils/format';
import { safeBack } from '@/utils/navigation';

function statusColor(status: MerchantInvoice['status']) {
  if (status === 'paid') return Colors.success;
  if (status === 'cancelled') return Colors.error;
  if (status === 'expired') return Colors.warning;
  return Colors.primary;
}

function statusCopy(invoice: MerchantInvoice) {
  if (invoice.status === 'paid') return `Received ${invoice.amount} ${invoice.tokenSymbol}`;
  if (invoice.status === 'expired') return 'Request expired';
  if (invoice.status === 'cancelled') return 'Request cancelled';
  return 'Waiting for payment';
}

function readableMerchantError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : '';
  if (/network|fetch|timeout/i.test(message)) return 'Merchant sync is temporarily unavailable. Check your connection and try again.';
  if (/user rejected|rejected the request|denied/i.test(message)) return 'Request creation was cancelled in the wallet.';
  if (/insufficient funds|exceeds the balance/i.test(message)) return 'Not enough Arc Testnet USDC to pay the network fee.';
  if (/wallet not found/i.test(message)) return 'Create or import a wallet before creating a payment request.';
  if (/not configured/i.test(message)) return message;
  return fallback;
}

function TokenSelector({ value, onChange }: { value: FxTokenSymbol; onChange: (next: FxTokenSymbol) => void }) {
  return (
    <View style={styles.tokenRow}>
      {getArcSupportedFxTokenSymbols().map((symbol) => (
        <TouchableOpacity
          key={symbol}
          style={[
            styles.tokenPill,
            value === symbol && { borderColor: FX_TOKENS[symbol].accent, backgroundColor: `${FX_TOKENS[symbol].accent}18` },
          ]}
          onPress={() => onChange(symbol)}
          activeOpacity={0.76}
        >
          <View style={[styles.tokenSwatch, { backgroundColor: FX_TOKENS[symbol].accent }]} />
          <Text style={[styles.tokenPillText, value === symbol && styles.tokenPillTextActive]}>{symbol}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const EXPIRY_OPTIONS = [
  { label: '30 min', minutes: 30 },
  { label: '2 hours', minutes: 120 },
  { label: '24 hours', minutes: 1_440 },
] as const;

export default function MerchantRequestScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ invoiceId?: string }>();
  const { width } = useWindowDimensions();
  const address = useWalletStore((state) => state.address);
  const [amount, setAmount] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState<FxTokenSymbol>('USDC');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [displayCurrency, setDisplayCurrency] = useState<'USD' | 'VND'>('VND');
  const [displayAmount, setDisplayAmount] = useState('0');
  const [expiresInMinutes, setExpiresInMinutes] = useState(30);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(Boolean(params.invoiceId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [_invoices, setInvoices] = useState<MerchantInvoice[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<MerchantInvoice | null>(null);
  const notifiedPaidIds = useRef(new Set<string>());
  const qrSize = Math.min(width - 96, 240);

  const normalizedAmount = normalizeDecimalInput(amount);
  const amountUnits = decimalInputToBigInt(amount, FX_TOKENS[tokenSymbol].decimals);
  const riskPreview = useMemo(() => assessPaymentRisk({
    operation: 'invoice_create',
    amount: normalizedAmount,
    tokenSymbol,
    merchantAddress: address,
    label,
  }), [address, label, normalizedAmount, tokenSymbol]);

  useEffect(() => {
    const supported = getArcSupportedFxTokenSymbols();
    if (!supported.includes(tokenSymbol)) setTokenSymbol(supported[0] ?? 'USDC');
  }, [tokenSymbol]);

  useEffect(() => {
    const estimatedAmount = Number(normalizedAmount || 0);
    if (!Number.isFinite(estimatedAmount) || estimatedAmount <= 0) {
      setDisplayAmount('0');
      return;
    }
    setDisplayAmount(displayCurrency === 'VND' ? String(Math.round(estimatedAmount * 25_500)) : estimatedAmount.toFixed(2));
  }, [displayCurrency, normalizedAmount]);

  async function hydrate(showLoading = Boolean(params.invoiceId)) {
    if (showLoading) setLoading(true);
    try {
      const next = await loadMerchantInvoices({ merchantAddress: address ?? undefined, preferBackend: true });
      setInvoices(next);
      if (params.invoiceId) {
        const target = next.find((invoice) => invoice.id === params.invoiceId)
          ?? await getMerchantInvoiceById(params.invoiceId);
        setSelectedInvoice(target);
        if (!target) setLoadError('This payment request is unavailable.');
      } else {
        setSelectedInvoice((current) => current ? next.find((invoice) => invoice.id === current.id) ?? current : null);
      }
      setLoadError(null);
    } catch (error) {
      setLoadError(readableMerchantError(error, 'Unable to load merchant requests.'));
    } finally {
      if (showLoading) setLoading(false);
    }
  }

  useEffect(() => {
    void hydrate(Boolean(params.invoiceId));
  }, [address, params.invoiceId]);

  useEffect(() => {
    if (!address) return;
    if (selectedInvoice?.id) {
      return subscribeToMerchantInvoice(
        selectedInvoice.id,
        (next) => {
          if (!next) return;
          setLoadError(null);
          setInvoices((current) => [
            next,
            ...current.filter((invoice) => invoice.id !== next.id),
          ]);
          setSelectedInvoice((current) => (
            !current || current.id !== next.id ? current : next
          ));
          if (next.status === 'paid' && !notifiedPaidIds.current.has(next.id)) {
            notifiedPaidIds.current.add(next.id);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            Toast.show({
              type: 'success',
              text1: `Received ${next.amount} ${next.tokenSymbol}`,
              text2: 'Confirmed on Arc Testnet',
            });
          }
        },
        2_000,
        (error) => setLoadError(readableMerchantError(error, 'Unable to verify this payment on Arc.')),
      );
    }

    return subscribeToMerchantInvoices(
      address,
      (nextInvoices) => {
        setInvoices(nextInvoices);
        setLoadError(null);
      },
      undefined,
      (error) => setLoadError(readableMerchantError(error, 'Unable to refresh merchant requests.')),
    );
  }, [address, selectedInvoice?.id]);

  async function handleRefresh() {
    setRefreshing(true);
    await hydrate(false);
    setRefreshing(false);
  }

  async function handleCreateInvoice() {
    if (!address) {
      Alert.alert('Wallet required', 'Create or import a wallet before accepting payments.');
      return;
    }
    if (!amountUnits) {
      Alert.alert('Enter an amount', `Enter a valid ${tokenSymbol} amount greater than zero.`);
      return;
    }
    if (!label.trim()) {
      Alert.alert('Add a payment note', 'Describe what this payment request is for.');
      return;
    }

    setCreating(true);
    try {
      const invoice = await createMerchantInvoice({
        merchantAddress: address,
        tokenSymbol,
        amount: normalizedAmount,
        label: label.trim(),
        note: note.trim() || undefined,
        displayCurrency,
        displayAmount,
        expiresInMinutes,
        createOnchain: true,
      });
      setInvoices((current) => [invoice, ...current.filter((item) => item.id !== invoice.id)]);
      setSelectedInvoice(invoice);
      setLoadError(null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Toast.show({ type: 'success', text1: 'Payment request ready', text2: `${invoice.amount} ${invoice.tokenSymbol}` });
    } catch (error) {
      Alert.alert('Unable to create request', readableMerchantError(error, 'Please try again.'));
    } finally {
      setCreating(false);
    }
  }

  async function handleCancel() {
    if (!selectedInvoice || selectedInvoice.status !== 'open') return;
    try {
      const cancelled = await cancelMerchantInvoice(selectedInvoice.id);
      setSelectedInvoice(cancelled);
      setInvoices((current) => current.map((invoice) => invoice.id === cancelled.id ? cancelled : invoice));
      Toast.show({ type: 'success', text1: 'Payment request cancelled' });
    } catch (error) {
      Alert.alert('Unable to cancel request', readableMerchantError(error, 'Please try again.'));
    }
  }

  async function handleCopyLink() {
    if (!selectedInvoice) return;
    await copyToClipboard(selectedInvoice.deepLink, { successMessage: 'Payment link copied' });
  }

  async function handleShareLink() {
    if (!selectedInvoice) return;
    await Share.share({ title: 'T Pay Payment Request', message: `${selectedInvoice.label}\n${selectedInvoice.deepLink}` });
  }

  function startAnother() {
    setSelectedInvoice(null);
    setAmount('');
    setLabel('');
    setNote('');
    setTokenSymbol('USDC');
    setExpiresInMinutes(30);
    setAdvancedOpen(false);
    router.setParams({ invoiceId: undefined });
  }

  const showResult = Boolean(selectedInvoice);
  const statusAccent = selectedInvoice ? statusColor(selectedInvoice.status) : Colors.primary;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={Colors.primary} />}
        >
          <View style={styles.page}>
            <View style={styles.header}>
              <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconBtn} accessibilityLabel="Back">
                <Ionicons name="arrow-back" size={22} color={Colors.text1} />
              </TouchableOpacity>
              <View style={styles.headerCopy}>
                <Text style={styles.headerTitle}>{showResult ? 'Payment request' : 'Create payment request'}</Text>
                <Text style={styles.headerSubtitle}>Arc Testnet · Testnet assets only</Text>
              </View>
              {showResult ? (
                <TouchableOpacity onPress={startAnother} style={styles.iconBtn} accessibilityLabel="Create another request">
                  <Ionicons name="add" size={22} color={Colors.primary} />
                </TouchableOpacity>
              ) : <View style={styles.iconSpacer} />}
            </View>

            {loadError ? (
              <TouchableOpacity style={styles.errorBanner} onPress={() => void hydrate()} activeOpacity={0.78}>
                <Ionicons name="cloud-offline-outline" size={18} color={Colors.warning} />
                <Text style={styles.errorText}>{loadError}</Text>
                <Text style={styles.retryText}>Retry</Text>
              </TouchableOpacity>
            ) : null}

            {loading && params.invoiceId ? <Skeleton style={styles.resultSkeleton} /> : null}

            {!showResult && (!loading || !params.invoiceId) ? (
              <Card style={styles.formCard}>
                <View style={styles.introRow}>
                  <View style={styles.introIcon}>
                    <Ionicons name="qr-code-outline" size={22} color={Colors.primary} />
                  </View>
                  <View style={styles.introCopy}>
                    <Text style={styles.sectionTitle}>Request a payment</Text>
                    <Text style={styles.sectionText}>Enter an amount and note. T Pay will create a shareable QR and link.</Text>
                  </View>
                </View>

                <Input
                  label={`Amount (${tokenSymbol})`}
                  value={amount}
                  onChangeText={(value) => setAmount(sanitizeDecimalInput(value, FX_TOKENS[tokenSymbol].decimals))}
                  placeholder={tokenSymbol === 'cirBTC' ? '0.0001' : '0.00'}
                  keyboardType="decimal-pad"
                />
                <Input label="Payment note" value={label} onChangeText={setLabel} placeholder="Order, table, or customer name" />

                <TouchableOpacity
                  style={styles.advancedToggle}
                  onPress={() => setAdvancedOpen((current) => !current)}
                  activeOpacity={0.76}
                  accessibilityState={{ expanded: advancedOpen }}
                >
                  <Text style={styles.advancedTitle}>Advanced options</Text>
                  <Ionicons name={advancedOpen ? 'chevron-up' : 'chevron-down'} size={18} color={Colors.text2} />
                </TouchableOpacity>

                {advancedOpen ? (
                  <View style={styles.advancedBody}>
                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>Settlement asset</Text>
                      <TokenSelector value={tokenSymbol} onChange={setTokenSymbol} />
                    </View>
                    <Input label="Order details (optional)" value={note} onChangeText={setNote} placeholder="Visible with the payment request" />
                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>Fiat display</Text>
                      <View style={styles.currencyRow}>
                        {(['VND', 'USD'] as const).map((currency) => (
                          <TouchableOpacity
                            key={currency}
                            style={[styles.currencyButton, displayCurrency === currency && styles.currencyButtonActive]}
                            onPress={() => setDisplayCurrency(currency)}
                          >
                            <Text style={[styles.currencyText, displayCurrency === currency && styles.currencyTextActive]}>{currency}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>Request expires</Text>
                      <View style={styles.expiryRow}>
                        {EXPIRY_OPTIONS.map((option) => (
                          <TouchableOpacity
                            key={option.minutes}
                            style={[styles.expiryButton, expiresInMinutes === option.minutes && styles.expiryButtonActive]}
                            onPress={() => setExpiresInMinutes(option.minutes)}
                          >
                            <Text style={[styles.expiryText, expiresInMinutes === option.minutes && styles.expiryTextActive]}>{option.label}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  </View>
                ) : null}

                {normalizedAmount && (riskPreview.warnings.length > 0 || !riskPreview.allowed) ? (
                  <View style={[styles.riskBanner, !riskPreview.allowed && styles.riskBannerBlocked]}>
                    <Ionicons name={!riskPreview.allowed ? 'ban-outline' : 'shield-checkmark-outline'} size={18} color={!riskPreview.allowed ? Colors.error : Colors.warning} />
                    <Text style={[styles.riskText, !riskPreview.allowed && styles.riskTextBlocked]}>
                      {(!riskPreview.allowed ? riskPreview.reasons : riskPreview.warnings).join(' ')}
                    </Text>
                  </View>
                ) : null}

                <Button
                  label="Create payment request"
                  loading={creating}
                  disabled={!amountUnits || !label.trim() || !riskPreview.allowed}
                  onPress={() => void handleCreateInvoice()}
                />
                <Text style={styles.formFootnote}>Payments settle to {address ? shortenAddress(address, 6) : 'your connected wallet'}.</Text>
              </Card>
            ) : null}

            {selectedInvoice ? (
              <Card style={styles.resultCard}>
                <View style={styles.resultHeader}>
                  <View style={[styles.statusIcon, { backgroundColor: `${statusAccent}14` }]}>
                    <Ionicons name={selectedInvoice.status === 'paid' ? 'checkmark' : 'qr-code-outline'} size={22} color={statusAccent} />
                  </View>
                  <View style={styles.resultHeaderCopy}>
                    <Text style={[styles.resultStatus, { color: statusAccent }]}>{statusCopy(selectedInvoice)}</Text>
                    <Text style={styles.resultLabel} numberOfLines={2}>{selectedInvoice.label || 'Payment request'}</Text>
                  </View>
                </View>

                <View style={styles.amountBlock}>
                  <Text style={styles.amount}>{selectedInvoice.amount} {selectedInvoice.tokenSymbol}</Text>
                  <Text style={styles.fiatAmount}>{formatCurrency(Number(selectedInvoice.displayAmount || 0), selectedInvoice.displayCurrency)}</Text>
                </View>

                <View style={styles.qrShell}>
                  {selectedInvoice.status === 'paid' ? (
                    <View style={styles.paidState}>
                      <Ionicons name="checkmark-circle" size={72} color={Colors.success} />
                      <Text style={styles.paidTitle}>Payment confirmed</Text>
                      <Text style={styles.paidText}>Settlement was recorded for this request.</Text>
                    </View>
                  ) : (
                    <QRCode value={selectedInvoice.qrValue} size={qrSize} color={Colors.text1} backgroundColor={Colors.surface} />
                  )}
                </View>

                <View style={styles.metaRow}>
                  <Ionicons name="wallet-outline" size={16} color={Colors.text3} />
                  <Text style={styles.metaText}>Receive to {shortenAddress(selectedInvoice.merchantAddress, 6)}</Text>
                </View>
                <View style={styles.metaRow}>
                  <Ionicons name="time-outline" size={16} color={Colors.text3} />
                  <Text style={styles.metaText}>Expires {new Date(selectedInvoice.expiresAt).toLocaleString()}</Text>
                </View>

                <View style={styles.actionRow}>
                  <Button label="Copy link" variant="secondary" onPress={() => void handleCopyLink()} style={styles.flexButton} />
                  <Button label="Share" variant="secondary" onPress={() => void handleShareLink()} style={styles.flexButton} />
                </View>
                <Button
                  label="Fullscreen QR"
                  icon={<Ionicons name="expand-outline" size={19} color={Colors.bg} />}
                  onPress={() => router.push({ pathname: '/merchant-pos' as any, params: { invoiceId: selectedInvoice.id } })}
                />
                {selectedInvoice.status === 'open' ? (
                  <View style={styles.actionRow}>
                    <Button
                      label="Payer view"
                      variant="ghost"
                      onPress={() => router.push({ pathname: '/pay' as any, params: { invoiceId: selectedInvoice.id } })}
                      style={styles.flexButton}
                    />
                    <Button label="Cancel request" variant="ghost" onPress={() => void handleCancel()} style={styles.flexButton} />
                  </View>
                ) : null}
                <Button label="Create another request" variant="secondary" onPress={startAnother} />
              </Card>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  flex: { flex: 1 },
  content: { padding: Spacing.md, paddingBottom: Spacing.xxl },
  page: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  headerCopy: { flex: 1, alignItems: 'center', gap: 2 },
  headerTitle: { color: Colors.text1, ...Typography.sectionTitle },
  headerSubtitle: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.body },
  iconBtn: { width: 42, height: 42, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  iconSpacer: { width: 42, height: 42 },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: Colors.warningBg, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,181,71,0.28)' },
  errorText: { flex: 1, color: Colors.text2, fontSize: FontSize.sm, lineHeight: 19 },
  retryText: { color: Colors.warning, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  resultSkeleton: { height: 560, borderRadius: Radius.xl },
  formCard: { gap: Spacing.md },
  introRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  introIcon: { width: 46, height: 46, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryGlow },
  introCopy: { flex: 1, gap: 3 },
  sectionTitle: { color: Colors.text1, fontSize: FontSize.md, fontFamily: FontFamily.displayBold },
  sectionText: { color: Colors.text2, fontSize: FontSize.sm, lineHeight: 19 },
  advancedToggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.sm, borderRadius: Radius.md, backgroundColor: Colors.elevated },
  advancedTitle: { color: Colors.text2, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  advancedBody: { gap: Spacing.md, paddingTop: 2 },
  fieldGroup: { gap: Spacing.sm },
  fieldLabel: { color: Colors.text2, fontSize: FontSize.xs, fontFamily: FontFamily.bodySemiBold },
  tokenRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  tokenPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: Radius.full, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, backgroundColor: Colors.elevated },
  tokenSwatch: { width: 8, height: 8, borderRadius: Radius.full },
  tokenPillText: { color: Colors.text2, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  tokenPillTextActive: { color: Colors.text1 },
  currencyRow: { flexDirection: 'row', gap: Spacing.sm },
  currencyButton: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.md, backgroundColor: Colors.elevated, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  currencyButtonActive: { backgroundColor: Colors.primaryGlow, borderColor: Colors.primaryDim },
  currencyText: { color: Colors.text2, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  currencyTextActive: { color: Colors.primary },
  expiryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  expiryButton: { minHeight: 42, minWidth: 92, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, borderRadius: Radius.md, backgroundColor: Colors.elevated, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  expiryButtonActive: { backgroundColor: Colors.primaryGlow, borderColor: Colors.primaryDim },
  expiryText: { color: Colors.text2, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  expiryTextActive: { color: Colors.primary },
  riskBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, padding: Spacing.sm, borderRadius: Radius.md, backgroundColor: Colors.warningBg },
  riskBannerBlocked: { backgroundColor: Colors.errorBg },
  riskText: { flex: 1, color: Colors.warning, fontSize: FontSize.xs, lineHeight: 18 },
  riskTextBlocked: { color: Colors.error },
  formFootnote: { color: Colors.text3, fontSize: FontSize.xs, textAlign: 'center' },
  resultCard: { width: '100%', maxWidth: 560, alignSelf: 'center', gap: Spacing.md },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  statusIcon: { width: 44, height: 44, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  resultHeaderCopy: { flex: 1, gap: 2 },
  resultStatus: { fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  resultLabel: { color: Colors.text1, fontSize: FontSize.md, fontFamily: FontFamily.displayBold },
  amountBlock: { alignItems: 'center', gap: 3 },
  amount: { color: Colors.text1, fontSize: 34, lineHeight: 42, fontFamily: FontFamily.mono, fontWeight: '700', letterSpacing: -1 },
  fiatAmount: { color: Colors.text2, fontSize: FontSize.sm },
  qrShell: { alignSelf: 'center', minWidth: 280, minHeight: 280, padding: Spacing.lg, borderRadius: Radius.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  paidState: { alignItems: 'center', gap: Spacing.sm, maxWidth: 260 },
  paidTitle: { color: Colors.success, fontSize: FontSize.lg, fontFamily: FontFamily.displayBold },
  paidText: { color: Colors.text2, fontSize: FontSize.sm, textAlign: 'center', lineHeight: 19 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  metaText: { flex: 1, color: Colors.text3, fontSize: FontSize.xs },
  actionRow: { flexDirection: 'row', gap: Spacing.sm },
  flexButton: { flex: 1 },
});
