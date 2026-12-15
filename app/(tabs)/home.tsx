import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { LinearGradient } from 'expo-linear-gradient';
import { formatUnits } from 'viem';
import { AssetMark } from '@/components/brand/AssetMark';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import { ActivePaymentsSection, LatestActivityPreview } from '@/components/payment/PaymentDashboardSections';
import { MintAction, MintTide } from '@/components/brand/MintGlass';
import { HomePass } from '@/components/group-pass/HomePass';
import { useIsFocused } from '@react-navigation/native';
import { TpayMark } from '@/components/brand/TpayMark';
import { AnimatedBalanceText } from '@/components/ui/AnimatedBalanceText';
import { PressScale } from '@/components/ui/PressScale';
import { Colors, FontFamily, Shadow, Typography } from '@/constants/theme';
import { SUPPORTED_ARC_TESTNET_TOKENS } from '@/constants/tokens';
import { useArcHealth } from '@/hooks/useArcHealth';
import { useBalance } from '@/hooks/useBalance';
import { useCryptoPrices } from '@/hooks/useCryptoPrices';
import { usePaymentDashboard } from '@/hooks/usePaymentDashboard';
import { useTransactions } from '@/hooks/useTransactions';
import { vaultRole } from '@/lib/vaultPolicy';
import { useWalletStore } from '@/store/walletStore';
import { copyWalletAddress } from '@/utils/copyWalletAddress';
import { calculateArcPortfolioValue } from '@/utils/portfolio';

type IconName = keyof typeof Ionicons.glyphMap;

interface HomeAction {
  label: string;
  icon: IconName;
  route: string;
}

const PRIMARY_ACTIONS: HomeAction[] = [
  { label: 'Pay', icon: 'arrow-up-outline', route: '/send' },
  {
    label: 'Request',
    icon: 'arrow-down-outline',
    route: '/smart-qr',
  },
  { label: 'Groups', icon: 'people-outline', route: '/group-pass?view=groups' },
  { label: 'Swap', icon: 'swap-horizontal-outline', route: '/fx' },
];

function HeaderButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <PressScale
      style={styles.headerButton}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View style={styles.headerButtonContent}>
        <Ionicons name={icon} size={25} color={Colors.text1} />
      </View>
    </PressScale>
  );
}

function AssetList({
  balances,
  prices,
  hidden,
}: {
  balances: ReturnType<typeof useWalletStore.getState>['tokenBalances'];
  hidden: boolean;
  prices: Parameters<typeof calculateArcPortfolioValue>[1];
}) {
  return (
    <View style={styles.assetsSection}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Assets</Text>
      </View>
      <LinearGradient colors={['#07372D', '#001F1B', '#052D26']} style={styles.assetList}>
        {SUPPORTED_ARC_TESTNET_TOKENS.map((token, index) => {
          const state = balances[token.symbol];
          const price = prices[token.symbol];
          const quantity = state?.raw == null ? null : Number(formatUnits(state.raw, token.decimals));
          const usd = quantity === 0 ? 0 : quantity != null && price && price > 0 ? quantity * price : null;
          const value = hidden
            ? '••••'
            : usd != null && Number.isFinite(usd)
              ? '$' + usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              : state?.isLoading && state.raw == null
                ? '…'
                : '—';
          return (
            <View key={token.symbol} style={[styles.assetRow, index > 0 && styles.assetRowDivider]}>
              <AssetMark symbol={token.symbol} />
              <View style={styles.assetIdentity}>
                <Text style={styles.assetSymbol}>{token.symbol}</Text>
                <Text style={styles.assetName} numberOfLines={1}>
                  {hidden || quantity == null ? token.displayName : state.formatted}
                </Text>
              </View>
              <Text style={styles.assetValue} numberOfLines={1} adjustsFontSizeToFit>
                {value}
              </Text>
            </View>
          );
        })}
      </LinearGradient>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const focused = useIsFocused();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomTabBarHeight = useBottomTabBarHeight();
  const homeBottomPadding = bottomTabBarHeight + insets.bottom + 16;
  const {
    address,
    vault,
    hideBalance,
    isBalanceLoading,
    setHideBalance,
    tokenBalances,
    transactions,
    usdcBalanceFormatted,
  } = useWalletStore();
  const role = vaultRole(vault, address);
  const { refetch: refetchBalance } = useBalance();
  const {
    btc: btcPrice,
    eurc: eurcPrice,
    usdc: usdcPrice,
    isLoading: pricesLoading,
    isRefreshing: pricesRefreshing,
    error: pricesError,
    source: priceSource,
    updatedAt: pricesUpdatedAt,
    refresh: refreshPrices,
  } = useCryptoPrices();
  const { refetch: refetchTransactions } = useTransactions();
  const { health, isChecking: healthChecking, refresh: refreshHealth } = useArcHealth();
  const dashboard = usePaymentDashboard({
    address,
    transactions,
    activeLimit: 3,
    activityLimit: 3,
  });
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(false);

  const usdcValue = Number(usdcBalanceFormatted.replace(/,/g, '')) || 0;
  const prices = useMemo(
    () => ({
      USDC: usdcPrice?.current_price ?? null,
      EURC: eurcPrice?.current_price ?? null,
      cirBTC: btcPrice?.current_price ?? null,
    }),
    [btcPrice?.current_price, eurcPrice?.current_price, usdcPrice?.current_price],
  );
  const portfolioValue = useMemo(
    () => calculateArcPortfolioValue(tokenBalances, prices),
    [tokenBalances, prices],
  );
  const displayLength =
    (portfolioValue.totalUsd ?? 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).length + 1;
  const amountSize = Math.min(
    52,
    ((Math.min(448, width - 30) - 42) * 1.3) / (hideBalance ? 6 : displayLength),
  );
  const hasKnownBalances = SUPPORTED_ARC_TESTNET_TOKENS.some(
    (token) => tokenBalances[token.symbol]?.raw != null,
  );
  const hasBalanceErrors = SUPPORTED_ARC_TESTNET_TOKENS.some((token) =>
    Boolean(tokenBalances[token.symbol]?.error),
  );
  const showPortfolioLoader =
    portfolioValue.totalUsd === null &&
    ((isBalanceLoading && !hasKnownBalances) || (pricesLoading && hasKnownBalances));
  const networkColor =
    health?.status === 'offline'
      ? Colors.error
      : health?.status === 'degraded'
        ? Colors.warning
        : Colors.success;
  const networkLabel = healthChecking
    ? 'Checking'
    : health?.status === 'offline'
      ? 'Offline'
      : health?.status === 'degraded'
        ? 'Degraded'
        : 'Arc Testnet';
  const balanceTimestamps = SUPPORTED_ARC_TESTNET_TOKENS.map(
    (token) => tokenBalances[token.symbol]?.updatedAt,
  ).filter((value): value is number => typeof value === 'number');
  const portfolioTimestamps = pricesUpdatedAt ? [...balanceTimestamps, pricesUpdatedAt] : balanceTimestamps;
  const balanceUpdatedAt = portfolioTimestamps.length ? Math.min(...portfolioTimestamps) : null;
  const portfolioRefreshing = isBalanceLoading || pricesLoading || pricesRefreshing;
  const balanceSyncLabel = portfolioRefreshing
    ? portfolioValue.totalUsd === null
      ? 'Refreshing'
      : 'Updating'
    : portfolioValue.totalUsd === null
      ? 'Valuation unavailable'
      : priceSource === 'cache' || pricesError || hasBalanceErrors
        ? 'Using cached data'
        : balanceUpdatedAt
          ? null
          : 'Not synced yet';

  const notice = useMemo(() => {
    if (!address) {
      return {
        icon: 'wallet-outline' as const,
        title: 'Wallet setup needed',
        detail: 'Create or import a wallet to start.',
        route: '/(onboarding)/welcome',
      };
    }
    if (health?.status === 'offline') {
      return {
        icon: 'cloud-offline-outline' as const,
        title: 'Using cached data',
        detail: 'Arc RPC is temporarily unavailable.',
        route: '/developer-debug',
      };
    }
    if (usdcValue <= 0) {
      return {
        icon: 'water-outline' as const,
        title: 'Need test assets?',
        detail: 'Open the Arc Testnet faucet.',
        route: '/faucet',
      };
    }
    return null;
  }, [address, health?.status, usdcValue]);

  const refreshAll = useCallback(async () => {
    setManualRefreshing(true);
    try {
      await Promise.all([
        refetchBalance(),
        refreshPrices(),
        refetchTransactions(),
        refreshHealth(),
        dashboard.refresh(),
      ]);
    } finally {
      setManualRefreshing(false);
    }
  }, [dashboard.refresh, refetchBalance, refetchTransactions, refreshHealth, refreshPrices]);

  async function copyAddress() {
    await copyWalletAddress(address);
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollIndicatorInsets={{ bottom: homeBottomPadding }}
        contentContainerStyle={[styles.scroll, { paddingBottom: homeBottomPadding }]}
        refreshControl={
          <RefreshControl
            refreshing={manualRefreshing}
            onRefresh={refreshAll}
            tintColor={Colors.primary}
            colors={[Colors.primary]}
          />
        }
      >
        <View style={styles.contentShell}>
          <View style={styles.header}>
            <TouchableOpacity
              style={styles.accountHeader}
              activeOpacity={0.72}
              onPress={() => router.push('/wallets')}
              accessibilityRole="button"
              accessibilityLabel="Switch or add wallet"
            >
              <TpayMark size={45} />
              <View style={styles.accountCopy}>
                <View style={styles.walletHeading}>
                  <Text style={styles.accountName}>T Pay</Text>
                  <Ionicons name="chevron-down" size={16} color={Colors.primary} />
                </View>
                <View style={styles.accountMeta}>
                  <Text
                    style={[
                      styles.accountMetaText,
                      networkLabel !== 'Arc Testnet' && { color: networkColor },
                    ]}
                    numberOfLines={1}
                  >
                    {address ? address.slice(0, 5) + '...' + address.slice(-4) + ' · ' + networkLabel : networkLabel}
                  </Text>
                </View>
              </View>
            </TouchableOpacity>
            <View style={styles.headerActions}>
              <HeaderButton
                icon="scan-outline"
                label="Scan payment QR"
                onPress={() => router.push('/scan')}
              />
              <HeaderButton icon="copy-outline" label="Copy wallet address" onPress={copyAddress} />
            </View>
          </View>

          <View style={styles.balanceDepth}>
            <View style={styles.balanceCard}>
              <MintTide active={focused} />
              <View style={styles.balanceHeader}>
                <View style={styles.balanceCopy}>
                  <Text style={styles.balanceLabel}>{role ? role + ' balance' : 'Total balance'}</Text>
                </View>
                <TouchableOpacity
                  style={styles.eyeButton}
                  onPress={() => setHideBalance(!hideBalance)}
                  activeOpacity={0.72}
                  accessibilityRole="button"
                  accessibilityLabel={hideBalance ? 'Show balances' : 'Hide balances'}
                >
                  <Ionicons
                    name={hideBalance ? 'eye-off-outline' : 'eye-outline'}
                    size={24}
                    color={Colors.white}
                  />
                </TouchableOpacity>
              </View>
              {showPortfolioLoader ? (
                <ActivityIndicator color={Colors.primary} style={styles.balanceLoader} />
              ) : portfolioValue.totalUsd === null ? (
                <Text style={styles.balanceText}>{'\u2014'}</Text>
              ) : (
                <AnimatedBalanceText
                  value={portfolioValue.totalUsd}
                  hidden={hideBalance}
                  style={[styles.balanceText, { fontSize: amountSize }]}
                />
              )}
              <Text style={styles.balanceSupporting}>Estimated value · USD</Text>
              {balanceSyncLabel && <Text style={styles.balanceStatusText}>{balanceSyncLabel}</Text>}
            </View>
          </View>

          <View style={styles.mainActions}>
            {role === 'Hold' ? <>
              <MintAction label="Receive" icon="arrow-down-outline" onPress={() => router.push('/receive')} />
              <MintAction label="Vault" icon="shield-checkmark-outline" onPress={() => router.push('/vault')} />
              <MintAction label="History" icon="time-outline" onPress={() => router.push('/history')} />
              <MintAction label="Wallets" icon="wallet-outline" onPress={() => router.push('/wallets')} />
            </> : PRIMARY_ACTIONS.map((action) => (
              <MintAction
                key={action.label}
                label={action.label}
                icon={action.icon}
                onPress={() => router.push(action.route as any)}
              />
            ))}
          </View>

          {role && <PressScale accessibilityRole="button" accessibilityLabel="T Pay Vault" onPress={() => router.push('/vault')} contentStyle={styles.vaultLink}>
            <Ionicons name="shield-checkmark-outline" color={Colors.primary} size={21} />
            <Text style={[styles.accountMetaText, { flex: 1 }]}>{role === 'Hold' ? 'Hold protected · Send only to Trade' : 'T Pay Vault · Move assets to Hold'}</Text>
            <Ionicons name="chevron-forward" size={16} color={Colors.text2} />
          </PressScale>}
          {role !== 'Hold' && <HomePass address={address} hidden={hideBalance} />}
          <AssetList balances={tokenBalances} prices={prices} hidden={hideBalance} />

          {notice && !noticeDismissed ? (
            <View style={styles.noticeRow}>
              <PressScale
                style={styles.noticeAction}
                onPress={() => router.push(notice.route as any)}
                accessibilityRole="button"
                accessibilityLabel={`${notice.title}. ${notice.detail}`}
              >
                <View style={styles.noticeContent}>
                  <View style={styles.noticeIcon}>
                    <Ionicons name={notice.icon} size={17} color={Colors.warning} />
                  </View>
                  <View style={styles.noticeCopy}>
                    <Text style={styles.noticeTitle}>{notice.title}</Text>
                    <Text style={styles.noticeDetail}>{notice.detail}</Text>
                  </View>
                </View>
              </PressScale>
              <TouchableOpacity
                style={styles.noticeDismiss}
                onPress={() => setNoticeDismissed(true)}
                accessibilityRole="button"
                accessibilityLabel="Dismiss notice"
              >
                <Ionicons name="close" size={17} color={Colors.text3} />
              </TouchableOpacity>
            </View>
          ) : null}

          {dashboard.activePayments.length > 0 || dashboard.error ? (
            <View style={styles.flowSection}>
              <ActivePaymentsSection
                items={dashboard.activePayments}
                loading={dashboard.isLoading}
                error={dashboard.error}
              />
            </View>
          ) : null}

          <View style={styles.flowSection}>
            <LatestActivityPreview
              items={dashboard.latestActivity}
              loading={dashboard.activityLoading && dashboard.latestActivity.length === 0}
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  scroll: { paddingHorizontal: 15, paddingTop: 10 },
  contentShell: { width: '100%', maxWidth: 448, alignSelf: 'center', gap: 18 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  accountHeader: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 4 },
  accountCopy: { flex: 1 },
  vaultLink: { flexDirection: 'row', gap: 10, alignItems: 'center', minHeight: 48, paddingHorizontal: 14, borderRadius: 16, backgroundColor: Colors.surface },
  walletHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  accountName: { fontFamily: FontFamily.displayBold, color: Colors.text1, fontSize: 25, lineHeight: 28 },
  accountMeta: { flexDirection: 'row', alignItems: 'center' },
  accountMetaText: { fontFamily: FontFamily.body, fontSize: 13, color: Colors.text1, flexShrink: 1 },
  headerActions: { flexDirection: 'row', gap: 6 },
  headerButton: { width: 46, height: 46 },
  headerButtonContent: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  balanceDepth: { ...Shadow.card, borderRadius: 24, backgroundColor: Colors.surface },
  balanceCard: {
    minHeight: 166,
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 24,
    overflow: 'hidden',
    borderColor: '#7BCFBA',
    borderWidth: 1,
  },
  balanceHeader: { flexDirection: 'row', alignItems: 'center' },
  balanceCopy: { flexShrink: 1 },
  balanceLabel: { ...Typography.cardTitle, fontSize: 17, color: Colors.white },
  eyeButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  balanceText: {
    fontFamily: FontFamily.displayBold,
    fontSize: 50,
    letterSpacing: -1.8,
    lineHeight: 60,
    height: 62,
    color: Colors.white,
    width: '100%',
  },
  balanceLoader: { height: 62, alignSelf: 'flex-start' },
  balanceSupporting: { ...Typography.body, color: Colors.text1 },
  balanceStatusText: {
    ...Typography.bodySmall,
    color: Colors.text2,
    position: 'absolute',
    bottom: 4,
    left: 20,
  },
  mainActions: { flexDirection: 'row', marginHorizontal: -4, justifyContent: 'space-between' },
  assetsSection: { gap: 9 },
  sectionHeader: { paddingLeft: 3 },
  sectionTitle: { ...Typography.sectionTitle, fontSize: 22, lineHeight: 27, color: Colors.text1 },
  assetList: { borderRadius: 19, borderColor: '#31685D', borderWidth: 1, paddingHorizontal: 15 },
  assetRow: { minHeight: 57, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 12 },
  assetRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border },
  assetIdentity: { flex: 1, minWidth: 0 },
  assetSymbol: { color: Colors.text1, ...Typography.cardTitle, fontSize: 17 },
  assetName: { color: Colors.text2, ...Typography.bodySmall },
  assetValue: {
    maxWidth: '54%',
    color: Colors.text1,
    ...Typography.cardTitle,
    fontSize: 17,
    textAlign: 'right',
  },
  noticeRow: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  noticeAction: { flex: 1, minHeight: 56, borderRadius: 18 },
  noticeContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 12,
  },
  noticeIcon: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.warningBg,
  },
  noticeCopy: { flex: 1, minWidth: 0 },
  noticeTitle: { color: Colors.text1, ...Typography.cardTitle },
  noticeDetail: { color: Colors.text3, ...Typography.bodySmall, marginTop: 2 },
  noticeDismiss: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flowSection: { alignSelf: 'stretch', minWidth: 0 },
});
