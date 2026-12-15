import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { formatUnits, type Address } from 'viem';
import { AssetMark } from '@/components/brand/AssetMark';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PressScale } from '@/components/ui/PressScale';
import { RecoveryNotice, RecoveryScreen, recoveryStyles as s } from '@/components/wallet/RecoveryUI';
import { VaultSetup, WalletIdentity } from '@/components/wallet/VaultSetup';
import { Colors } from '@/constants/theme';
import { getArcTestnetToken, SUPPORTED_ARC_TESTNET_TOKENS, type SupportedArcTokenSymbol } from '@/constants/tokens';
import { useBalance } from '@/hooks/useBalance';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useSend, type SendResult } from '@/hooks/useSend';
import { readArcTokenBalancesBatch } from '@/lib/viemClient';
import { listWallets, pairVault, switchWallet, unpairVault } from '@/lib/wallet';
import type { WalletEntry } from '@/lib/walletAccounts';
import { reviewVaultTransfer, vaultAmount, vaultRole, VAULT_FEE_CAP, type VaultPair, type VaultTransfer } from '@/lib/vaultPolicy';
import { useWalletStore } from '@/store/walletStore';
import { shortenAddress, shortenHash } from '@/utils/format';
import { safeBack } from '@/utils/navigation';
import { safeOpenTx } from '@/utils/safeOpenUrl';
import { saveAddress } from '@/utils/storage';

const feeCap = formatUnits(VAULT_FEE_CAP, 18) + ' USDC';
const failed = 'Could not verify the wallet list. Check the active wallet and retry.';

export default function VaultScreen() {
  const router = useRouter();
  const address = useWalletStore(state => state.address);
  const pair = useWalletStore(state => state.vault);
  const [entries, setEntries] = useState<WalletEntry[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const back = () => safeBack(router, '/wallets');
  useFocusEffect(useCallback(() => {
    let live = true;
    setError(''); setEntries(undefined);
    void listWallets().then(result => {
      if (!live) return;
      if (result.active !== address || result.vault?.hold !== pair?.hold || result.vault?.trade !== pair?.trade) {
        setError(failed);
      } else setEntries(result.entries);
    }).catch(() => { if (live) setError(failed); });
    return () => { live = false; };
  }, [address, pair?.hold, pair?.trade, attempt]));

  if (!address || !entries) return <RecoveryScreen title="T Pay Vault" onBack={back}>
    {error ? <>
      <Text style={s.error}>{error}</Text>
      <Button label="Retry" onPress={() => setAttempt(n => n + 1)} />
    </> : <ActivityIndicator color={Colors.primary} />}
  </RecoveryScreen>;
  if (!pair) return <VaultSetup active={address} entries={entries} busy={busy} error={error} onBack={back}
    onPair={selection => {
      if (busy) return;
      setBusy(true);
      void pairVault(selection, address).catch(() => setError('Could not verify the pairing. Reload T Pay before trying again.'))
        .finally(() => setBusy(false));
    }} />;
  return <VaultDashboard key={address} active={address} pair={pair} onBack={back} />;
}

function VaultDashboard({ active, pair, onBack }: { active: Address; pair: VaultPair; onBack: () => void }) {
  const router = useRouter();
  const navigation = useNavigation();
  const { isOffline } = useNetworkStatus();
  const { tokenBalances, refetch } = useBalance();
  const hidden = useWalletStore(state => state.hideBalance);
  const { sendToken, status, txHash } = useSend();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'main' | 'review' | 'unpair' | 'switch' | 'receipt'>('main');
  const [suffix, setSuffix] = useState('');
  const [target, setTarget] = useState<Address>();
  const [review, setReview] = useState<VaultTransfer>();
  const [receipt, setReceipt] = useState<SendResult>();
  const [symbol, setSymbol] = useState<SupportedArcTokenSymbol>('USDC');
  const [text, setText] = useState('');
  const [other, setOther] = useState<Record<string, bigint>>({});
  const [refresh, setRefresh] = useState(0);
  const role = vaultRole(pair, active);
  const otherAddress = role === 'Hold' ? pair.trade : pair.hold;
  const destination = role === 'Hold' ? 'Trade' : 'Hold';
  const token = getArcTestnetToken(symbol);
  const balance = tokenBalances[symbol];
  const amount = vaultAmount(text, token.decimals);
  const problem = isOffline ? 'Offline. Reconnect to transfer assets.' :
    balance.error ? 'Balance unavailable. Refresh before transferring.' :
    balance.raw == null ? 'Checking balance...' :
    !text.trim() ? '' : !amount ? 'Enter a positive amount with up to ' + token.decimals + ' decimals.' :
    amount > balance.raw ? 'Insufficient ' + symbol + ' in ' + role + '.' :
    tokenBalances.USDC.raw === 0n ? 'You need USDC for the network fee.' : '';

  useFocusEffect(useCallback(() => {
    let live = true;
    setOther({});
    if (!isOffline && role) {
      void readArcTokenBalancesBatch(otherAddress, SUPPORTED_ARC_TESTNET_TOKENS).then(result => {
        if (live) setOther(result.balances);
      }).catch(() => { /* Missing values stay unavailable, never zero. */ });
    }
    const unsubscribe = navigation.addListener('beforeRemove', event => {
      if (lock.current) event.preventDefault();
    });
    return () => { live = false; unsubscribe(); };
  }, [isOffline, navigation, otherAddress, refresh, role]));

  function back() {
    if (lock.current) return;
    if (step === 'main') { onBack(); return; }
    if (step === 'receipt') { setText(''); setRefresh(n => n + 1); }
    setStep('main'); setReview(undefined); setTarget(undefined); setSuffix(''); setError('');
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError('');
    try { await action(); }
    catch { setError('Could not verify this action. Check your wallet and Activity before trying again.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function transfer() {
    if (!review || isOffline || problem || review.from !== active || review.amount !== amount || review.symbol !== symbol) return;
    const result = await sendToken(review.to, formatUnits(review.amount, token.decimals), { tokenSymbol: symbol, vaultMove: review });
    setReceipt(result);
    setStep('receipt');
    if (result.status === 'success') void refetch();
  }

  const title = step === 'switch' ? 'Switch wallet?' : step === 'unpair' ? 'Unpair Vault?' :
    step === 'review' ? 'Review transfer' : step === 'receipt' ? 'Vault transfer' : 'T Pay Vault';
  return <RecoveryScreen title={title} onBack={back} busy={busy}>
    {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    {step === 'main' && <>
      <View style={s.card}>
        {(['Hold', 'Trade'] as const).map(label => {
          const address = label === 'Hold' ? pair.hold : pair.trade;
          const current = address === active;
          const raw = current ? balance.raw : role ? other[symbol] : null;
          return <View key={label} style={s.stack}>
            <View style={s.row}>
              <Ionicons name={label === 'Hold' ? 'shield-checkmark-outline' : 'swap-horizontal'} size={23} color={Colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={s.heading}>{label}{current ? ' · Active' : ''}</Text>
                <Text selectable style={s.caption}>{shortenAddress(address, 6)}</Text>
              </View>
              {!current && <Button variant="secondary" fullWidth={false} label="Switch" accessibilityLabel={'Switch to ' + label}
                onPress={() => { setTarget(address); setStep('switch'); }} />}
            </View>
            {role && <Text style={s.address}>{hidden ? '••••' : raw == null || (current && balance.error) || isOffline ? 'Unavailable' : formatUnits(raw, token.decimals)} {symbol}</Text>}
          </View>;
        })}
        <Text style={s.caption}>Hold can send only to Trade through this Vault. Trade can pay, swap and send assets back to Hold.</Text>
      </View>
      {!role ? <RecoveryNotice>Switch to one of the paired wallets to view balances or move assets.</RecoveryNotice> : <>
        <View style={s.row}>
          {SUPPORTED_ARC_TESTNET_TOKENS.map(t =>
            <PressScale key={t.symbol} style={{ flex: 1 }} accessibilityRole="radio" accessibilityLabel={t.symbol}
              accessibilityState={{ checked: symbol === t.symbol }} onPress={() => { setSymbol(t.symbol); setText(''); }}
              contentStyle={[s.card, { alignItems: 'center', padding: 8, gap: 4 }, symbol === t.symbol && { borderColor: Colors.primary, borderWidth: 1 }]}>
              <AssetMark symbol={t.symbol} />
              <Text style={s.label}>{t.symbol}</Text>
            </PressScale>)}
        </View>
        <Input label={'Amount (' + symbol + ')'} accessibilityLabel="Transfer amount" keyboardType="decimal-pad"
          placeholder="0.00" value={text} onChangeText={setText} maxLength={80} error={problem || undefined} />
        <Button label={'Review ' + role + ' to ' + destination} disabled={!!problem || !amount}
          onPress={() => { setReview(reviewVaultTransfer(pair, active, symbol, text)); setStep('review'); }} />
        <Button variant="ghost" label="Refresh balances" onPress={() => { void refetch(); setRefresh(n => n + 1); }} />
      </>}
      {role === 'Hold' ? <Button variant="ghost" label="Unpair Vault" onPress={() => setStep('unpair')} /> :
        <Text style={s.caption}>Switch to Hold to manage pairing. This is a local rule, not cold storage.</Text>}
    </>}
    {step === 'switch' && target && <>
      <WalletIdentity role="Current wallet" address={active} />
      <WalletIdentity role={'Switch to ' + vaultRole(pair, target)} address={target} />
      <RecoveryNotice>Switching does not move funds. You will stay in Vault.</RecoveryNotice>
      <Button label={'Use ' + vaultRole(pair, target)} loading={busy} onPress={() => run(async () => {
        await switchWallet(target, active);
        await saveAddress(target).catch(() => undefined);
      })} />
    </>}
    {step === 'unpair' && <>
      <RecoveryNotice warning>Unpairing removes Hold signing restrictions. Both wallets stay on this device. No funds will move.</RecoveryNotice>
      <WalletIdentity role="Hold" address={pair.hold} />
      <Input label="Type the last 6 characters of the Hold address" value={suffix} onChangeText={setSuffix}
        autoCapitalize="none" autoCorrect={false} maxLength={6} editable={!busy} />
      <Button variant="danger" label="Remove Vault protection" loading={busy}
        disabled={suffix.toLowerCase() !== pair.hold.slice(-6).toLowerCase()}
        onPress={() => run(async () => {
          await unpairVault(pair, active, suffix);
          lock.current = false;
          router.replace('/wallets');
        })} />
    </>}
    {step === 'review' && review && <>
      <View style={s.card}>
        <Text style={s.title}>{formatUnits(review.amount, token.decimals)} {review.symbol}</Text>
        <WalletIdentity role={'From · ' + role} address={review.from} />
        <WalletIdentity role={'To · ' + destination} address={review.to} />
        <WalletIdentity role="Token contract" address={token.contractAddress} />
        <Text style={s.body}>Arc Testnet · Network fee up to {feeCap}</Text>
      </View>
      <RecoveryNotice>This sends test assets onchain. The destination is locked to your paired wallet.</RecoveryNotice>
      {!!problem && <Text style={s.error}>{problem}</Text>}
      {busy && <Text accessibilityLiveRegion="polite" style={s.body}>{status === 'confirming' ? 'Waiting for Arc confirmation...' : 'Checking and submitting transfer...'}</Text>}
      {busy && txHash && <Text selectable style={s.address}>{txHash}</Text>}
      <Button label={'Confirm transfer to ' + destination} disabled={!!problem || !!error} loading={busy} onPress={() => run(transfer)} />
    </>}
    {step === 'receipt' && receipt && review && <>
      <View style={s.card}>
        <Text style={s.heading}>{receipt.status === 'success' ? 'Transfer confirmed' : receipt.status === 'pending' ? 'Confirmation pending' : 'Transfer not confirmed'}</Text>
        <Text style={s.body}>{formatUnits(review.amount, token.decimals)} {review.symbol} · {role} to {destination}</Text>
        {!!receipt.error && <Text style={s.body}>{receipt.error}</Text>}
        {!!receipt.txHash && <Button label={'ArcScan · ' + shortenHash(receipt.txHash)} variant="secondary" onPress={() => void safeOpenTx(receipt.txHash)} />}
      </View>
      <Button label="Back to Vault" onPress={back} />
    </>}
    {step !== 'main' && step !== 'receipt' && <Button variant="ghost" label="Cancel" disabled={busy} onPress={back} />}
  </RecoveryScreen>;
}
