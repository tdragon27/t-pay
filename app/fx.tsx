import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatUnits } from 'viem';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Toast from 'react-native-toast-message';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { safeBack } from '@/utils/navigation';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Colors, FontFamily, FontSize, Radius, Spacing } from '@/constants/theme';
import { FX_TOKENS, type FxTokenSymbol } from '@/constants/chains';
import {
  executeFxSwap,
  getArcSupportedFxTokenSymbols,
  getFxQuote,
  isLiveFxPairSupported,
  type FxQuote,
  type FxSwapResult,
  type QuoteRequestMode,
} from '@/services/fxService';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { ensureCriticalAuth } from '@/services/securityService';
import { useBalance } from '@/hooks/useBalance';
import { useWalletStore } from '@/store/walletStore';
import { isSupportedArcTokenSymbol } from '@/constants/tokens';
import { swapUnits } from '@/utils/swapChecks';
import { ARC_USDC_NATIVE_SCALE } from '@/utils/arcTransfer';
import { safeOpenTx } from '@/utils/safeOpenUrl';
import { shortenAddress } from '@/utils/format';
import { classifyFxError } from '@/utils/fxErrors';

function isFxSymbol(value: unknown): value is FxTokenSymbol {
  return isSupportedArcTokenSymbol(value);
}

function formatFxBalance(raw: bigint | null | undefined, symbol: FxTokenSymbol) {
  if (raw === null || raw === undefined) return '—';
  const token = FX_TOKENS[symbol];
  const value = Number(formatUnits(raw, token.decimals));
  return `${value.toLocaleString('en-US', {
    minimumFractionDigits: token.decimals === 8 ? 6 : 2,
    maximumFractionDigits: token.decimals,
  })} ${symbol}`;
}

function TokenChip({
  symbol,
  active,
  onPress,
  balanceLabel,
}: {
  symbol: FxTokenSymbol;
  active: boolean;
  onPress: () => void;
  balanceLabel?: string;
}) {
  const token = FX_TOKENS[symbol];
  return (
    <TouchableOpacity
      style={[styles.tokenChip, active && { borderColor: token.accent, backgroundColor: `${token.accent}20` }]}
      onPress={onPress}
      activeOpacity={0.85}
    >
      <View style={styles.tokenChipTop}>
        <View style={[styles.tokenDot, { backgroundColor: token.accent }]} />
        <Text
          style={[styles.tokenChipText, active && { color: Colors.text1 }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
        >
          {symbol}
        </Text>
      </View>
      {balanceLabel ? (
        <Text style={[styles.tokenChipBalance, active && { color: token.accent }]} numberOfLines={1}>
          {balanceLabel}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

function QuoteRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.quoteRow}>
      <Text style={styles.quoteRowLabel}>{label}</Text>
      <Text style={styles.quoteRowValue}>{value}</Text>
    </View>
  );
}

export default function FxScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ fromSymbol?: string; toSymbol?: string }>();
  const { isOffline } = useNetworkStatus();
  const { refetch: refetchBalances } = useBalance();
  const { address, tokenBalances, isBalanceLoading } = useWalletStore();
  const initialFrom = isFxSymbol(params.fromSymbol) ? params.fromSymbol : 'USDC';
  const initialTo = isFxSymbol(params.toSymbol) && params.toSymbol !== initialFrom ? params.toSymbol : initialFrom === 'EURC' ? 'USDC' : 'EURC';
  const [fromSymbol, setFromSymbol] = useState<FxTokenSymbol>(initialFrom);
  const [toSymbol, setToSymbol] = useState<FxTokenSymbol>(initialTo);
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<FxQuote | null>(null);
  const [result, setResult] = useState<FxSwapResult | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [routeUnavailable, setRouteUnavailable] = useState(false);
  const [reviewingSwap, setReviewingSwap] = useState(false);
  const quoteRequestIdRef = useRef(0);
  const submitting = useRef(false);
  useEffect(() => {
    resetQuoteState();
  }, [address]);
  useEffect(() => {
    if (!quote || executing) return;
    const timer = setTimeout(() => {
      resetQuoteState();
      setError('Quote expired. Get a new quote to continue.');
    }, Math.max(0, quote.deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [quote, executing]);

  const tokenSymbols = useMemo(() => getArcSupportedFxTokenSymbols(), []);
  const amountMode: QuoteRequestMode = 'EXACT_INPUT';
  const slippageBps = 50;
  const livePairSupported = isLiveFxPairSupported(fromSymbol, toSymbol);
  const { amountRaw, amountInputError } = useMemo(() => {
    const value = amount.trim();
    const decimals = FX_TOKENS[fromSymbol].decimals;
    if (!value || /^\d*[.,]$/.test(value)) return { amountRaw: null, amountInputError: null };
    try {
      return { amountRaw: swapUnits(value, decimals), amountInputError: null };
    } catch {
      return { amountRaw: null, amountInputError: 'Enter a positive amount with up to ' + decimals + ' decimal places.' };
    }
  }, [amount, fromSymbol]);
  const usdcRaw = tokenBalances.USDC.raw;
  const fromBalanceState = isSupportedArcTokenSymbol(fromSymbol) ? tokenBalances[fromSymbol] : null;
  const fromBalanceRaw = fromBalanceState?.raw ?? null;
  const fromBalanceLabel = fromBalanceState ? formatFxBalance(fromBalanceState.raw, fromSymbol) : '—';
  const receiveTokenSymbols = useMemo(
    () => tokenSymbols.filter((symbol) => symbol !== fromSymbol),
    [fromSymbol, tokenSymbols],
  );
  const alternativeToSymbol = receiveTokenSymbols.find((symbol) => symbol !== toSymbol) ?? null;
  const balanceError = useMemo(() => {
    if (amountInputError) return amountInputError;
    if (!amountRaw || amountRaw <= 0n) return null;
    if (!isSupportedArcTokenSymbol(fromSymbol)) return null;
    if (fromBalanceState?.error) return 'Balance unavailable. Refresh before swapping.';
    if (fromBalanceRaw === null) {
      return isBalanceLoading
        ? `Scanning ${fromSymbol} balance before swap...`
        : `Unable to confirm ${fromSymbol} balance. Refresh balances before swapping.`;
    }
    if (amountRaw > fromBalanceRaw) {
      return `Insufficient ${fromSymbol} balance. Available: ${formatFxBalance(fromBalanceRaw, fromSymbol)}.`;
    }
    // The ERC-20 view truncates native USDC. Recheck the exact wei balance before signing.
    if (quote && usdcRaw != null && usdcRaw < quote.requiredUsdcWei / ARC_USDC_NATIVE_SCALE) {
      return 'Keep enough USDC for the estimated network fee.';
    }
    return null;
  }, [amountInputError, amountRaw, fromBalanceRaw, fromSymbol, fromBalanceState?.error, isBalanceLoading, quote, usdcRaw]);
  const canQuote = Boolean(amountRaw && amountRaw > 0n && !balanceError && fromSymbol !== toSymbol && livePairSupported);

  async function refreshAll() {
    if (submitting.current || loadingQuote || refreshing) return;
    const generation = quoteRequestIdRef.current;
    setRefreshing(true);
    try {
      await refetchBalances();
      if (generation === quoteRequestIdRef.current && canQuote && !result) await handleQuote();
    } finally {
      setRefreshing(false);
    }
  }

  function resetQuoteState() {
    quoteRequestIdRef.current += 1;
    setLoadingQuote(false);
    setQuote(null);
    setResult(null);
    setReviewingSwap(false);
    setRouteUnavailable(false);
    setError(null);
  }

  function selectFromSymbol(symbol: FxTokenSymbol) {
    if (submitting.current || symbol === fromSymbol) return;
    setAmount('');
    setFromSymbol(symbol);
    if (symbol === toSymbol) {
      setToSymbol(tokenSymbols.find((item) => item !== symbol) ?? symbol);
    }
    resetQuoteState();
  }

  function selectToSymbol(symbol: FxTokenSymbol) {
    if (submitting.current || symbol === fromSymbol) return;
    setToSymbol(symbol);
    resetQuoteState();
  }

  async function handleQuote() {
    if (submitting.current || isOffline || loadingQuote) return;
    if (!amount || !amountRaw || amountRaw <= 0n) {
      setQuote(null);
      if (amountInputError) setError(amountInputError);
      return;
    }

    if (balanceError) {
      setError(balanceError);
      setQuote(null);
      return;
    }

    if (!livePairSupported) {
      setRouteUnavailable(true);
      setError(`No live Arc Testnet route is available for ${fromSymbol} to ${toSymbol}.`);
      setQuote(null);
      return;
    }

    const requestId = ++quoteRequestIdRef.current;
    setQuote(null);
    setReviewingSwap(false);
    setLoadingQuote(true);
    setRouteUnavailable(false);
    setError(null);
    setResult(null);

    try {
      const nextQuote = await getFxQuote({
        fromSymbol,
        toSymbol,
        amount,
        amountMode,
        slippageBps,
      });
      if (requestId !== quoteRequestIdRef.current) return;
      setQuote(nextQuote);
      setReviewingSwap(false);
    } catch (err: any) {
      if (requestId !== quoteRequestIdRef.current) return;
      setRouteUnavailable(classifyFxError(err) === 'route_unavailable');
      setError(err?.message ?? 'Unable to fetch a quote right now.');
      setQuote(null);
    } finally {
      if (requestId === quoteRequestIdRef.current) setLoadingQuote(false);
    }
  }

  async function handleExecute() {
    if (!quote || !reviewingSwap || submitting.current || loadingQuote || refreshing) return;
    if (isOffline) {
      setError('No internet connection - swaps are disabled in read-only mode.');
      return;
    }
    if (balanceError) {
      setError(balanceError);
      return;
    }

    submitting.current = true;
    const generation = quoteRequestIdRef.current;
    setExecuting(true);
    setError(null);
    try {
      if (!(await ensureCriticalAuth())) throw new Error('Unlock your wallet before confirming a swap.');
      const swapResult = await executeFxSwap({
        fromSymbol,
        toSymbol,
        amount,
        amountMode,
        slippageBps,
        quote,
      });
      if (generation !== quoteRequestIdRef.current) return;
      setResult(swapResult);
      setAmount('');
      if (swapResult.amountOut) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        Toast.show({ type: 'success', text1: 'Swap Successful', text2: swapResult.amountOut + ' ' + toSymbol + ' received.' });
      }
      void refetchBalances();
    } catch (err: any) {
      if (generation === quoteRequestIdRef.current) setError(err?.message ?? 'Check Activity before trying again.');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    } finally {
      submitting.current = false;
      setReviewingSwap(false);
      setQuote(null);
      setExecuting(false);
    }
  }

  function switchSides() {
    if (submitting.current) return;
    void Haptics.selectionAsync().catch(() => undefined);
    resetQuoteState();
    setAmount('');
    setFromSymbol(toSymbol);
    setToSymbol(fromSymbol);
  }

  const receivePreview = quote ? `${quote.amountOut} ${quote.toToken}` : `Select ${toSymbol}`;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshAll} tintColor={Colors.primary} />}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconBtn}>
            <Ionicons name="arrow-back" size={22} color={Colors.text1} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>Swap</Text>
            <Text style={styles.headerSub}>Exchange supported assets</Text>
          </View>
          <TouchableOpacity accessibilityLabel="Refresh balances" disabled={executing || loadingQuote} onPress={refreshAll} style={styles.iconBtn}>
            <Ionicons name="refresh" size={20} color={Colors.text2} />
          </TouchableOpacity>
        </View>

        <Card style={styles.swapCard}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.panelTitle}>You Pay</Text>
            <Text style={styles.balanceLine}>Balance: {fromBalanceLabel}</Text>
          </View>

          <Input
            editable={!executing}
            maxLength={80}
            label={`Amount (${fromSymbol})`}
            value={amount}
            onChangeText={(value) => {
              if (submitting.current) return;
              setAmount(value);
              resetQuoteState();
            }}
            placeholder={fromSymbol === 'cirBTC' ? '0.0001' : '0.00'}
            keyboardType="decimal-pad"
          />

          {balanceError ? (
            <View style={styles.inlineWarning}>
              <Ionicons name="alert-circle-outline" size={15} color={Colors.warning} />
              <Text style={styles.inlineWarningText}>{balanceError}</Text>
            </View>
          ) : null}

          <View style={styles.tokenGrid}>
            {tokenSymbols.map((symbol) => (
              <TokenChip
                key={`from-${symbol}`}
                symbol={symbol}
                active={symbol === fromSymbol}
                balanceLabel={isSupportedArcTokenSymbol(symbol) ? formatFxBalance(tokenBalances[symbol]?.raw, symbol) : undefined}
                onPress={() => selectFromSymbol(symbol)}
              />
            ))}
          </View>
        </Card>

        <View style={styles.switchWrap}>
          <TouchableOpacity accessibilityLabel="Reverse pair" style={styles.switchBtn} onPress={switchSides}>
            <Ionicons name="swap-vertical" size={20} color={Colors.primary} />
          </TouchableOpacity>
        </View>

        <Card style={styles.swapCard}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.panelTitle}>You Receive</Text>
            <Text style={styles.receivePreview} numberOfLines={1}>{receivePreview}</Text>
          </View>

          <View style={styles.tokenGrid}>
            {receiveTokenSymbols.map((symbol) => (
              <TokenChip
                key={`to-${symbol}`}
                symbol={symbol}
                active={symbol === toSymbol}
                onPress={() => selectToSymbol(symbol)}
              />
            ))}
          </View>

          {!livePairSupported ? (
            <View style={styles.routeHint}>
              <Ionicons name="information-circle-outline" size={15} color={Colors.text3} />
              <Text style={styles.routeHintText}>No live route is available for this pair right now.</Text>
            </View>
          ) : null}
        </Card>

        {!quote && !result ? (
          <Button
            label={isOffline ? 'Offline' : loadingQuote ? 'Loading quote...' : 'Get Quote'}
            loading={loadingQuote}
            disabled={!canQuote || loadingQuote || refreshing || isOffline}
            onPress={handleQuote}
          />
        ) : null}


        {quote && (
          <Card style={styles.quoteCard}>
            <View style={styles.cardHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.panelTitle}>{reviewingSwap ? 'Review Swap' : 'Swap Preview'}</Text>
                <Text style={styles.quoteHeadline}>{quote.amountIn} {quote.fromToken} → {quote.amountOut} {quote.toToken}</Text>
              </View>
            </View>

            <View style={styles.quoteRows}>
              <QuoteRow label="Rate" value={`1 ${quote.fromToken} = ${quote.rate.toLocaleString('en-US', { maximumSignificantDigits: 7 })} ${quote.toToken}`} />
              <QuoteRow label="Minimum received" value={formatUnits(quote.minOutRaw, FX_TOKENS[toSymbol].decimals) + ' ' + toSymbol} />
              {quote.fees.map((fee, i) => (
                <QuoteRow key={i} label={fee.type === 'gas' ? 'Est. network fee' : fee.type[0].toUpperCase() + fee.type.slice(1) + ' fee'}
                  value={fee.amount == null ? 'Unavailable' : fee.amount + ' ' + (fee.token === 'CIRBTC' ? 'cirBTC' : fee.token)} />
              ))}
              <QuoteRow label="Provider" value="Circle · Arc Testnet" />
              <QuoteRow label="Wallet" value={shortenAddress(quote.sender, 6)} />
            </View>

            <Button
              label={isOffline ? 'Offline - Swap Disabled' : reviewingSwap ? (executing ? 'Confirming Swap...' : 'Confirm Swap') : 'Review Swap'}
              loading={executing}
              disabled={isOffline || Boolean(balanceError) || refreshing || executing || loadingQuote}
              onPress={reviewingSwap ? handleExecute : () => setReviewingSwap(true)}
            />
          </Card>
        )}

        {result && (
          <Card style={styles.successCard}>
            <View style={styles.successIconWrap}>
              <Ionicons name={result.amountOut ? 'checkmark-circle' : 'time-outline'} size={34} color={result.amountOut ? Colors.success : Colors.warning} />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.successTitle, !result.amountOut && { color: Colors.warning }]}>
                {result.amountOut ? 'Swap Successful' : 'Check swap status'}
              </Text>
              <Text style={styles.successSub}>{result.amountOut ? result.amountOut + ' ' + result.quote.toToken + ' received.' : 'Output not verified. Check ArcScan before swapping again.'}</Text>
              <Text selectable style={styles.successHash}>{result.txHash}</Text>
              <Button label="View on ArcScan" variant="secondary" onPress={() => void safeOpenTx(result.txHash)} />
              <Button label="Back to Swap" variant="ghost" onPress={resetQuoteState} />
            </View>
          </Card>
        )}

        {error && (
          routeUnavailable ? (
            <Card style={styles.routeUnavailableCard}>
              <View style={styles.routeUnavailableHeader}>
                <View style={styles.routeUnavailableIcon}>
                  <Ionicons name="git-compare-outline" size={18} color={Colors.warning} />
                </View>
                <View style={styles.errorContent}>
                  <Text style={styles.routeUnavailableTitle}>Route unavailable right now</Text>
                  <Text style={styles.routeUnavailableText}>
                    Circle cannot quote {fromSymbol} to {toSymbol} at the moment. No transaction was submitted.
                  </Text>
                </View>
              </View>
              <View style={styles.routeActions}>
                {alternativeToSymbol ? (
                  <TouchableOpacity
                    style={styles.alternativeRouteButton}
                    onPress={() => selectToSymbol(alternativeToSymbol)}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.alternativeRouteText}>Use {alternativeToSymbol}</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity style={styles.reverseRouteButton} onPress={switchSides} activeOpacity={0.82}>
                  <Ionicons name="swap-vertical" size={15} color={Colors.primary} />
                  <Text style={styles.reverseRouteText}>Reverse pair</Text>
                </TouchableOpacity>
              </View>
            </Card>
          ) : (
            <Card style={styles.errorCard}>
              <Ionicons name="alert-circle-outline" size={18} color={Colors.error} />
              <View style={styles.errorContent}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            </Card>
          )
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  content: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: 12,
    paddingBottom: Spacing.xxl,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 },
  headerCenter: { alignItems: 'center', gap: 2 },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontFamily: FontFamily.displaySemiBold, fontSize: 22, color: Colors.text1, letterSpacing: -0.4 },
  headerSub: { color: Colors.text3, fontFamily: FontFamily.body, fontSize: FontSize.xs },
  swapCard: {
    gap: 12,
    backgroundColor: 'rgba(4,41,34,0.88)',
    borderColor: 'rgba(255,255,255,0.08)',
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  panelTitle: { color: Colors.text1, fontFamily: FontFamily.displaySemiBold, fontSize: FontSize.md },
  balanceLine: { color: Colors.text3, fontSize: FontSize.xs, textAlign: 'right', flexShrink: 1 },
  receivePreview: { color: Colors.primary, fontSize: FontSize.sm, fontWeight: '800', flexShrink: 1, textAlign: 'right' },
  inlineWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    padding: 10,
    borderRadius: Radius.md,
    backgroundColor: 'rgba(255,183,77,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,183,77,0.26)',
  },
  inlineWarningText: { flex: 1, color: Colors.warning, fontSize: FontSize.xs, lineHeight: 17 },
  tokenGrid: { flexDirection: 'row', gap: 8, flexWrap: 'nowrap' },
  tokenChip: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 10,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.elevated,
  },
  tokenChipTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%' },
  tokenDot: { width: 7, height: 7, borderRadius: 7 },
  tokenChipText: { color: Colors.text2, fontSize: FontSize.xs, fontWeight: '900', maxWidth: '100%' },
  tokenChipBalance: { color: Colors.text3, fontSize: 9, fontWeight: '700', maxWidth: '100%' },
  switchWrap: { alignItems: 'center', marginVertical: -2, zIndex: 2 },
  switchBtn: {
    width: 44,
    height: 44,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(108,244,213,0.13)',
    borderWidth: 1,
    borderColor: 'rgba(108,244,213,0.36)',
    shadowColor: Colors.primary,
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  routeHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingTop: 2,
  },
  routeHintText: { color: Colors.text3, fontSize: FontSize.xs, flex: 1 },
  quoteCard: { gap: 14, backgroundColor: 'rgba(4,41,34,0.92)', borderColor: 'rgba(108,244,213,0.15)' },
  quoteHeadline: { color: Colors.text2, fontSize: FontSize.sm, fontWeight: '700', marginTop: 4 },
  quoteRows: { gap: 10, paddingTop: 2 },
  quoteRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16 },
  quoteRowLabel: { color: Colors.text2, fontSize: FontSize.sm },
  quoteRowValue: { color: Colors.text1, fontSize: FontSize.sm, fontWeight: '700', flex: 1, textAlign: 'right' },
  successCard: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: Colors.successBg, borderColor: 'rgba(0,232,143,0.3)' },
  successIconWrap: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,232,143,0.14)' },
  successTitle: { color: Colors.success, fontSize: FontSize.md, fontWeight: '700' },
  successSub: { color: Colors.text1, fontSize: FontSize.sm, marginTop: 4 },
  successHash: { color: Colors.text3, fontSize: 11, marginTop: 6 },
  errorCard: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: Colors.errorBg, borderColor: 'rgba(255,77,106,0.28)' },
  errorContent: { flex: 1, gap: 5 },
  errorText: { color: Colors.error, fontSize: FontSize.sm, lineHeight: 20 },
  routeUnavailableCard: {
    gap: 12,
    backgroundColor: 'rgba(255,183,77,0.07)',
    borderColor: 'rgba(255,183,77,0.22)',
  },
  routeUnavailableHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  routeUnavailableIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,183,77,0.12)',
  },
  routeUnavailableTitle: { color: Colors.text1, fontSize: FontSize.sm, fontWeight: '800' },
  routeUnavailableText: { color: Colors.text3, fontSize: FontSize.xs, lineHeight: 18 },
  routeActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  alternativeRouteButton: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: Radius.md,
    backgroundColor: Colors.primary,
  },
  alternativeRouteText: { color: Colors.bg, fontSize: FontSize.xs, fontWeight: '800' },
  reverseRouteButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: Radius.md,
    backgroundColor: 'rgba(108,244,213,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(108,244,213,0.24)',
  },
  reverseRouteText: { color: Colors.primary, fontSize: FontSize.xs, fontWeight: '800' },
});

