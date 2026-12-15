import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { BrowserWalletNotice, RecoveryNotice, RecoveryScreen, SecretInput, recoveryStyles as s } from '@/components/wallet/RecoveryUI';
import { DERIVATION_PATH } from '@/constants/chains';
import { Colors } from '@/constants/theme';
import { useSensitiveScreen } from '@/hooks/useSensitiveScreen';
import { isQuickTestWallet, loadRecoveryMetadata, normalizeAdvancedSecretWords, verifyRecoveryBackup, type RecoveryMetadata } from '@/lib/wallet';
import { ensureCriticalAuth } from '@/services/securityService';
import { safeBack } from '@/utils/navigation';

export default function SecurityBackupScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const [metadata, setMetadata] = useState<RecoveryMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [phrase, setPhrase] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [tpayWords, setTpayWords] = useState(false);
  const [error, setError] = useState('');
  const requestVersion = useRef(0);
  const privacy = useSensitiveScreen(() => { setPhrase(''); setPassphrase(''); setChecking(false); });
  async function hydrate() {
    const version = ++requestVersion.current;
    setLoading(true); setError('');
    try {
      const result = await loadRecoveryMetadata();
      if (version === requestVersion.current) setMetadata(result);
    } catch { if (version === requestVersion.current) setError('Could not read wallet recovery information. Retry without replacing your wallet.'); }
    finally { if (version === requestVersion.current) setLoading(false); }
  }
  useEffect(() => { void hydrate(); return () => { requestVersion.current++; }; }, []);
  useEffect(() => navigation.addListener('beforeRemove', (event: any) => { if (busyRef.current) event.preventDefault(); }), [navigation]);
  async function verify() {
    if (!metadata || busyRef.current) return;
    const ticket = privacy.ticket();
    busyRef.current = true; setBusy(true); setError('');
    try {
      if (!await ensureCriticalAuth()) return;
      if (!privacy.isCurrent(ticket)) return;
      await verifyRecoveryBackup(metadata.address, phrase, tpayWords ? normalizeAdvancedSecretWords(passphrase) : passphrase);
      setPhrase(''); setPassphrase(''); setChecking(false);
      await hydrate();
    } catch { setError('This backup could not be verified for your active address. Check the phrase and exact passphrase; your signing key has not been replaced.'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  return <RecoveryScreen title="Recovery & backup" subtitle="Check that your offline backup restores the wallet you actually use."
    onBack={() => { if (!busyRef.current) safeBack(router); }} busy={busy} covered={privacy.covered} onResume={privacy.resume}>
    {isQuickTestWallet() ? <RecoveryNotice warning>Local test wallet. Closing this tab can lose access. Use test funds only.</RecoveryNotice> : <BrowserWalletNotice />}
    {loading ? <Text style={s.body}>Reading recovery information...</Text> : metadata ? <>
      <View style={s.card}>
        <Text style={s.label}>Current wallet</Text>
        <Text selectable style={s.address}>{metadata.address}</Text>
        <Text style={s.heading}>{metadata.kind === 'private-key' ? 'Private-key wallet' : `${metadata.wordCount}-word phrase${metadata.kind === 'passphrase' ? ' + separate passphrase' : ''}`}</Text>
        <Text style={[s.body, metadata.verifiedAt ? { color: Colors.success } : undefined]}>
          {metadata.verifiedAt ? `Backup checked on ${new Date(metadata.verifiedAt).toLocaleDateString()}` : 'Backup has not been checked for this wallet.'}
        </Text>
        {metadata.kind !== 'private-key' && <Text style={s.caption}>BIP39 / {DERIVATION_PATH}</Text>}
      </View>
      {metadata.needsRecoveryVerification && <RecoveryNotice warning>This older wallet record needs a recovery check before its stored phrase can be shown. The active signing key is unchanged.</RecoveryNotice>}
      {metadata.kind === 'private-key' && <RecoveryNotice warning>No verified recovery phrase is stored for this key. Keep the original private-key backup offline. If you have the original BIP39 phrase, you can verify it below.</RecoveryNotice>}
      {checking ? <View style={s.card}>
        <Text style={s.heading}>Use your offline backup</Text>
        <Text style={s.body}>Re-enter the full phrase and, if used, its separate passphrase. T Pay compares the resulting address locally; it never sends or signs a transaction.</Text>
        <SecretInput key={`phrase-${privacy.privacyRevision}`} label="Recovery phrase from backup" value={phrase} onChangeText={setPhrase} multiline editable={!busy} />
        <Button variant="secondary" label={tpayWords ? 'Passphrase format: T Pay 3 words' : 'Passphrase format: exact BIP39 text'} disabled={busy}
          onPress={() => { setTpayWords(!tpayWords); setPassphrase(''); }} />
        <SecretInput key={`secret-${privacy.privacyRevision}-${tpayWords}`} label={tpayWords ? '3 secret words' : 'BIP39 passphrase (leave empty if none)'} value={passphrase} onChangeText={setPassphrase} editable={!busy} />
        <Text style={s.caption}>For an exact BIP39 passphrase, uppercase letters and spaces are significant.</Text>
        <Button label="Verify this backup" onPress={verify} loading={busy} disabled={!phrase.trim()} />
        <Button label="Cancel check" variant="ghost" disabled={busy} onPress={() => { setPhrase(''); setPassphrase(''); setChecking(false); setError(''); }} />
      </View> : <Button label={metadata.verifiedAt ? 'Check backup again' : 'Check my recovery backup'} onPress={() => { setChecking(true); setError(''); }} />}
      <RecoveryNotice>Changing or adding a passphrase creates a different wallet; it does not upgrade this address. Never discard your old backup after generating new words elsewhere.</RecoveryNotice>
      <RecoveryNotice warning>A backup check is not a security audit. Recovery words cannot protect a leaked private key or an unlocked app. Use test assets only.</RecoveryNotice>
    </> : !error ? <Text style={s.body}>No active wallet was found. Create or import a wallet first.</Text> : null}
    {error ? <><Text accessibilityRole="alert" style={s.error}>{error}</Text>{!checking && <Button label="Retry" variant="secondary" onPress={hydrate} />}</> : null}
  </RecoveryScreen>;
}
