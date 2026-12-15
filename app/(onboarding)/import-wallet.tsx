import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { BrowserWalletNotice, RecoveryNotice, RecoveryScreen, SecretInput, recoveryStyles as s } from '@/components/wallet/RecoveryUI';
import { DERIVATION_PATH } from '@/constants/chains';
import { useSensitiveScreen } from '@/hooks/useSensitiveScreen';
import { deriveFromMnemonic, hasValidAdvancedSecretWords, importFromPrivateKey, loadRecoveryMetadata, normalizeAdvancedSecretWords, saveWalletSecurely, validateMnemonic, WalletSaveUnverifiedError, type WalletInfo } from '@/lib/wallet';
import { matchesExpectedAddress } from '@/utils/recoveryProof';
import { safeBack } from '@/utils/navigation';
import { markOnboardingComplete, saveAddress } from '@/utils/storage';

type PassphraseMode = 'none' | 'tpay' | 'custom';
export default function ImportWalletScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const [mode, setMode] = useState<'phrase' | 'private-key'>('phrase');
  const [passphraseMode, setPassphraseMode] = useState<PassphraseMode>('none');
  const [input, setInput] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [step, setStep] = useState<'input' | 'review'>('input');
  const preview = useRef<WalletInfo | null>(null);
  const [previewAddress, setPreviewAddress] = useState('');
  const [previousAddress, setPreviousAddress] = useState<string | null>(null);
  const [expectedAddress, setExpectedAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const pendingCommit = useRef(false);
  const [saveUnverified, setSaveUnverified] = useState(false);
  const [error, setError] = useState('');
  const privacy = useSensitiveScreen(() => {
    setInput(''); setPassphrase('');
    if (!pendingCommit.current) { preview.current = null; setStep('input'); setPreviewAddress(''); }
  });
  useEffect(() => () => { preview.current = null; }, []);
  useEffect(() => navigation.addListener('beforeRemove', (event: any) => { if (busyRef.current || pendingCommit.current) event.preventDefault(); }), [navigation]);
  function edit() {
    if (busyRef.current || pendingCommit.current) return;
    setInput(''); setPassphrase(''); preview.current = null; setStep('input'); setError('');
  }
  async function prepare() {
    if (busyRef.current) return;
    setError('');
    if (mode === 'phrase' && !validateMnemonic(input)) { setError('Invalid BIP39 phrase. Check the words, order and checksum.'); return; }
    if (mode === 'phrase' && passphraseMode === 'tpay' && !hasValidAdvancedSecretWords(passphrase)) {
      setError('Enter all three T Pay secret words in their original order.'); return;
    }
    if (mode === 'phrase' && passphraseMode === 'custom' && passphrase.length === 0) { setError('Enter your BIP39 passphrase, or select No passphrase.'); return; }
    const ticket = privacy.ticket();
    busyRef.current = true; setBusy(true);
    try {
      const candidate = mode === 'private-key' ? await importFromPrivateKey(input) : await deriveFromMnemonic(input,
        passphraseMode === 'none' ? '' : passphraseMode === 'tpay' ? normalizeAdvancedSecretWords(passphrase) : passphrase);
      const current = await loadRecoveryMetadata();
      if (!privacy.isCurrent(ticket)) return;
      preview.current = candidate;
      setPreviewAddress(candidate.address); setPreviousAddress(current?.address ?? null);
      setInput(''); setPassphrase(''); setStep('review');
    } catch {
      if (privacy.isCurrent(ticket)) setError('Could not preview this wallet. Check your recovery details. If wallet storage is unavailable, do not replace the existing wallet.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  const addressMismatch = Boolean(expectedAddress.trim() && !matchesExpectedAddress(previewAddress, expectedAddress));
  async function confirm() {
    const candidate = preview.current;
    if (busyRef.current || !candidate || addressMismatch) return;
    busyRef.current = true; setBusy(true); setError('');
    pendingCommit.current = true;
    try {
      await saveWalletSecurely(candidate, { expectedCurrentAddress: previousAddress });
      pendingCommit.current = false; setSaveUnverified(false);
      try { await saveAddress(candidate.address); await markOnboardingComplete(); } catch { /* Public cache is rebuilt from the secure record on boot. */ }
      preview.current = null; setInput(''); setPassphrase('');
      busyRef.current = false;
      router.replace('/(tabs)/home');
    } catch (cause) {
      pendingCommit.current = cause instanceof WalletSaveUnverifiedError || saveUnverified;
      setSaveUnverified(pendingCommit.current);
      setError(cause instanceof Error ? cause.message : 'Wallet save could not be verified. Stay here and retry.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  return <RecoveryScreen title={step === 'input' ? 'Restore your wallet' : 'Is this your address?'}
    progress={step === 'input' ? 'Step 1 of 2' : 'Step 2 of 2 / Review before saving'}
    onBack={() => { if (!busyRef.current && !pendingCommit.current) step === 'review' ? edit() : safeBack(router); }} busy={busy || saveUnverified} covered={privacy.covered} onResume={privacy.resume}>
    <BrowserWalletNotice />
    {step === 'input' ? <>
      <Text style={s.body}>{mode === 'phrase' ? 'Enter your 12, 15, 18, 21 or 24-word BIP39 phrase. Your details stay on this device.' : 'Advanced import: enter a 64-character private key. This does not provide a recovery phrase.'}</Text>
      <SecretInput key={`${privacy.privacyRevision}-${mode}`} label={mode === 'phrase' ? 'Recovery phrase' : 'Private key'}
        value={input} onChangeText={(value) => { setInput(value); setError(''); }} multiline={mode === 'phrase'} editable={!busy} />
      {mode === 'phrase' && <View style={s.card}>
        <Text style={s.heading}>Passphrase</Text>
        <Text style={s.body}>Use the same option as when this wallet was created.</Text>
        {(['none', 'tpay', 'custom'] as const).map((option) => <Button key={option} variant={option === passphraseMode ? 'primary' : 'secondary'}
          label={option === 'none' ? 'No passphrase' : option === 'tpay' ? 'T Pay: 3 secret words' : 'Other BIP39 passphrase'} disabled={busy}
          accessibilityState={{ selected: option === passphraseMode }} onPress={() => { setPassphraseMode(option); setPassphrase(''); setError(''); }} />)}
        {passphraseMode !== 'none' && <SecretInput key={`${privacy.privacyRevision}-${passphraseMode}`} label={passphraseMode === 'tpay' ? '3 secret words' : 'Exact BIP39 passphrase'}
          value={passphrase} editable={!busy} onChangeText={(value) => { setPassphrase(value); setError(''); }} />}
        {passphraseMode === 'custom' && <Text style={s.caption}>Uppercase letters and spaces matter. T Pay preserves them and applies BIP39 Unicode normalization only.</Text>}
      </View>}
      <Button label="Preview wallet address" onPress={prepare} loading={busy} disabled={!input.trim()} />
      <Button variant="ghost" label={mode === 'phrase' ? 'Advanced: import private key instead' : 'Use a recovery phrase instead'} disabled={busy}
        onPress={() => { edit(); setMode(mode === 'phrase' ? 'private-key' : 'phrase'); setPassphraseMode('none'); }} />
    </> : <>
      <RecoveryNotice warning>A different passphrase opens a different valid wallet. T Pay cannot detect a typo from the balance. Check the full address before saving.</RecoveryNotice>
      <View style={s.card}>
        <Text style={s.label}>Wallet address</Text>
        <Text selectable style={s.address}>{previewAddress}</Text>
        {mode === 'phrase' && <Text style={s.caption}>Derivation path: {DERIVATION_PATH}</Text>}
        <Text style={s.body}>This preview does not send a transaction or move funds.</Text>
      </View>
      <Input label="Previous public address (optional)" accessibilityLabel="Previous public address (optional)" placeholder="0x..." value={expectedAddress}
        onChangeText={setExpectedAddress} editable={!busy} autoCapitalize="none" autoCorrect={false}
        error={addressMismatch ? 'This address does not match. Edit your recovery details before continuing.' : undefined} />
      {previousAddress && <RecoveryNotice>This adds a wallet without replacing your current key. No assets will move.</RecoveryNotice>}
      <Button label={saveUnverified ? 'Retry and verify this wallet' : previousAddress ? 'Add and switch wallet' : 'Confirm this wallet'} loading={busy} disabled={addressMismatch} onPress={confirm} />
      <Button variant="ghost" label="Edit recovery details" disabled={busy || saveUnverified} onPress={edit} />
    </>}
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </RecoveryScreen>;
}
