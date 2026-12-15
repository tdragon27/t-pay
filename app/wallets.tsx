import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PressScale } from '@/components/ui/PressScale';
import { RecoveryNotice, RecoveryScreen, recoveryStyles as s } from '@/components/wallet/RecoveryUI';
import { Colors } from '@/constants/theme';
import { listWallets, loadRecoveryMetadata, removeActiveWallet, switchWallet, type RecoveryMetadata } from '@/lib/wallet';
import { vaultRole } from '@/lib/vaultPolicy';
import { MAX_WALLETS, type WalletEntry } from '@/lib/walletAccounts';
import { useWalletStore } from '@/store/walletStore';
import { saveAddress } from '@/utils/storage';
import { safeBack } from '@/utils/navigation';

const short = (address: string) => address.slice(0, 8) + '...' + address.slice(-6);
export default function WalletsScreen() {
  const router = useRouter();
  const address = useWalletStore(state => state.address);
  const pair = useWalletStore(state => state.vault);
  const role = vaultRole(pair, address);
  const [entries, setEntries] = useState<WalletEntry[]>([]);
  const [metadata, setMetadata] = useState<RecoveryMetadata | null>(null);
  const [target, setTarget] = useState<WalletEntry>();
  const [removing, setRemoving] = useState(false);
  const [suffix, setSuffix] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const current = entries.find(e => e.address === address);
  const next = entries.find(e => e.address !== address);

  useFocusEffect(useCallback(() => {
    let live = true;
    if (!address || busyRef.current) return;
    setError(''); setEntries([]); setMetadata(null);
    setTarget(undefined); setRemoving(false); setConfirmed(false); setSuffix('');
    void Promise.all([listWallets(), loadRecoveryMetadata()]).then(([list, meta]) => {
      if (!live || list.active !== address || meta?.address !== address) return;
      setEntries(list.entries);
      setMetadata(meta);
    }).catch(() => { if (live) setError('Could not verify your wallets. Unlock or reload T Pay and try again.'); });
    return () => { live = false; };
  }, [address]));

  function back() {
    if (busyRef.current) return;
    if (!target && !removing) { safeBack(router); return; }
    setTarget(undefined); setRemoving(false); setSuffix(''); setConfirmed(false); setError('');
  }
  const canRemove = Boolean(confirmed && address && suffix.toLowerCase() === address.slice(-6).toLowerCase());
  async function apply() {
    if (!address || !current || (removing && role) || busyRef.current || (removing ? !canRemove : !target)) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const selected = removing ? await removeActiveWallet(address) : await switchWallet(target!.address, address);
      await saveAddress(selected).catch(() => undefined);
      router.replace(selected ? '/(tabs)/home' : '/(onboarding)/welcome');
    } catch {
      setError('Wallet change could not be verified. Reload T Pay and check your active address before continuing.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  const detail = metadata?.kind === 'private-key' ? 'Imported key' : metadata?.kind === 'passphrase'
    ? 'Phrase + separate passphrase' : (metadata?.wordCount ?? 0) + ' recovery words';
  return <RecoveryScreen title={removing ? 'Remove wallet?' : target ? 'Switch wallet?' : 'My wallets'}
    onBack={back} busy={busy}>
    {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    {!current && !error && <ActivityIndicator color={Colors.primary} />}
    {current && removing && <>
      <RecoveryNotice warning>Only this wallet will be removed from this device. Without your own backup, access can be lost permanently. This does not move funds.</RecoveryNotice>
      <View style={s.card}>
        <Text style={s.heading}>Wallet {current.id}</Text>
        <Text selectable style={s.address}>{current.address}</Text>
        <Text style={s.body}>{next ? 'Wallet ' + next.id + ' will become active.' : 'This is your last wallet.'}</Text>
        <Input label="Type the last 6 characters of this address" value={suffix} onChangeText={setSuffix}
          autoCapitalize="none" autoCorrect={false} maxLength={6} editable={!busy} />
        <Button variant="secondary" label={confirmed ? 'Backup confirmed' : 'I have my recovery backup'} onPress={() => setConfirmed(!confirmed)} disabled={busy} />
      </View>
      <Button variant="danger" label="Remove this wallet" disabled={!canRemove || !!error} loading={busy} onPress={apply} />
      <Button variant="ghost" label="Cancel" onPress={back} disabled={busy} />
    </>}
    {current && target && <>
      <View style={s.card}>
        <Text style={s.label}>Current · Wallet {current.id}</Text>
        <Text style={s.address}>{short(current.address)}</Text>
        <Text style={[s.label, { color: Colors.primary }]}>Switch to · Wallet {target.id}</Text>
        <Text selectable style={s.address}>{target.address}</Text>
      </View>
      <Text style={s.body}>{vaultRole(pair, target.address) === 'Hold' ? 'Hold can only send to Trade through Vault.' : 'Future payments will use this address.'} Switching does not move any funds.</Text>
      <Button label={'Use Wallet ' + target.id} onPress={apply} loading={busy} disabled={!!error} />
      <Button variant="ghost" label="Cancel" onPress={back} disabled={busy} />
    </>}
    {current && !target && !removing && <>
      <View style={[s.card, { borderColor: Colors.primary }]}>
        <View style={s.row}>
          <Ionicons name="checkmark-circle" size={22} color={Colors.primary} />
          <Text style={s.heading}>Wallet {current.id}</Text>
          <Text style={[s.label, { color: Colors.primary }]}>{role ? role + ' · Active' : 'Active'}</Text>
        </View>
        <Text selectable style={s.address}>{current.address}</Text>
        <Text style={s.caption}>{detail}{current.quick ? ' · Quick test' : ''}</Text>
        <PressScale onPress={() => router.push('/security-backup')} accessibilityRole="button" contentStyle={s.row}>
          <Ionicons name="shield-checkmark-outline" size={19} color={Colors.primary} />
          <Text style={s.body}>{metadata?.verifiedAt ? 'Backup checked' : 'Review recovery backup'}</Text>
          <Ionicons name="chevron-forward" size={16} color={Colors.text2} />
        </PressScale>
      </View>
      <PressScale accessibilityRole="button" accessibilityLabel="T Pay Vault" onPress={() => router.push('/vault')} contentStyle={[s.card, s.row]}>
        <Ionicons name="shield-checkmark-outline" size={24} color={Colors.primary} />
        <View style={{ flex: 1 }}>
          <Text style={s.heading}>T Pay Vault</Text>
          <Text style={s.caption}>{pair ? 'Manage Hold and Trade' : 'Separate savings from trading'}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={Colors.text2} />
      </PressScale>
      {entries.filter(e => e !== current).map(entry =>
        <PressScale key={entry.address} onPress={() => setTarget(entry)} accessibilityRole="button"
          accessibilityLabel={'Switch to Wallet ' + entry.id} contentStyle={[s.card, s.row]}>
          <Ionicons name="wallet-outline" size={24} color={Colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={s.heading}>Wallet {entry.id}{vaultRole(pair, entry.address) ? ' · ' + vaultRole(pair, entry.address) : ''}</Text>
            <Text style={s.caption}>{short(entry.address)}{entry.quick ? ' · Quick test' : ''}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={Colors.text2} />
        </PressScale>)}
      {entries.length < MAX_WALLETS ? <View style={s.stack}>
        <Button label="Create another wallet" onPress={() => router.push('/(onboarding)/create-wallet')} />
        <Button label="Import wallet" variant="secondary" onPress={() => router.push('/(onboarding)/import-wallet')} />
      </View> : <Text style={s.caption}>All {MAX_WALLETS} wallet slots are in use.</Text>}
      {Platform.OS === 'web' && <Text style={s.caption}>Web preview: only quick test wallets survive a reload in this tab. Closing it can lose access. Use test assets only.</Text>}
      {role ? <Text style={s.caption}>Unpair in Vault before removing a paired wallet.</Text> :
        <Button variant="ghost" label="Remove active wallet" onPress={() => setRemoving(true)} />}
    </>}
  </RecoveryScreen>;
}
