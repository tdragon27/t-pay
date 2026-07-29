import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import {
  SUPPORTED_ARC_TESTNET_TOKENS,
  findArcTestnetTokenBySymbol,
  type SupportedArcTokenSymbol,
} from '@/constants/tokens';
import { Colors, FontFamily, FontSize, Radius, Spacing } from '@/constants/theme';
import { useBalance } from '@/hooks/useBalance';
import {
  buildSmartQrLink,
  paymentRequestAmountToBaseUnits,
  type SmartQrPayload,
} from '@/services/paymentRequestService';
import { recordPassportEvent } from '@/services/passportService';
import {
  buildRequestMoneyLink,
  createRequestMoney,
  getRequestMoneyById,
  subscribeToRequestMoney,
} from '@/services/requestMoneyService';
import type { PaymentIntent } from '@/services/paymentIntentService';
import { useWalletStore } from '@/store/walletStore';
import {
  decimalInputToBigInt,
  getDecimalInputError,
  sanitizeDecimalInput,
  shortenAddress,
} from '@/utils/format';
import { copyWalletAddress } from '@/utils/copyWalletAddress';
import { copyToClipboard } from '@/utils/copyToClipboard';
import { safeBack } from '@/utils/navigation';

type SmartQrMode = 'request' | 'split' | 'profile';

const MODE_COPY: Record<SmartQrMode, { title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap }> = {
  request: {
    title: 'Request money',
    subtitle: 'Choose an Arc Testnet asset and request an exact amount.',
    icon: 'arrow-down-circle-outline',
  },
  split: {
    title: 'Split bill',
    subtitle: 'Create a USDC QR for one person\'s share.',
    icon: 'people-outline',
  },
  profile: {
    title: 'Wallet profile',
    subtitle: 'Share your wallet as a reusable contact QR.',
    icon: 'person-circle-outline',
  },
};

function ModeButton({ mode, active, onPress }: { mode: SmartQrMode; active: boolean; onPress: () => void }) {
  const copy = MODE_COPY[mode];
  return (
    <TouchableOpacity
      style={[styles.modeButton, active && styles.modeButtonActive]}
      onPress={onPress}
      activeOpacity={0.78}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Ionicons name={copy.icon} size={18} color={active ? Colors.bg : Colors.text2} />
      <Text style={[styles.modeText, active && styles.modeTextActive]}>{copy.title}</Text>
    </TouchableOpacity>
  );
}

function TokenPicker({
  selected,
  onSelect,
}: {
  selected: SupportedArcTokenSymbol;
  onSelect: (symbol: SupportedArcTokenSymbol) => void;
}) {
  const [open, setOpen] = useState(false);
  const tokenBalances = useWalletStore((state) => state.tokenBalances);
  const token = findArcTestnetTokenBySymbol(selected) ?? SUPPORTED_ARC_TESTNET_TOKENS[0];

  return (
    <View style={styles.tokenPickerWrap}>
      <Text style={styles.fieldLabel}>Receive asset</Text>
      <TouchableOpacity
        style={styles.tokenSelectedRow}
        onPress={() => setOpen((value) => !value)}
        activeOpacity={0.78}
        accessibilityRole="button"
        accessibilityLabel={`Select payment asset. Current asset ${token.symbol}`}
      >
        <View style={[styles.tokenIcon, { backgroundColor: `${token.accent}18` }]}>
          <Text style={[styles.tokenIconText, { color: token.accent }]}>{token.iconLabel}</Text>
        </View>
        <View style={styles.tokenTextWrap}>
          <Text style={styles.tokenSymbol} numberOfLines={1}>{token.symbol}</Text>
          <Text style={styles.tokenName} numberOfLines={1}>{token.name}</Text>
        </View>
        <View style={styles.tokenBalanceWrap}>
          <Text style={styles.tokenBalanceLabel}>Balance</Text>
          <Text style={styles.tokenBalance} numberOfLines={1}>
            {tokenBalances[token.symbol]?.isLoading ? 'Loading' : tokenBalances[token.symbol]?.formatted ?? '—'}
          </Text>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={Colors.text3} />
      </TouchableOpacity>

      {open ? (
        <View style={styles.tokenOptions}>
          {SUPPORTED_ARC_TESTNET_TOKENS.map((item) => {
            const active = item.symbol === selected;
            const balance = tokenBalances[item.symbol];
            return (
              <TouchableOpacity
                key={item.symbol}
                style={[styles.tokenOption, active && styles.tokenOptionActive]}
                onPress={() => {
                  onSelect(item.symbol);
                  setOpen(false);
                }}
                activeOpacity={0.78}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <View style={[styles.tokenIconSmall, { backgroundColor: `${item.accent}18` }]}>
                  <Text style={[styles.tokenIconTextSmall, { color: item.accent }]}>{item.iconLabel}</Text>
                </View>
                <View style={styles.tokenTextWrap}>
                  <Text style={styles.tokenOptionSymbol} numberOfLines={1}>{item.symbol}</Text>
                  <Text style={styles.tokenOptionName} numberOfLines={1}>{item.name}</Text>
                </View>
                <Text style={styles.tokenOptionBalance} numberOfLines={1}>
                  {balance?.isLoading ? 'Loading' : `${balance?.formatted ?? '—'} ${item.symbol}`}
                </Text>
                {active ? <Ionicons name="checkmark-circle" size={20} color={Colors.primary} /> : null}
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function requestToken(intent: PaymentIntent | null, fallback: SupportedArcTokenSymbol) {
  return findArcTestnetTokenBySymbol(intent?.tokenSymbol) ?? findArcTestnetTokenBySymbol(fallback) ?? SUPPORTED_ARC_TESTNET_TOKENS[0];
}

export default function SmartQrScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ requestId?: string; view?: string }>();
  const { width } = useWindowDimensions();
  const { address } = useWalletStore();
  useBalance();

  const [mode, setMode] = useState<SmartQrMode>('request');
  const [selectedSymbol, setSelectedSymbol] = useState<SupportedArcTokenSymbol>('USDC');
  const [amount, setAmount] = useState('5');
  const [participants, setParticipants] = useState('2');
  const [label, setLabel] = useState('T Pay request');
  const [requestIntent, setRequestIntent] = useState<PaymentIntent | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [trackingError, setTrackingError] = useState('');

  const isFullscreen = params.view === 'pos';
  const selectedToken = findArcTestnetTokenBySymbol(selectedSymbol) ?? SUPPORTED_ARC_TESTNET_TOKENS[0];
  const activeToken = requestToken(requestIntent, selectedSymbol);
  const numericAmount = Number(amount || '0');
  const participantCount = Math.max(1, Number(participants || '1') || 1);
  const shareAmount = mode === 'split' && numericAmount > 0 ? (numericAmount / participantCount).toFixed(2) : amount;
  const amountError = getDecimalInputError(amount, selectedToken.decimals);
  const amountRaw = decimalInputToBigInt(amount, selectedToken.decimals);
  const requestReady = Boolean(address && amountRaw && amountRaw > 0n && !amountError);

  useEffect(() => {
    if (!params.requestId) return;
    let active = true;
    setMode('request');
    setLoadError('');
    void getRequestMoneyById(params.requestId)
      .then((intent) => {
        if (!active) return;
        if (!intent) {
          setLoadError('This payment request is not available on this device.');
          return;
        }
        const token = findArcTestnetTokenBySymbol(intent.tokenSymbol);
        if (token) setSelectedSymbol(token.symbol);
        setAmount(intent.amount);
        setLabel(intent.label ?? 'T Pay request');
        setRequestIntent(intent);
      })
      .catch(() => active && setLoadError('Unable to load this payment request.'));
    return () => { active = false; };
  }, [params.requestId]);

  useEffect(() => {
    if (!requestIntent?.id) return;
    return subscribeToRequestMoney(
      requestIntent.id,
      (intent) => {
        if (intent) setRequestIntent(intent);
        setTrackingError('');
      },
      () => setTrackingError('Status refresh paused. Check your connection.'),
    );
  }, [requestIntent?.id]);

  const nonRequestQrValue = useMemo(() => {
    if (!address || mode === 'request') return '';
    const payload: SmartQrPayload = mode === 'profile'
      ? { type: 'profile', address, label: label || 'T Pay wallet' }
      : {
          type: 'split',
          address,
          amount: shareAmount,
          amountBaseUnits: paymentRequestAmountToBaseUnits(shareAmount, 6) ?? undefined,
          token: 'USDC',
          tokenAddress: SUPPORTED_ARC_TESTNET_TOKENS[0].contractAddress,
          tokenDecimals: 6,
          chainId: SUPPORTED_ARC_TESTNET_TOKENS[0].chainId,
          label,
          splitId: `split_${Date.now()}`,
        };
    return buildSmartQrLink(payload);
  }, [address, label, mode, shareAmount]);

  const qrValue = useMemo(() => {
    if (requestIntent) {
      try {
        return buildRequestMoneyLink(requestIntent);
      } catch {
        return '';
      }
    }
    return nonRequestQrValue;
  }, [nonRequestQrValue, requestIntent]);

  async function createRequest() {
    if (!address) return;
    if (!requestReady) {
      Alert.alert('Enter an amount', amountError || `Enter a positive ${selectedToken.symbol} amount.`);
      return;
    }
    setIsCreating(true);
    setLoadError('');
    try {
      const intent = await createRequestMoney({
        amount,
        token: selectedToken,
        recipientAddress: address,
        label,
      });
      setRequestIntent(intent);
      await recordPassportEvent(address, {
        id: `smart_qr_create_${intent.id}`,
        type: 'smart_qr_create',
        points: 20,
        label: `Created ${selectedToken.symbol} request`,
        metadata: { requestId: intent.id, amount, token: selectedToken.symbol },
      });
    } catch (error) {
      const message = (error as Error)?.message ?? 'Unable to create payment request.';
      setLoadError(/network|fetch|rpc/i.test(message) ? 'Arc Testnet is temporarily unavailable. Retry when connected.' : message);
    } finally {
      setIsCreating(false);
    }
  }

  async function copyQr() {
    if (!qrValue || !address) return;
    await copyToClipboard(qrValue, { successMessage: 'Payment link copied' });
  }

  async function copyWallet() {
    await copyWalletAddress(address);
  }

  async function shareQr() {
    if (!qrValue || !address) return;
    const title = mode === 'request' ? `Request ${requestIntent?.amount ?? amount} ${activeToken.symbol}` : MODE_COPY[mode].title;
    await Share.share({ title: 'T Pay Smart QR', message: `${title}\n${qrValue}` });
  }

  function selectMode(nextMode: SmartQrMode) {
    setMode(nextMode);
    setRequestIntent(null);
    setLoadError('');
    setTrackingError('');
  }

  function resetRequest() {
    setRequestIntent(null);
    setTrackingError('');
    setLoadError('');
  }

  if (isFullscreen) {
    const isPaid = requestIntent?.status === 'confirmed';
    const qrSize = Math.min(width - 64, 340);
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconBtn} accessibilityLabel="Close fullscreen QR">
            <Ionicons name="close" size={23} color={Colors.text1} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Request {activeToken.symbol}</Text>
          <View style={styles.iconSpacer} />
        </View>
        <View style={styles.fullscreenContent}>
          {loadError ? (
            <Card style={styles.errorCard}><Text style={styles.errorText}>{loadError}</Text></Card>
          ) : !requestIntent ? (
            <ActivityIndicator size="large" color={Colors.primary} />
          ) : (
            <>
              <View style={[styles.statusIcon, isPaid && styles.statusIconPaid]}>
                <Ionicons name={isPaid ? 'checkmark' : 'time-outline'} size={28} color={isPaid ? Colors.success : Colors.primary} />
              </View>
              <Text style={styles.fullscreenStatus}>{isPaid ? 'Payment received' : 'Waiting for payment'}</Text>
              <Text style={styles.fullscreenAmount}>{requestIntent.amount} {activeToken.symbol}</Text>
              <Text style={styles.fullscreenLabel}>{requestIntent.label}</Text>
              {qrValue ? (
                <View style={styles.qrShell}>
                  <QRCode value={qrValue} size={qrSize} color={Colors.text1} backgroundColor={Colors.surface} />
                </View>
              ) : null}
              <Text style={styles.networkText}>Arc Testnet · {activeToken.symbol}</Text>
              {trackingError ? <Text style={styles.warningText}>{trackingError}</Text> : null}
              <View style={styles.actionRow}>
                <Button label="Copy link" variant="secondary" onPress={copyQr} style={styles.flexButton} />
                <Button label="Share" onPress={shareQr} style={styles.flexButton} />
              </View>
              <TouchableOpacity style={styles.copyAddressRow} onPress={copyWallet} activeOpacity={0.75}>
                <Text style={styles.copyAddressText}>{shortenAddress(requestIntent.receiverWallet, 10)}</Text>
                <Ionicons name="copy-outline" size={17} color={Colors.primary} />
              </TouchableOpacity>
            </>
          )}
        </View>
      </SafeAreaView>
    );
  }

  const copy = MODE_COPY[mode];
  const showRequestResult = mode === 'request' && Boolean(requestIntent);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconBtn} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={22} color={Colors.text1} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Smart QR</Text>
        <View style={styles.iconSpacer} />
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.modeRow}>
          {(['request', 'split', 'profile'] as SmartQrMode[]).map((item) => (
            <ModeButton key={item} mode={item} active={mode === item} onPress={() => selectMode(item)} />
          ))}
        </View>

        {!showRequestResult ? (
          <Card style={styles.formCard}>
            <View style={styles.sectionTitleRow}>
              <View style={styles.sectionTitleCopy}>
                <Text style={styles.sectionTitle}>{copy.title}</Text>
                <Text style={styles.sectionSub}>{copy.subtitle}</Text>
              </View>
              <Ionicons name={copy.icon} size={22} color={Colors.primary} />
            </View>

            {mode === 'request' ? (
              <TokenPicker
                selected={selectedSymbol}
                onSelect={(symbol) => {
                  setSelectedSymbol(symbol);
                  setRequestIntent(null);
                  setLoadError('');
                }}
              />
            ) : null}
            {mode !== 'profile' ? (
              <Input
                label={mode === 'split' ? 'Total bill (USDC)' : `Amount (${selectedToken.symbol})`}
                value={amount}
                onChangeText={(value) => {
                  const decimals = mode === 'split' ? 6 : selectedToken.decimals;
                  setAmount(sanitizeDecimalInput(value, decimals));
                  setRequestIntent(null);
                  setLoadError('');
                }}
                keyboardType="decimal-pad"
                placeholder={selectedToken.symbol === 'cirBTC' && mode === 'request' ? '0.0001' : '5.00'}
                error={mode === 'request' ? (amountError ?? undefined) : undefined}
              />
            ) : null}
            {mode === 'split' ? (
              <Input
                label="People splitting"
                value={participants}
                onChangeText={(value) => setParticipants(value.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
                placeholder="2"
              />
            ) : null}
            <Input
              label="Label"
              value={label}
              onChangeText={(value) => {
                setLabel(value);
                setRequestIntent(null);
              }}
              placeholder="Coffee, dinner, invoice..."
            />

            <View style={styles.previewBox}>
              <View style={styles.previewWalletRow}>
                <View style={styles.previewWalletCopy}>
                  <Text style={styles.previewLabel}>Recipient wallet</Text>
                  <Text style={styles.previewValue}>{address ? shortenAddress(address, 8) : 'No wallet'}</Text>
                </View>
                <TouchableOpacity style={styles.copyWalletBtn} disabled={!address} onPress={copyWallet} activeOpacity={0.75}>
                  <Ionicons name="copy-outline" size={14} color={Colors.primary} />
                  <Text style={styles.copyWalletText}>Copy wallet</Text>
                </TouchableOpacity>
              </View>
              {mode !== 'profile' ? (
                <>
                  <Text style={styles.previewLabel}>{mode === 'split' ? 'Each person pays' : 'Requested amount'}</Text>
                  <Text style={styles.previewAmount}>{mode === 'split' ? shareAmount : amount || '0'} {mode === 'split' ? 'USDC' : selectedToken.symbol}</Text>
                </>
              ) : null}
            </View>

            {mode === 'request' ? (
              <Button label={isCreating ? 'Creating request...' : 'Create request'} disabled={!requestReady || isCreating || !address} onPress={createRequest} />
            ) : null}
            {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}
          </Card>
        ) : (
          <Card style={styles.requestResultCard}>
            <View style={styles.resultHeader}>
              <View style={[styles.statusIcon, requestIntent?.status === 'confirmed' && styles.statusIconPaid]}>
                <Ionicons name={requestIntent?.status === 'confirmed' ? 'checkmark' : 'time-outline'} size={22} color={requestIntent?.status === 'confirmed' ? Colors.success : Colors.primary} />
              </View>
              <View style={styles.resultCopy}>
                <Text style={styles.resultTitle}>{requestIntent?.status === 'confirmed' ? 'Payment received' : 'Waiting for payment'}</Text>
                <Text style={styles.resultSub}>Arc Testnet · {activeToken.symbol}</Text>
              </View>
              <TouchableOpacity onPress={resetRequest} style={styles.newRequestButton} accessibilityLabel="Create another request">
                <Ionicons name="add" size={20} color={Colors.primary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.resultAmount}>{requestIntent?.amount} {activeToken.symbol}</Text>
            <Text style={styles.resultLabel}>{requestIntent?.label}</Text>
          </Card>
        )}

        {(mode !== 'request' || requestIntent) ? (
          <Card style={styles.qrCard}>
            {address && qrValue ? (
              <View style={styles.qrShell}>
                <QRCode value={qrValue} size={Math.min(width - 100, 238)} color={Colors.text1} backgroundColor={Colors.surface} />
              </View>
            ) : (
              <View style={styles.emptyQr}>
                <Ionicons name="wallet-outline" size={30} color={Colors.text3} />
                <Text style={styles.emptyText}>Create or import a wallet first.</Text>
              </View>
            )}
            {mode === 'request' && requestIntent ? (
              <View style={styles.requestMeta}>
                <Text style={styles.requestMetaLabel}>Payment request</Text>
                <Text style={styles.requestMetaValue}>{requestIntent.amount} {activeToken.symbol}</Text>
                <Text style={styles.networkText}>Contract {shortenAddress(activeToken.contractAddress, 8)} · {activeToken.decimals} decimals</Text>
              </View>
            ) : null}
            {trackingError ? <Text style={styles.warningText}>{trackingError}</Text> : null}
            <View style={styles.actionRow}>
              <Button label="Copy link" variant="secondary" disabled={!qrValue} onPress={copyQr} style={styles.flexButton} />
              <Button label="Share" disabled={!qrValue} onPress={shareQr} style={styles.flexButton} />
            </View>
            {mode === 'request' && requestIntent ? (
              <Button
                label="Fullscreen QR"
                variant="secondary"
                onPress={() => router.push({ pathname: '/smart-qr' as any, params: { requestId: requestIntent.id, view: 'pos' } })}
              />
            ) : null}
          </Card>
        ) : null}

        <View style={styles.bottomSpace} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.md, paddingTop: Spacing.sm, paddingBottom: Spacing.sm },
  iconBtn: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  iconSpacer: { width: 44, height: 44 },
  headerTitle: { color: Colors.text1, fontSize: FontSize.lg, fontFamily: FontFamily.displaySemiBold },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: Spacing.md, gap: Spacing.md },
  modeRow: { flexDirection: 'row', gap: 8 },
  modeButton: { flex: 1, minHeight: 52, borderRadius: Radius.lg, alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  modeButtonActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  modeText: { color: Colors.text2, fontSize: 11, fontFamily: FontFamily.bodySemiBold, textAlign: 'center' },
  modeTextActive: { color: Colors.bg },
  formCard: { gap: Spacing.md },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sectionTitleCopy: { flex: 1 },
  sectionTitle: { color: Colors.text1, fontSize: FontSize.lg, fontFamily: FontFamily.displaySemiBold },
  sectionSub: { color: Colors.text3, fontSize: FontSize.xs, lineHeight: 18, marginTop: 3, fontFamily: FontFamily.body },
  fieldLabel: { color: Colors.text2, fontSize: FontSize.xs, fontFamily: FontFamily.bodySemiBold, textTransform: 'uppercase', letterSpacing: 0.8 },
  tokenPickerWrap: { gap: 8 },
  tokenSelectedRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 11, padding: 12, borderRadius: Radius.lg, backgroundColor: 'rgba(255,255,255,0.045)', borderWidth: 1, borderColor: Colors.border },
  tokenIcon: { width: 42, height: 42, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  tokenIconText: { fontSize: FontSize.md, fontFamily: FontFamily.displayBold },
  tokenTextWrap: { flex: 1, minWidth: 0 },
  tokenSymbol: { color: Colors.text1, fontSize: FontSize.md, fontFamily: FontFamily.bodySemiBold },
  tokenName: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.body, marginTop: 2 },
  tokenBalanceWrap: { alignItems: 'flex-end', maxWidth: 105 },
  tokenBalanceLabel: { color: Colors.text3, fontSize: 10, fontFamily: FontFamily.body },
  tokenBalance: { color: Colors.text2, fontSize: FontSize.xs, fontFamily: FontFamily.mono, marginTop: 2 },
  tokenOptions: { overflow: 'hidden', borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  tokenOption: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  tokenOptionActive: { backgroundColor: Colors.primaryGlow },
  tokenIconSmall: { width: 36, height: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  tokenIconTextSmall: { fontSize: FontSize.sm, fontFamily: FontFamily.displayBold },
  tokenOptionSymbol: { color: Colors.text1, fontSize: FontSize.sm, fontFamily: FontFamily.bodySemiBold },
  tokenOptionName: { color: Colors.text3, fontSize: 11, fontFamily: FontFamily.body, marginTop: 2 },
  tokenOptionBalance: { color: Colors.text2, fontSize: 11, fontFamily: FontFamily.mono, maxWidth: 120 },
  previewBox: { padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: 'rgba(255,255,255,0.045)', borderWidth: 1, borderColor: Colors.border, gap: 10 },
  previewWalletRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  previewWalletCopy: { flex: 1 },
  copyWalletBtn: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, borderRadius: Radius.full, backgroundColor: Colors.primaryGlow, borderWidth: 1, borderColor: 'rgba(0,212,255,0.24)' },
  copyWalletText: { color: Colors.primary, fontSize: 11, fontFamily: FontFamily.bodySemiBold },
  previewLabel: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.bodySemiBold, textTransform: 'uppercase', letterSpacing: 0.8 },
  previewValue: { color: Colors.text1, fontSize: FontSize.sm, fontFamily: FontFamily.mono },
  previewAmount: { color: Colors.primary, fontSize: FontSize.xl, fontFamily: FontFamily.displayBold },
  requestResultCard: { gap: 8 },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  resultCopy: { flex: 1 },
  resultTitle: { color: Colors.text1, fontSize: FontSize.md, fontFamily: FontFamily.bodySemiBold },
  resultSub: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.body, marginTop: 2 },
  resultAmount: { color: Colors.text1, fontSize: 34, fontFamily: FontFamily.displayBold, letterSpacing: -0.8, marginTop: 8 },
  resultLabel: { color: Colors.text2, fontSize: FontSize.sm, fontFamily: FontFamily.body },
  newRequestButton: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryGlow },
  statusIcon: { width: 46, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primaryGlow },
  statusIconPaid: { backgroundColor: 'rgba(20,211,151,0.12)' },
  qrCard: { gap: Spacing.md, alignItems: 'stretch' },
  qrShell: { alignSelf: 'center', padding: 18, borderRadius: 28, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  emptyQr: { alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 180 },
  emptyText: { color: Colors.text2, fontSize: FontSize.sm, fontFamily: FontFamily.body },
  requestMeta: { alignItems: 'center', gap: 3 },
  requestMetaLabel: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.body },
  requestMetaValue: { color: Colors.text1, fontSize: FontSize.lg, fontFamily: FontFamily.displaySemiBold },
  networkText: { color: Colors.text3, fontSize: FontSize.xs, fontFamily: FontFamily.body, textAlign: 'center' },
  warningText: { color: Colors.warning, fontSize: FontSize.xs, fontFamily: FontFamily.body, textAlign: 'center' },
  errorCard: { borderColor: Colors.error, backgroundColor: 'rgba(255,95,109,0.08)' },
  errorText: { color: Colors.error, fontSize: FontSize.sm, fontFamily: FontFamily.body, textAlign: 'center' },
  actionRow: { flexDirection: 'row', gap: 10 },
  flexButton: { flex: 1 },
  bottomSpace: { height: 40 },
  fullscreenContent: { flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', padding: Spacing.lg, gap: 14 },
  fullscreenStatus: { color: Colors.text2, fontSize: FontSize.md, fontFamily: FontFamily.bodySemiBold },
  fullscreenAmount: { color: Colors.text1, fontSize: 42, fontFamily: FontFamily.displayBold, letterSpacing: -1 },
  fullscreenLabel: { color: Colors.text3, fontSize: FontSize.sm, fontFamily: FontFamily.body, textAlign: 'center' },
  copyAddressRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14, borderRadius: Radius.full, backgroundColor: Colors.primaryGlow },
  copyAddressText: { color: Colors.primary, fontSize: FontSize.xs, fontFamily: FontFamily.mono },
});
