import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import {
  PaymentRecipient,
  PaymentAssetPicker,
  PaymentAmountField,
  paymentFormStyles,
} from '@/components/payment/PaymentFormFields';
import { PaymentStatusMark } from '@/components/payment/PaymentStatusMark';
import { PressScale } from '@/components/ui/PressScale';
import { requestPresentation } from '@/utils/paymentPresentation';
import { safeOpenTx } from '@/utils/safeOpenUrl';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {
  SUPPORTED_ARC_TESTNET_TOKENS,
  findArcTestnetTokenBySymbol,
  type SupportedArcTokenSymbol,
} from '@/constants/tokens';
import { Colors, FontFamily, Radius, Spacing } from '@/constants/theme';
import { useBalance } from '@/hooks/useBalance';
import { buildSmartQrLink } from '@/services/paymentRequestService';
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

const MODE_COPY: Record<
  SmartQrMode,
  { title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap }
> = {
  request: {
    title: 'Request money',
    subtitle: 'Choose an Arc Testnet asset and request an exact amount.',
    icon: 'arrow-down-circle-outline',
  },
  split: {
    title: 'Split bill',
    subtitle: 'Create a bill and track each payment.',
    icon: 'people-outline',
  },
  profile: {
    title: 'Wallet profile',
    subtitle: 'Share your wallet as a reusable contact QR.',
    icon: 'person-circle-outline',
  },
};

function requestToken(intent: PaymentIntent | null, fallback: SupportedArcTokenSymbol) {
  return (
    findArcTestnetTokenBySymbol(intent?.tokenSymbol) ??
    findArcTestnetTokenBySymbol(fallback) ??
    SUPPORTED_ARC_TESTNET_TOKENS[0]
  );
}

export default function SmartQrScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ requestId?: string; view?: string }>();
  const { width } = useWindowDimensions();
  const { address } = useWalletStore();
  useBalance();

  const [mode, setMode] = useState<Exclude<SmartQrMode, 'split'>>('request');
  const [selectedSymbol, setSelectedSymbol] = useState<SupportedArcTokenSymbol>('USDC');
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [requestIntent, setRequestIntent] = useState<PaymentIntent | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [trackingError, setTrackingError] = useState('');

  const isFullscreen = params.view === 'pos';
  const selectedToken =
    findArcTestnetTokenBySymbol(selectedSymbol) ?? SUPPORTED_ARC_TESTNET_TOKENS[0];
  const activeToken = requestToken(requestIntent, selectedSymbol);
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
    return () => {
      active = false;
    };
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
    if (!address || mode !== 'profile') return '';
    return buildSmartQrLink({ type: 'profile', address, label: label || 'T Pay wallet' });
  }, [address, label, mode]);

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
      Alert.alert(
        'Enter an amount',
        amountError || `Enter a positive ${selectedToken.symbol} amount.`,
      );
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
      setLoadError(
        /network|fetch|rpc/i.test(message)
          ? 'Arc Testnet is temporarily unavailable. Retry when connected.'
          : message,
      );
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
    const title =
      mode === 'request'
        ? `Request ${requestIntent?.amount ?? amount} ${activeToken.symbol}`
        : MODE_COPY[mode].title;
    await Share.share({ title: 'T Pay Smart QR', message: `${title}\n${qrValue}` });
  }

  function selectMode(nextMode: SmartQrMode) {
    if (nextMode === 'split') {
      router.push('/split-bill');
      return;
    }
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

  const presentation = requestIntent
    ? requestPresentation(requestIntent.status, requestIntent.txHash)
    : null;
  const showRequestResult = mode === 'request' && Boolean(requestIntent);
  const canShare = mode === 'profile' || Boolean(presentation?.showQr);
  const qrSize = Math.min(width - 88, isFullscreen ? 320 : 260);
  const result =
    requestIntent && presentation ? (
      <View style={styles.result}>
        <PaymentStatusMark status={presentation.mark} size={64} />
        <Text style={styles.resultTitle}>{presentation.title}</Text>
        <Text style={styles.resultAmount}>
          {requestIntent.amount} {activeToken.symbol}
        </Text>
        {requestIntent.label ? <Text style={styles.resultNote}>{requestIntent.label}</Text> : null}
        <Text style={styles.caption}>{presentation.detail}</Text>
        {requestIntent.txHash ? (
          <Button
            label="View transaction"
            variant="secondary"
            onPress={() => void safeOpenTx(requestIntent.txHash!)}
          />
        ) : null}
      </View>
    ) : null;
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <PressScale
            contentStyle={styles.iconBtn}
            onPress={() => safeBack(router)}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Ionicons name={isFullscreen ? 'close' : 'arrow-back'} size={22} color={Colors.text1} />
          </PressScale>
          <Text style={styles.headerTitle}>
            {isFullscreen ? 'Payment QR' : mode === 'request' ? 'Request money' : 'Wallet QR'}
          </Text>
          <View style={styles.iconSpacer} />
        </View>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[styles.content, isFullscreen && styles.fullscreenContent]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {loadError ? (
            <Text accessibilityRole="alert" style={styles.errorText}>
              {loadError}
            </Text>
          ) : null}
          {isFullscreen && !requestIntent && !loadError ? (
            <ActivityIndicator size="large" color={Colors.primary} />
          ) : null}

          {!showRequestResult && !isFullscreen ? (
            <View style={paymentFormStyles.form}>
              <PaymentRecipient address={address} />
              {mode === 'request' ? (
                <>
                  <PaymentAssetPicker
                    selected={selectedSymbol}
                    onSelect={(symbol) => {
                      setSelectedSymbol(symbol);
                      setLoadError('');
                    }}
                  />
                  <PaymentAmountField
                    symbol={selectedToken.symbol}
                    value={amount}
                    onChangeText={(value) => {
                      setAmount(sanitizeDecimalInput(value, selectedToken.decimals));
                      setLoadError('');
                    }}
                    error={amount ? amountError : null}
                  />
                </>
              ) : (
                <Text style={styles.caption}>Share your wallet as a reusable contact QR.</Text>
              )}
              <Input
                label={mode === 'request' ? 'Payment note (optional)' : 'Wallet label'}
                value={label}
                onChangeText={setLabel}
                placeholder={mode === 'request' ? 'What is this payment for?' : 'T Pay wallet'}
              />
              {mode === 'request' ? (
                <>
                  <PressScale
                    contentStyle={paymentFormStyles.disclosure}
                    onPress={() => setAdvancedOpen(!advancedOpen)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: advancedOpen }}
                    accessibilityLabel="Request details"
                  >
                    <Text style={styles.disclosureTitle}>Request details</Text>
                    <Ionicons
                      name={advancedOpen ? 'chevron-up' : 'chevron-down'}
                      size={17}
                      color={Colors.text2}
                    />
                  </PressScale>
                  {advancedOpen ? (
                    <View style={styles.details}>
                      <Text style={styles.caption}>Network: Arc Testnet</Text>
                      <Text style={styles.caption}>
                        Asset: {selectedToken.symbol} / {selectedToken.decimals} decimals
                      </Text>
                      <Text style={styles.contract}>Contract {selectedToken.contractAddress}</Text>
                    </View>
                  ) : null}
                  <View style={paymentFormStyles.footer}>
                    <Button
                      label="Create QR & link"
                      loading={isCreating}
                      disabled={!requestReady || !address}
                      onPress={() => void createRequest()}
                    />
                    <Text style={paymentFormStyles.footnote}>
                      Arc Testnet assets only. Your customer reviews the amount before paying.
                    </Text>
                  </View>
                </>
              ) : null}
            </View>
          ) : (
            result
          )}

          {(mode === 'profile' || requestIntent) && (!requestIntent || canShare) ? (
            <View style={styles.qrCard}>
              {address && qrValue ? (
                <View style={styles.qrShell}>
                  <QRCode value={qrValue} size={qrSize} color="#042922" backgroundColor="#FFFFFF" />
                </View>
              ) : (
                <Text style={styles.caption}>Create or import a wallet to display its QR.</Text>
              )}
              <Text style={styles.network}>
                Arc Testnet{requestIntent ? ' / ' + activeToken.symbol : ''}
              </Text>
              <View style={styles.actionRow}>
                <Button
                  label="Copy link"
                  variant="secondary"
                  disabled={!qrValue}
                  onPress={() => void copyQr()}
                  style={styles.flex}
                />
                <Button
                  label="Share"
                  variant="secondary"
                  disabled={!qrValue}
                  onPress={() => void shareQr()}
                  style={styles.flex}
                />
              </View>
              {requestIntent && !isFullscreen ? (
                <Button
                  label="Fullscreen QR"
                  variant="ghost"
                  onPress={() =>
                    router.push({
                      pathname: '/smart-qr' as any,
                      params: { requestId: requestIntent.id, view: 'pos' },
                    })
                  }
                />
              ) : null}
            </View>
          ) : null}
          {trackingError ? (
            <Text accessibilityRole="alert" style={styles.warningText}>
              {trackingError}
            </Text>
          ) : null}
          {showRequestResult ? (
            <>
              <PressScale
                contentStyle={styles.copyAddressRow}
                onPress={() => void copyWallet()}
                accessibilityRole="button"
                accessibilityLabel="Copy receiving address"
              >
                <Text style={styles.contract}>
                  {shortenAddress(requestIntent!.receiverWallet, 8)}
                </Text>
                <Ionicons name="copy-outline" size={16} color={Colors.text2} />
              </PressScale>
              {!isFullscreen ? (
                <Button label="New request" variant="ghost" onPress={resetRequest} />
              ) : null}
            </>
          ) : null}
          {!isFullscreen && !showRequestResult ? (
            <View style={styles.shortcuts}>
              <PressScale
                contentStyle={styles.shortcut}
                onPress={() => selectMode(mode === 'request' ? 'profile' : 'request')}
                accessibilityRole="button"
              >
                <Ionicons name="qr-code-outline" size={16} color={Colors.text2} />
                <Text style={styles.caption}>
                  {mode === 'request' ? 'Wallet QR' : 'Request money'}
                </Text>
              </PressScale>
              <PressScale
                contentStyle={styles.shortcut}
                onPress={() => selectMode('split')}
                accessibilityRole="button"
              >
                <Ionicons name="people-outline" size={16} color={Colors.text2} />
                <Text style={styles.caption}>Split a bill</Text>
              </PressScale>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  flex: { flex: 1 },
  header: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 12,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  iconSpacer: { width: 44 },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: Colors.text1,
    fontSize: 18,
    fontFamily: FontFamily.displaySemiBold,
  },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: Spacing.lg,
  },
  fullscreenContent: { justifyContent: 'center', paddingVertical: 24 },
  caption: { color: Colors.text2, fontFamily: FontFamily.body, fontSize: 12, lineHeight: 19 },
  disclosureTitle: { color: Colors.text2, fontFamily: FontFamily.bodyMedium, fontSize: 13 },
  details: { padding: 14, backgroundColor: Colors.surface, borderRadius: Radius.md, gap: 8 },
  contract: { color: Colors.text2, fontFamily: FontFamily.mono, fontSize: 11, lineHeight: 18 },
  result: { alignItems: 'center', gap: 12, paddingVertical: 24 },
  resultTitle: {
    color: Colors.text1,
    fontSize: 22,
    fontFamily: FontFamily.displaySemiBold,
    textAlign: 'center',
  },
  resultAmount: {
    color: Colors.text1,
    fontSize: 36,
    fontFamily: FontFamily.displayBold,
    letterSpacing: -0.7,
    textAlign: 'center',
  },
  resultNote: {
    color: Colors.text2,
    fontSize: 14,
    fontFamily: FontFamily.body,
    textAlign: 'center',
  },
  qrCard: { gap: 16 },
  qrShell: {
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: Radius.lg,
  },
  network: { color: Colors.text2, fontSize: 12, fontFamily: FontFamily.body, textAlign: 'center' },
  actionRow: { flexDirection: 'row', gap: 12 },
  warningText: {
    color: Colors.warning,
    fontFamily: FontFamily.body,
    fontSize: 12,
    textAlign: 'center',
  },
  errorText: {
    color: Colors.error,
    fontFamily: FontFamily.body,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 8,
  },
  copyAddressRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  shortcuts: { flexDirection: 'row', justifyContent: 'center', gap: 24 },
  shortcut: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 },
});
