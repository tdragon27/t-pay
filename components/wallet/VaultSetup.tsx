import React, { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { Address } from 'viem';
import { Button } from '@/components/ui/Button';
import { PressScale } from '@/components/ui/PressScale';
import { Colors } from '@/constants/theme';
import type { WalletEntry } from '@/lib/walletAccounts';
import type { VaultPair } from '@/lib/vaultPolicy';
import { shortenAddress } from '@/utils/format';
import { RecoveryNotice, RecoveryScreen, recoveryStyles as s } from './RecoveryUI';

export function WalletIdentity({ role, address }: { role: string; address: Address }) {
  return <View style={{ gap: 6 }}>
    <Text style={s.label}>{role}</Text>
    <Text selectable style={s.address}>{address}</Text>
  </View>;
}

export function VaultSetup({ entries, active, onBack, onPair, busy, error }: {
  entries: WalletEntry[];
  active: Address;
  onBack: () => void;
  onPair: (pair: VaultPair) => void;
  busy: boolean;
  error: string;
}) {
  const router = useRouter();
  const [hold, setHold] = useState<WalletEntry>();
  const [trade, setTrade] = useState<WalletEntry>();
  const review = Boolean(hold && trade);
  const hasPair = entries.some(a => entries.some(b => a !== b && a.quick === b.quick));
  function back() {
    if (busy) return;
    if (trade) setTrade(undefined);
    else if (hold) setHold(undefined);
    else onBack();
  }
  return <RecoveryScreen title={!hasPair ? 'T Pay Vault' : review ? 'Review your Vault' : hold ? 'Choose Trade' : 'Choose Hold'}
    progress={hasPair ? (review ? '3 of 3' : hold ? '2 of 3' : '1 of 3') : undefined} onBack={back} busy={busy}>
    {!hasPair ? <>
      <View style={s.card}>
        <Ionicons name="shield-checkmark-outline" color={Colors.primary} size={32} />
        <Text style={s.heading}>Two wallets, two jobs</Text>
        <Text style={s.body}>Hold receives assets and can send only to your paired Trade wallet in T Pay. Use Trade for swaps, payments and apps.</Text>
        <Text style={s.body}>Add a second wallet with a separate backup. Then return to My wallets to pair them.</Text>
      </View>
      {entries.length > 1 && <RecoveryNotice warning>Quick test and temporary web wallets cannot be paired. Choose two of the same type.</RecoveryNotice>}
      <Button label="Create another wallet" onPress={() => router.push('/(onboarding)/create-wallet')} />
      <Button label="Import wallet" variant="secondary" onPress={() => router.push('/(onboarding)/import-wallet')} />
    </> : hold && trade ? <>
      <View style={s.card}>
        <WalletIdentity role={'Hold · Wallet ' + hold.id} address={hold.address} />
        <WalletIdentity role={'Trade · Wallet ' + trade.id} address={trade.address} />
      </View>
      <Text style={s.body}>Hold can receive assets. It can only send to Trade through Vault. Payments, approvals and swaps stay on Trade.</Text>
      <RecoveryNotice warning>This rule applies only in this T Pay installation. It does not revoke existing approvals or prevent use of the same key elsewhere. Use separate backups.</RecoveryNotice>
      {Platform.OS === 'web' && <Text style={s.caption}>{hold.quick ? 'Quick test only. Closing this tab can lose both wallets.' : 'Temporary web wallets: reloading clears both wallets and their pairing.'}</Text>}
      <Text style={s.caption}>No funds move, no fee is charged and the active wallet stays the same.</Text>
      <Button label="Pair these wallets" loading={busy} onPress={() => onPair({ hold: hold.address, trade: trade.address })} />
      <Button label="Change selection" variant="ghost" disabled={busy} onPress={back} />
    </> : <>
      <Text style={s.body}>{hold ? 'Select a separate wallet for payments, swaps and app connections.' : 'Pick a wallet for savings. Prefer a fresh wallet with no prior approvals.'}</Text>
      {hold && <WalletIdentity role={'Hold · Wallet ' + hold.id} address={hold.address} />}
      {entries.filter(entry => entry !== hold && (hold ? entry.quick === hold.quick :
        entries.some(other => other !== entry && entry.quick === other.quick))).map(entry =>
        <PressScale key={entry.address} accessibilityRole="button"
          accessibilityLabel={'Choose Wallet ' + entry.id + ' for ' + (hold ? 'Trade' : 'Hold')}
          onPress={() => hold ? setTrade(entry) : setHold(entry)} contentStyle={[s.card, s.row]}>
          <Ionicons name="wallet-outline" color={Colors.primary} size={24} />
          <View style={{ flex: 1 }}>
            <Text style={s.heading}>Wallet {entry.id}{active === entry.address ? ' · Active' : ''}</Text>
            <Text style={s.caption}>{shortenAddress(entry.address, 7)}{entry.quick ? ' · Quick test' : ''}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={Colors.text2} />
        </PressScale>)}
    </>}
    {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
  </RecoveryScreen>;
}
