import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { PressScale } from '@/components/ui/PressScale';
import { BrowserWalletNotice, RecoveryNotice, RecoveryScreen, RecoveryWords, SecretInput, recoveryStyles as s } from '@/components/wallet/RecoveryUI';
import { Colors } from '@/constants/theme';
import { useSensitiveScreen } from '@/hooks/useSensitiveScreen';
import { canCreateQuickTestWallet, createQuickTestWallet, isQuickTestWallet, createNewWallet, deriveFromMnemonic, generateAdvancedSecretWords, loadRecoveryMetadata, normalizeAdvancedSecretWords, saveWalletSecurely, WalletSaveUnverifiedError, type WalletInfo } from '@/lib/wallet';
import { useWalletStore } from '@/store/walletStore';
import { chooseRecoveryPositions, matchesRecoveryProof } from '@/utils/recoveryProof';
import { markOnboardingComplete, saveAddress } from '@/utils/storage';
import { safeBack } from '@/utils/navigation';

type Step = 'choose' | 'phrase' | 'verify_phrase' | 'secret' | 'verify_secret' | 'success';
export default function CreateWalletScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const activeAddress = useWalletStore((state) => state.address);
  const quick = canCreateQuickTestWallet();
  const [mode, setMode] = useState<'standard' | 'advanced'>('standard');
  const [step, setStep] = useState<Step>('choose');
  const wallet = useRef<WalletInfo | null>(null);
  const previousAddress = useRef<string | null>(null);
  const busyRef = useRef(false);
  const unverifiedSave = useRef(false);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [phraseReviewed, setPhraseReviewed] = useState(false);
  const [secretReviewed, setSecretReviewed] = useState(false);
  const [positions, setPositions] = useState<number[]>([]);
  const [answers, setAnswers] = useState<string[]>(['', '', '', '']);
  const [secretAnswer, setSecretAnswer] = useState('');
  const [error, setError] = useState('');
  const [savedAddress, setSavedAddress] = useState('');
  const privacy = useSensitiveScreen(() => {
    setVisible(false); setAnswers(['', '', '', '']); setSecretAnswer('');
    if (step === 'secret' || step === 'verify_secret') setStep('verify_phrase');
  });
  useEffect(() => () => { wallet.current = null; }, []);
  useEffect(() => navigation.addListener('beforeRemove', (event: any) => {
    if (busyRef.current || unverifiedSave.current) event.preventDefault();
  }), [navigation]);

  function move(next: Step) { setVisible(false); setError(''); setStep(next); }
  async function quickStart() {
    if (!quick || busyRef.current || step !== 'choose') return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const address = await createQuickTestWallet();
      try { await saveAddress(address); await markOnboardingComplete(); } catch { /* Rebuilt on reload. */ }
      busyRef.current = false;
      router.replace('/(tabs)/home');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open a test wallet. Check browser storage and reload before retrying.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function generate() {
    if (busyRef.current) return;
    const ticket = privacy.ticket();
    busyRef.current = true; setBusy(true); setError('');
    try {
      const current = await loadRecoveryMetadata();
      if (!privacy.isCurrent(ticket)) return;
      if ((current?.address ?? null) !== activeAddress) throw new Error('The active wallet changed. Return to Home before adding a wallet.');
      previousAddress.current = current?.address ?? null;
      const generated = await createNewWallet(mode === 'advanced' ? generateAdvancedSecretWords() : '');
      if (!privacy.isCurrent(ticket)) return;
      wallet.current = generated;
      setPhraseReviewed(false); setSecretReviewed(false);
      setPositions(chooseRecoveryPositions(24));
      setAnswers(['', '', '', '']); setSecretAnswer(''); move('phrase');
    } catch (cause) {
      if (privacy.isCurrent(ticket)) setError(cause instanceof Error ? cause.message : 'Could not create a wallet. Please retry.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function save() {
    if (busyRef.current || !wallet.current) return;
    const proof = { positions, answers, passphrase: mode === 'advanced' ? normalizeAdvancedSecretWords(secretAnswer) : '' };
    if (!matchesRecoveryProof(wallet.current.mnemonic!, proof)) { move('verify_phrase'); setError('Check the four words from your offline backup.'); return; }
    if (proof.passphrase !== (wallet.current.recoveryPassphrase ?? '')) { setError('The three secret words do not match. Check their spelling and order.'); return; }
    busyRef.current = true; setBusy(true); setError('');
    const address = wallet.current.address;
    try {
      await saveWalletSecurely(wallet.current, { proof, expectedCurrentAddress: previousAddress.current });
      unverifiedSave.current = false;
      // The secure record is authoritative; a public-cache failure must not imply
      // that a different key should be generated or the committed wallet discarded.
      try { await saveAddress(address); await markOnboardingComplete(); } catch { /* Rebuilt from the secure key on next boot. */ }
      setSavedAddress(address); wallet.current = null;
      setAnswers(['', '', '', '']); setSecretAnswer(''); setVisible(false); setStep('success');
    } catch (cause) {
      if (cause instanceof WalletSaveUnverifiedError) unverifiedSave.current = true;
      setError(cause instanceof Error ? cause.message : 'Wallet save could not be verified. Stay here and retry.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function regenerateSecretWords() {
    if (busyRef.current || unverifiedSave.current || !wallet.current?.mnemonic) return;
    const ticket = privacy.ticket();
    busyRef.current = true; setBusy(true); setError('');
    try {
      const replacement = await deriveFromMnemonic(wallet.current.mnemonic, generateAdvancedSecretWords());
      if (!privacy.isCurrent(ticket)) return;
      wallet.current = replacement;
      setSecretAnswer(''); setVisible(false); setSecretReviewed(false);
    } catch { setError('Could not generate new secret words. Your current recovery details are unchanged.'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  function verifyPhrase() {
    if (!wallet.current || !matchesRecoveryProof(wallet.current.mnemonic!, { positions, answers })) {
      setError('These words do not match. Check the requested positions in your backup.'); return;
    }
    if (mode === 'advanced') move('secret'); else void save();
  }
  function back() {
    if (busyRef.current || unverifiedSave.current) return;
    if (step === 'success') { finish(); return; }
    if (step === 'choose') { safeBack(router); return; }
    if (step === 'phrase') { wallet.current = null; setAnswers(['', '', '', '']); setSecretAnswer(''); move('choose'); return; }
    move(step === 'verify_phrase' ? 'phrase' : step === 'secret' ? 'verify_phrase' : 'secret');
  }
  function finish() {
    router.replace('/(tabs)/home');
  }
  const titles: Record<Step, string> = {
    choose: 'Your wallet. Your recovery.', phrase: 'Write down your 24 words', verify_phrase: 'Check your backup',
    secret: 'Keep these 3 words separate', verify_secret: 'Check your secret words', success: 'Your wallet is ready',
  };
  const stepNumber = ['choose', 'phrase', 'verify_phrase', 'secret', 'verify_secret'].indexOf(step) + 1;
  return <RecoveryScreen title={titles[step]} progress={step === 'success' ? 'Backup checked' : `Step ${stepNumber} of ${mode === 'advanced' ? 5 : 3}`}
    onBack={back} busy={busy || unverifiedSave.current} covered={privacy.covered} onResume={privacy.resume}>
    {quick && step === 'choose' ? <View style={s.card}>
      <Text style={s.heading}>Quick test · Arc Testnet</Text>
      <Text style={s.body}>Skip the backup check. Reload this tab to keep testing. Closing it can lose access. Use test funds only.</Text>
      <Button label="Create test wallet" loading={busy} onPress={quickStart} />
    </View> : isQuickTestWallet() ? <RecoveryNotice warning>Keep this tab open. Back up this test wallet before closing this tab.</RecoveryNotice> : <BrowserWalletNotice />}
    {step === 'choose' && <>
      <Text style={s.body}>{quick ? 'Or create a wallet with a backup check. These wallets reset on reload.' : 'Choose how you will recover your wallet. Both options use a standard 24-word BIP39 phrase.'}</Text>
      {(['standard', 'advanced'] as const).map((option) => <PressScale key={option} onPress={() => setMode(option)} disabled={busy}
        accessibilityRole="radio" accessibilityState={{ checked: mode === option }} accessibilityLabel={option === 'standard' ? 'Standard wallet' : 'Advanced wallet'}
        contentStyle={[s.card, mode === option && { borderColor: Colors.primary, borderWidth: 1 }]}>
        <Text style={s.heading}>{option === 'standard' ? 'Standard' : 'Advanced'}</Text>
        <Text style={s.body}>{option === 'standard' ? '24 recovery words. Recommended for a simpler backup.' : '24 recovery words + a separate 3-word passphrase. Losing either backup means losing access.'}</Text>
      </PressScale>)}
      {activeAddress && <RecoveryNotice>This adds a separate wallet and switches to it. Your existing wallet stays available.</RecoveryNotice>}
      <Button label="Create recovery phrase" variant={quick ? 'secondary' : 'primary'} onPress={generate} loading={busy} />
    </>}
    {step === 'phrase' && <>
      <RecoveryNotice warning>Write every word in order, offline. Do not photograph, share or upload your recovery phrase. T Pay cannot recover a lost backup.</RecoveryNotice>
      <RecoveryWords words={wallet.current?.mnemonic?.split(' ') ?? []} visible={visible} />
      <Button variant="secondary" label={visible ? 'Hide recovery phrase' : 'Reveal recovery phrase'} onPress={() => { setVisible(!visible); setPhraseReviewed(true); }} />
      <Button label="Check my backup" disabled={!phraseReviewed} onPress={() => { setAnswers(['', '', '', '']); move('verify_phrase'); }} />
      <Text style={s.caption}>Clipboard export is disabled. Next, you will enter four words from your offline copy.</Text>
    </>}
    {step === 'verify_phrase' && <>
      <Text style={s.body}>Enter the requested words from your offline copy. This check stays on your device.</Text>
      {positions.map((position, index) => <SecretInput key={`${privacy.privacyRevision}-${position}`} label={`Word ${position + 1}`}
        value={answers[index]} editable={!busy} onChangeText={(value) => { setAnswers((current) => current.map((answer, i) => i === index ? value : answer)); setError(''); }} />)}
      <Button label={mode === 'advanced' ? 'Continue to secret words' : 'Verify backup and save'} loading={busy} disabled={answers.some((answer) => !answer.trim())} onPress={verifyPhrase} />
      <Button variant="ghost" label="Review recovery phrase" disabled={busy} onPress={() => move('phrase')} />
    </>}
    {step === 'secret' && <>
      <RecoveryNotice warning>These three words form a separate BIP39 passphrase, not words 25-27 of your recovery phrase. Keep them apart from your 24-word backup. T Pay will not store this passphrase.</RecoveryNotice>
      <RecoveryWords words={wallet.current?.recoveryPassphrase?.split(' ') ?? []} visible={visible} />
      <Button variant="secondary" label={visible ? 'Hide secret words' : 'Reveal secret words'} disabled={busy} onPress={() => { setVisible(!visible); setSecretReviewed(true); }} />
      <Text style={s.body}>Changing these words changes the wallet address. They cannot protect a leaked private key or an unlocked app.</Text>
      <Button variant="ghost" label="Generate new secret words" disabled={busy || unverifiedSave.current} onPress={regenerateSecretWords} />
      <Button label="Check my secret words" disabled={!secretReviewed || busy} onPress={() => { setSecretAnswer(''); move('verify_secret'); }} />
    </>}
    {step === 'verify_secret' && <>
      <Text style={s.body}>Enter all three secret words in order from your separate offline backup.</Text>
      <SecretInput key={privacy.privacyRevision} label="3 secret words" value={secretAnswer} editable={!busy} onChangeText={(value) => { setSecretAnswer(value); setError(''); }} />
      <Button label="Verify backup and save" disabled={!secretAnswer.trim()} loading={busy} onPress={save} />
      <Button variant="ghost" label="Review secret words" disabled={busy} onPress={() => move('secret')} />
    </>}
    {step === 'success' && <>
      <View style={s.card}>
        <Text style={[s.heading, { color: Colors.success }]}>Backup check passed</Text>
        <Text style={s.body}>Your key was saved and read back successfully. Keep your offline backup safe.</Text>
        <Text selectable style={s.address}>{savedAddress}</Text>
      </View>
      <Button label="Open my wallet" onPress={finish} />
    </>}
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </RecoveryScreen>;
}
