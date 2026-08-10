// app/(onboarding)/create-wallet.tsx
// -----------------------------------------------------------------------------
// Creates a new HD wallet: generates a 24-word mnemonic, shows it for backup,
// then persists securely and navigates to the app.
//
// Upgrades over v1:
//   - 'saving'  step  ? spinner while saving to SecureStore
//   - 'success' step  ? animated checkmark + auto-redirect after 2.5 s
//   - Errors shown via Toast (not Alert), with a loading guard on the CTA
//   - Confirm button shows ActivityIndicator while saving
// -----------------------------------------------------------------------------

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { safeBack } from '@/utils/navigation';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Toast from 'react-native-toast-message';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withDelay,
} from 'react-native-reanimated';

import {
  createNewWallet,
  deriveFromMnemonic,
  generateAdvancedSecretWords,
  importFromPrivateKey,
  loadPrivateKey,
  saveWalletSecurely,
  usesEphemeralBrowserWallet,
  type WalletInfo,
} from '@/lib/wallet';
import { saveAddress, markOnboardingComplete } from '@/utils/storage';
import { useWalletStore } from '@/store/walletStore';
import { FontFamily, Layout, Typography } from '@/constants/theme';

// --- Types --------------------------------------------------------------------

type Step = 'choose_security' | 'generating' | 'show_phrase' | 'saving' | 'success';
type WalletMode = 'basic' | 'advanced';

// --- Success Screen -----------------------------------------------------------

interface SuccessScreenProps {
  address: string;
  onContinue: () => void;
  browserSessionOnly: boolean;
}

function SuccessScreen({ address, onContinue, browserSessionOnly }: SuccessScreenProps) {
  // Checkmark circle animation
  const ringScale    = useSharedValue(0);
  const ringOpacity  = useSharedValue(0);
  const iconScale    = useSharedValue(0);
  const textOpacity  = useSharedValue(0);
  const btnOpacity   = useSharedValue(0);

  useEffect(() => {    // 1. Ring scales in
    ringOpacity.value = withTiming(1, { duration: 200 });
    ringScale.value   = withSpring(1, { damping: 14, stiffness: 120 });
    // 2. Icon bounces in
    iconScale.value   = withDelay(180, withSpring(1, { damping: 12, stiffness: 140 }));
    // 3. Text fades in
    textOpacity.value = withDelay(380, withTiming(1, { duration: 400 }));
    // 4. Button fades in
    btnOpacity.value  = withDelay(600, withTiming(1, { duration: 350 }));
  }, []);

  const ringStyle = useAnimatedStyle(() => ({
    opacity:   ringOpacity.value,
    transform: [{ scale: ringScale.value }],
  }));
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: iconScale.value }],
  }));
  const textStyle = useAnimatedStyle(() => ({ opacity: textOpacity.value }));
  const btnStyle  = useAnimatedStyle(() => ({ opacity: btnOpacity.value }));

  const shortAddr = address
    ? `${address.slice(0, 10)}...${address.slice(-8)}`
    : '';

  return (
    <View style={styles.successContainer}>
      {/* Animated checkmark circle */}
      <Animated.View style={[styles.successRingWrap, ringStyle]}>
        <LinearGradient
          colors={['#00E88F', '#00B872']}
          style={styles.successRing}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          <Animated.View style={iconStyle}>
            <Ionicons name="checkmark" size={54} color="#FFFFFF" />
          </Animated.View>
        </LinearGradient>
        {/* Outer glow ring */}
        <View style={styles.successGlowRing} />
      </Animated.View>

      {/* Text content */}
      <Animated.View style={[styles.successTextWrap, textStyle]}>
        <Text style={styles.successTitle}>Wallet Created!</Text>
        <Text style={styles.successSub}>
          {browserSessionOnly
            ? 'Your temporary browser wallet is ready for this tab.'
            : 'Your self-custodial T Pay wallet is ready.'}
        </Text>

        {/* Address pill */}
        <View style={styles.successAddressPill}>
          <Text style={styles.successAddressLabel}>Wallet address</Text>
          <Text style={styles.successAddressValue}>{shortAddr}</Text>
        </View>

        <Text style={styles.successHint}>
          Redirecting to your dashboard in a moment...
        </Text>
      </Animated.View>

      {/* Manual CTA (in case auto-redirect is slow) */}
      <Animated.View style={[styles.successBtnWrap, btnStyle]}>
        <TouchableOpacity
          style={styles.successBtn}
          onPress={onContinue}
          activeOpacity={0.85}
          hitSlop={{ top: 8, bottom: 8 }}
        >
          <LinearGradient
            colors={['#00D4FF', '#0066FF']}
            style={styles.successBtnGrad}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
          >
            <Text style={styles.successBtnText}>Go to Dashboard →</Text>
          </LinearGradient>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

// --- Main Screen --------------------------------------------------------------

export default function CreateWalletScreen() {
  const router    = useRouter();
  const { setAddress } = useWalletStore();

  const [step, setStep]                     = useState<Step>('choose_security');
  const [walletMode, setWalletMode]         = useState<WalletMode>('basic');
  const [mnemonic, setMnemonic]             = useState<string[]>([]);
  const [secretWords, setSecretWords]       = useState<string[]>([]);
  const [walletAddress, setWalletAddress]   = useState('');
  const [generatedWallet, setGeneratedWallet] = useState<WalletInfo | null>(null);
  const [phraseConfirmed, setPhraseConfirmed] = useState(false);
  const [secretConfirmed, setSecretConfirmed] = useState(false);
  const [phraseHidden, setPhraseHidden]     = useState(true);
  const [secretHidden, setSecretHidden]     = useState(true);
  const [isSaving, setIsSaving]             = useState(false);

  const autoRedirectRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (autoRedirectRef.current) clearTimeout(autoRedirectRef.current);
    };
  }, []);

  async function generate(mode: WalletMode) {
    setStep('generating');
    try {
      await new Promise((r) => setTimeout(r, 700));   // brief UX delay
      const generatedSecret = mode === 'advanced' ? generateAdvancedSecretWords() : '';
      const wallet = await createNewWallet(generatedSecret);
      setWalletMode(mode);
      setGeneratedWallet(wallet);
      setMnemonic(wallet.mnemonic!.split(' '));
      setSecretWords(generatedSecret ? generatedSecret.split(' ') : []);
      setWalletAddress(wallet.address);
      setPhraseHidden(true);
      setSecretHidden(true);
      setPhraseConfirmed(false);
      setSecretConfirmed(false);
      setStep('show_phrase');
    } catch (e: any) {
      console.error('[create-wallet] generate error', e);
      Toast.show({
        type:  'error',
        text1: 'Generation failed',
        text2: e?.message ?? 'Please try again.',
      });
    }
  }

  async function regenerateSecretWords() {
    if (walletMode !== 'advanced' || !generatedWallet?.mnemonic) return;

    try {
      const nextSecret = generateAdvancedSecretWords();
      const wallet = await deriveFromMnemonic(generatedWallet.mnemonic, nextSecret);
      setGeneratedWallet(wallet);
      setSecretWords(nextSecret.split(' '));
      setWalletAddress(wallet.address);
      setSecretHidden(false);
      setSecretConfirmed(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      Toast.show({
        type: 'error',
        text1: 'Could not generate secret words',
        text2: e?.message ?? 'Please try again.',
      });
    }
  }

  // --- Save & verify -------------------------------------------------------

  async function handleContinue() {
    if (!phraseConfirmed || (walletMode === 'advanced' && !secretConfirmed)) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Toast.show({
        type:  'error',
        text1: 'Backup required',
        text2: walletMode === 'advanced'
          ? 'Confirm that you saved both your 24 words and 3 secret words.'
          : 'Please confirm you have written down your recovery phrase.',
      });
      return;
    }
    if (!generatedWallet) {
      Toast.show({
        type:  'error',
        text1: 'Wallet state lost',
        text2: 'Please go back and try again.',
      });
      return;
    }

    setIsSaving(true);
    setStep('saving');

    try {
      // 1. Persist to native SecureStore or an ephemeral browser session.
      await saveWalletSecurely(generatedWallet);

      // 2. Audit: verify we can read back the key and re-derive the same address
      const storedPk = await loadPrivateKey();
      if (!storedPk) {
        throw new Error('Saved private key could not be verified.');
      }
      const restored = await importFromPrivateKey(storedPk);
      if (restored.address.toLowerCase() !== generatedWallet.address.toLowerCase()) {
        throw new Error('Wallet verification failed after save. Please retry.');
      }

      // 3. Persist address in async storage + mark onboarding done
      await saveAddress(generatedWallet.address);
      await markOnboardingComplete();

      // 4. Update Zustand state
      setAddress(generatedWallet.address);

      // 5. Show success screen + auto-redirect after 2.5 s
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStep('success');
      autoRedirectRef.current = setTimeout(() => {
        router.replace('/(tabs)/home');
      }, 2500);

    } catch (e: any) {
      console.error('[create-wallet] save error', e);
      // Revert to show_phrase so user can retry
      setStep('show_phrase');
      Toast.show({
        type:  'error',
        text1: 'Failed to save wallet',
        text2: e?.message ?? 'Please try again.',
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function copyPhrase() {
    Toast.show({
      type:  'info',
      text1: 'Clipboard copy is disabled',
      text2: 'Write the recovery phrase down offline and keep it private.',
    });
  }

  // --- Step: Choose protection ---------------------------------------------

  if (step === 'choose_security') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <TouchableOpacity
            onPress={() => safeBack(router)}
            style={styles.backBtn}
            hitSlop={{ top: 12, bottom: 12, left: 4, right: 24 }}
          >
            <Ionicons name="arrow-back" size={18} color="#9090B0" />
            <Text style={styles.backText}>Back</Text>
          </TouchableOpacity>

          <View style={styles.choiceIcon}>
            <Ionicons name="shield-checkmark-outline" size={32} color="#00D4FF" />
          </View>
          <Text style={styles.title}>Create your wallet</Text>
          <Text style={styles.subtitle}>
            Choose how you want to back up this self-custodial wallet. Both options stay on your device.
          </Text>

          <TouchableOpacity style={styles.optionCard} onPress={() => generate('basic')} activeOpacity={0.84}>
            <View style={styles.optionIcon}>
              <Ionicons name="key-outline" size={22} color="#00D4FF" />
            </View>
            <View style={styles.optionCopy}>
              <Text style={styles.optionTitle}>Basic wallet</Text>
              <Text style={styles.optionSub}>24 recovery words</Text>
              <Text style={styles.optionBody}>A standard BIP-39 wallet backup.</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#65708A" />
          </TouchableOpacity>

          <TouchableOpacity style={[styles.optionCard, styles.optionCardAdvanced]} onPress={() => generate('advanced')} activeOpacity={0.84}>
            <View style={[styles.optionIcon, styles.optionIconAdvanced]}>
              <Ionicons name="lock-closed-outline" size={22} color="#A894FF" />
            </View>
            <View style={styles.optionCopy}>
              <View style={styles.optionTitleRow}>
                <Text style={styles.optionTitle}>Advanced wallet</Text>
                <View style={styles.recommendedBadge}><Text style={styles.recommendedText}>EXTRA BACKUP</Text></View>
              </View>
              <Text style={styles.optionSub}>24 recovery words + 3 secret words</Text>
              <Text style={styles.optionBody}>Three extra words are generated securely and must be backed up separately.</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#A894FF" />
          </TouchableOpacity>

          <View style={styles.choiceNotice}>
            <Ionicons name="information-circle-outline" size={18} color="#9090B0" />
            <Text style={styles.choiceNoticeText}>T Pay cannot recover either backup if it is lost.</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // --- Step: Generating ----------------------------------------------------

  if (step === 'generating') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#00D4FF" />
          <Text style={styles.loadingTitle}>Generating your wallet...</Text>
          <Text style={styles.loadingSub}>Creating cryptographically secure keys</Text>
        </View>
      </SafeAreaView>
    );
  }

  // --- Step: Saving --------------------------------------------------------

  if (step === 'saving') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#00D4FF" />
          <Text style={styles.loadingTitle}>Saving your wallet...</Text>
          <Text style={styles.loadingSub}>
            {usesEphemeralBrowserWallet()
              ? 'Starting a temporary browser session'
              : 'Writing to secure storage — do not close the app'}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  // --- Step: Success -------------------------------------------------------

  if (step === 'success') {
    return (
      <SafeAreaView style={styles.container}>
        <SuccessScreen
          address={walletAddress}
          browserSessionOnly={usesEphemeralBrowserWallet()}
          onContinue={() => {
            if (autoRedirectRef.current) clearTimeout(autoRedirectRef.current);
            router.replace('/(tabs)/home');
          }}
        />
      </SafeAreaView>
    );
  }

  // --- Step: Show phrase ---------------------------------------------------

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {/* Back button */}
        <TouchableOpacity
          onPress={() => safeBack(router)}
          style={styles.backBtn}
          hitSlop={{ top: 12, bottom: 12, left: 4, right: 24 }}
        >
          <Ionicons name="arrow-back" size={18} color="#9090B0" />
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>

        <Text style={styles.title}>Your Recovery Phrase</Text>
        <Text style={styles.subtitle}>
          Write these 24 words down in order and store them somewhere safe.{' '}
          <Text style={styles.danger}>Never share them with anyone.</Text>
        </Text>

        {Platform.OS === 'web' && (
          <View style={styles.browserNotice}>
            <Ionicons name="desktop-outline" size={20} color="#00D4FF" />
            <Text style={styles.browserNoticeText}>
              Browser preview: this wallet is kept in memory only and is erased when this tab reloads or closes. Use the mobile app for persistent secure storage.
            </Text>
          </View>
        )}

        {/* Warning banner */}
        <View style={styles.warnBanner}>
          <Ionicons name="warning-outline" size={20} color="#FFB547" style={styles.warnIcon} />
          <Text style={styles.warnText}>
            Anyone with this phrase has full access to your wallet. T Pay
            cannot recover it if lost.
          </Text>
        </View>

        {/* Seed phrase grid */}
        <View style={styles.phraseCard}>
          {phraseHidden ? (
            <TouchableOpacity
              style={styles.revealLayer}
              onPress={() => setPhraseHidden(false)}
              activeOpacity={0.8}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="eye-off-outline" size={36} color="#00D4FF" style={styles.revealEye} />
              <Text style={styles.revealTitle}>Tap to reveal seed phrase</Text>
              <Text style={styles.revealSub}>Make sure no one is watching</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.wordsGrid}>
              {mnemonic.map((word, i) => (
                <View key={i} style={styles.wordChip}>
                  <Text style={styles.wordNum}>{i + 1}</Text>
                  <Text style={styles.wordText}>{word}</Text>
                </View>
              ))}
            </View>
          )}
        </View>

        {walletMode === 'advanced' && (
          <View style={styles.secretCard}>
            <View style={styles.secretHeader}>
              <View style={styles.secretIcon}>
                <Ionicons name="lock-closed-outline" size={20} color="#A894FF" />
              </View>
              <View style={styles.secretHeaderCopy}>
                <Text style={styles.secretTitle}>3 Secret Recovery Words</Text>
                <Text style={styles.secretSub}>Back these up separately from your 24 words.</Text>
              </View>
            </View>

            {secretHidden ? (
              <TouchableOpacity
                style={styles.secretReveal}
                onPress={() => setSecretHidden(false)}
                activeOpacity={0.8}
              >
                <Ionicons name="eye-off-outline" size={22} color="#A894FF" />
                <Text style={styles.secretRevealText}>Tap to reveal secret words</Text>
              </TouchableOpacity>
            ) : (
              <>
                <View style={styles.secretWordsRow}>
                  {secretWords.map((word, index) => (
                    <View key={`${word}-${index}`} style={styles.secretWordChip}>
                      <Text style={styles.secretWordNum}>{index + 1}</Text>
                      <Text style={styles.secretWordText}>{word}</Text>
                    </View>
                  ))}
                </View>
                <TouchableOpacity style={styles.regenerateSecretBtn} onPress={regenerateSecretWords} activeOpacity={0.8}>
                  <Ionicons name="refresh-outline" size={16} color="#A894FF" />
                  <Text style={styles.regenerateSecretText}>Generate new secret words</Text>
                </TouchableOpacity>
              </>
            )}
            <Text style={styles.secretWarning}>
              These words are not saved in T Pay. You need all 27 words to restore this wallet.
            </Text>
          </View>
        )}

        {/* Copy button */}
        {!phraseHidden && (
          <TouchableOpacity
            style={styles.copyBtn}
            onPress={copyPhrase}
            activeOpacity={0.8}
            hitSlop={{ top: 4, bottom: 4 }}
          >
            <Ionicons name="shield-checkmark-outline" size={17} color="#00D4FF" />
            <Text style={styles.copyBtnText}>Why copy is disabled</Text>
          </TouchableOpacity>
        )}

        {/* Checkbox */}
        <TouchableOpacity
          style={styles.checkRow}
          onPress={() => {
            if (phraseHidden) {
              Toast.show({
                type: 'info',
                text1: 'Reveal your recovery words first',
                text2: 'Review all 24 words before confirming your backup.',
              });
              return;
            }
            Haptics.selectionAsync();
            setPhraseConfirmed(!phraseConfirmed);
          }}
          activeOpacity={0.7}
          hitSlop={{ top: 4, bottom: 4 }}
        >
          <View style={[styles.checkbox, phraseConfirmed && styles.checkboxOn]}>
            {phraseConfirmed && <Ionicons name="checkmark" size={16} color="#0A0A0F" />}
          </View>
          <Text style={styles.checkLabel}>
            I have written down my 24 recovery words and understand they cannot be
            recovered if lost.
          </Text>
        </TouchableOpacity>

        {walletMode === 'advanced' && (
          <TouchableOpacity
            style={styles.checkRow}
            onPress={() => {
              if (secretHidden) {
                Toast.show({
                  type: 'info',
                  text1: 'Reveal your secret words first',
                  text2: 'Review all 3 words before confirming your backup.',
                });
                return;
              }
              Haptics.selectionAsync();
              setSecretConfirmed(!secretConfirmed);
            }}
            activeOpacity={0.7}
            hitSlop={{ top: 4, bottom: 4 }}
          >
            <View style={[styles.checkbox, secretConfirmed && styles.checkboxAdvancedOn]}>
              {secretConfirmed && <Ionicons name="checkmark" size={16} color="#0A0A0F" />}
            </View>
            <Text style={styles.checkLabel}>
              I have written down all 3 secret words separately and understand they cannot be recovered.
            </Text>
          </TouchableOpacity>
        )}

        {/* Continue CTA */}
        <TouchableOpacity
          onPress={handleContinue}
          activeOpacity={0.85}
          disabled={isSaving}
          hitSlop={{ top: 4, bottom: 4 }}
          style={[
            styles.continueBtn,
            (!phraseConfirmed || (walletMode === 'advanced' && !secretConfirmed) || isSaving) && styles.continueBtnDisabled,
          ]}
        >
          <LinearGradient
            colors={phraseConfirmed && (walletMode !== 'advanced' || secretConfirmed) && !isSaving ? ['#00D4FF', '#0066FF'] : ['#2A2A3A', '#2A2A3A']}
            style={styles.continueGrad}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
          >
            {isSaving ? (
              <ActivityIndicator color="#9090B0" size="small" />
            ) : (
              <Text
                style={[
                  styles.continueBtnText,
                   (!phraseConfirmed || (walletMode === 'advanced' && !secretConfirmed)) && styles.continueBtnTextDim,
                ]}
              >
                I've Saved It — Continue
              </Text>
            )}
          </LinearGradient>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

// --- Styles -------------------------------------------------------------------

const styles = StyleSheet.create({
  container:    { flex: 1, backgroundColor: '#0A0A0F' },
  scroll:       { width: '100%', maxWidth: 480, alignSelf: 'center', padding: Layout.screenPadding, paddingBottom: 56 },

  // Loading screens
  center: {
    flex:           1,
    alignItems:     'center',
    justifyContent: 'center',
    gap:            16,
    padding:        32,
  },
  loadingTitle: {
    color:      '#F0F0FF',
    ...Typography.sectionTitle,
    marginTop:  24,
  },
  loadingSub: {
    color:      '#9090B0',
    ...Typography.body,
    textAlign:  'center',
  },

  // Header
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 24, alignSelf: 'flex-start' },
  backText: {
    fontFamily: FontFamily.bodyMedium, fontSize: 15,
    color:      '#9090B0',
  },
  title: {
    color:       '#F0F0FF',
    ...Typography.screenTitle,
    marginBottom: 12,
  },
  subtitle: {
    color:       '#9090B0',
    ...Typography.body,
    marginBottom: 20,
  },
  danger: { color: '#FF4D6A' },

  // Wallet protection choice
  choiceIcon: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.25)',
    marginBottom: 20,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    marginBottom: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#2A2A3A',
    backgroundColor: '#12121A',
  },
  optionCardAdvanced: {
    borderColor: 'rgba(168, 148, 255, 0.38)',
    backgroundColor: 'rgba(95, 77, 164, 0.12)',
  },
  optionIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.1)',
  },
  optionIconAdvanced: { backgroundColor: 'rgba(168, 148, 255, 0.13)' },
  optionCopy: { flex: 1, gap: 3 },
  optionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  optionTitle: { fontFamily: FontFamily.bodySemiBold, fontSize: 16, color: '#F0F0FF' },
  optionSub: { fontFamily: FontFamily.bodyMedium, fontSize: 13, color: '#B8C4D9' },
  optionBody: { fontFamily: FontFamily.body, fontSize: 12, lineHeight: 17, color: '#77829A' },
  recommendedBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(168, 148, 255, 0.18)',
  },
  recommendedText: { fontFamily: FontFamily.bodySemiBold, fontSize: 9, letterSpacing: 0.7, color: '#C5B8FF' },
  choiceNotice: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 10, paddingHorizontal: 4 },
  choiceNoticeText: { flex: 1, fontFamily: FontFamily.body, fontSize: 12, lineHeight: 18, color: '#77829A' },

  browserNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 16,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(0,212,255,0.28)',
    backgroundColor: 'rgba(0,212,255,0.08)',
  },
  browserNoticeText: {
    flex: 1,
    color: '#B8C4D9',
    fontFamily: FontFamily.body,
    fontSize: 12,
    lineHeight: 18,
  },

  // Warning banner
  warnBanner: {
    flexDirection:   'row',
    alignItems:      'flex-start',
    backgroundColor: 'rgba(255,77,106,0.1)',
    borderWidth:     1,
    borderColor:     'rgba(255,77,106,0.25)',
    borderRadius:    12,
    padding:         14,
    marginBottom:    24,
    gap:             10,
  },
  warnIcon: { marginTop: 1 },
  warnText: {
    flex:       1,
    fontSize:   13,
    color:      '#FFB0B8',
    lineHeight: 20,
  },

  // Phrase card
  phraseCard: {
    backgroundColor: '#12121A',
    borderWidth:     1,
    borderColor:     '#2A2A3A',
    borderRadius:    16,
    overflow:        'hidden',
    marginBottom:    16,
    minHeight:       200,
  },
  revealLayer: {
    alignItems:     'center',
    justifyContent: 'center',
    padding:        40,
    gap:            8,
  },
  revealEye:  { marginBottom: 4 },
  revealTitle: {
    color:      '#F0F0FF',
    ...Typography.cardTitle,
    fontSize: 16,
  },
  revealSub: {
    fontSize:   13,
    color:      '#9090B0',
  },

  wordsGrid: {
    flexDirection: 'row',
    flexWrap:      'wrap',
    padding:       16,
    gap:           8,
  },
  wordChip: {
    flexDirection:  'row',
    alignItems:     'center',
    backgroundColor:'#1A1A26',
    borderWidth:    1,
    borderColor:    '#2A2A3A',
    borderRadius:   10,
    paddingHorizontal: 12,
    paddingVertical:   8,
    width:          '30%',
    gap:            6,
  },
  wordNum: {
    fontFamily: FontFamily.mono,
    fontSize:   10,
    color:      '#5050A0',
    minWidth:   14,
  },
  wordText: {
    fontFamily: FontFamily.bodySemiBold, fontSize: 13,
    color:      '#F0F0FF',
  },

  // Advanced recovery words
  secretCard: {
    padding: 16,
    marginBottom: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(168, 148, 255, 0.35)',
    backgroundColor: 'rgba(95, 77, 164, 0.12)',
  },
  secretHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  secretIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(168, 148, 255, 0.16)',
  },
  secretHeaderCopy: { flex: 1, gap: 2 },
  secretTitle: { fontFamily: FontFamily.bodySemiBold, fontSize: 15, color: '#F0F0FF' },
  secretSub: { fontFamily: FontFamily.body, fontSize: 12, color: '#B8AEEA' },
  secretReveal: {
    minHeight: 72,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(168, 148, 255, 0.2)',
  },
  secretRevealText: { fontFamily: FontFamily.bodyMedium, fontSize: 13, color: '#D3CAFF' },
  secretWordsRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  secretWordChip: {
    flex: 1,
    minWidth: 0,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#191629',
    borderWidth: 1,
    borderColor: 'rgba(168, 148, 255, 0.3)',
  },
  secretWordNum: { fontFamily: FontFamily.mono, fontSize: 10, color: '#9685DF', marginBottom: 3 },
  secretWordText: { fontFamily: FontFamily.bodySemiBold, fontSize: 12, color: '#F0F0FF' },
  regenerateSecretBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 8 },
  regenerateSecretText: { fontFamily: FontFamily.bodyMedium, fontSize: 13, color: '#C5B8FF' },
  secretWarning: { marginTop: 8, fontFamily: FontFamily.body, fontSize: 11, lineHeight: 16, color: '#B8AEEA' },

  // Copy
  copyBtn: {
    alignItems:      'center',
    paddingVertical: 14,
    borderWidth:     1,
    borderColor:     '#2A2A3A',
    borderRadius:    12,
    marginBottom:    24,
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  copyBtnText: {
    fontFamily: FontFamily.bodyMedium, fontSize: 14,
    color:      '#9090B0',
  },

  // Checkbox
  checkRow: {
    flexDirection: 'row',
    alignItems:    'flex-start',
    gap:           12,
    marginBottom:  28,
  },
  checkbox: {
    width:          24,
    height:         24,
    borderRadius:   8,
    borderWidth:    2,
    borderColor:    '#3A3A50',
    alignItems:     'center',
    justifyContent: 'center',
    flexShrink:     0,
    marginTop:      2,
  },
  checkboxOn: {
    backgroundColor: '#00D4FF',
    borderColor:     '#00D4FF',
  },
  checkboxAdvancedOn: {
    backgroundColor: '#A894FF',
    borderColor: '#A894FF',
  },
  checkmark: {
    color:      '#0A0A0F',
    fontSize:   14,
    fontWeight: '700', },
  checkLabel: {
    flex:       1,
    fontSize:   13,
    color:      '#9090B0',
    lineHeight: 20,
  },

  // Continue button
  continueBtn:         { borderRadius: 16, overflow: 'hidden' },
  continueBtnDisabled: { opacity: 0.6 },
  continueGrad:        { paddingVertical: 18, alignItems: 'center', minHeight: 56, justifyContent: 'center' },
  continueBtnText: {
    fontFamily: FontFamily.bodySemiBold, fontSize: 16,
    color:      '#fff',
  },
  continueBtnTextDim: { color: '#9090B0' },

  // -- Success Screen --------------------------------------------------------
  successContainer: {
    flex:           1,
    alignItems:     'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap:            32,
  },
  successRingWrap: {
    position:       'relative',
    alignItems:     'center',
    justifyContent: 'center',
  },
  successRing: {
    width:          100,
    height:         100,
    borderRadius:   50,
    alignItems:     'center',
    justifyContent: 'center',
  },
  successCheck: {
    fontSize:   48,
    color:      '#fff',
    fontWeight: '700',
  },
  successGlowRing: {
    position:        'absolute',
    width:           128,
    height:          128,
    borderRadius:    64,
    borderWidth:     2,
    borderColor:     'rgba(0, 232, 143, 0.2)',
    backgroundColor: 'rgba(0, 232, 143, 0.04)',
  },

  successTextWrap: {
    alignItems: 'center',
    gap:        10,
  },
  successTitle: {
    color:      '#F0F0FF',
    ...Typography.screenTitle,
  },
  successSub: {
    fontSize:   15,
    color:      '#9090B0',
    textAlign:  'center',
    lineHeight: 22,
  },
  successAddressPill: {
    marginTop:       12,
    backgroundColor: '#12121A',
    borderWidth:     1,
    borderColor:     '#2A2A3A',
    borderRadius:    12,
    paddingVertical:   10,
    paddingHorizontal: 18,
    alignItems:        'center',
    gap:               4,
  },
  successAddressLabel: {
    fontSize:      11,
    color:         '#9090B0',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  successAddressValue: {
    fontFamily: FontFamily.mono,
    fontSize:   13,
    color:      '#00D4FF',
  },
  successHint: {
    marginTop:  8,
    fontSize:   12,
    color:      '#5050A0',
    textAlign:  'center',
  },

  successBtnWrap: { width: '100%' },
  successBtn:     { borderRadius: 16, overflow: 'hidden', width: '100%' },
  successBtnGrad: {
    paddingVertical: 18,
    alignItems:      'center',
    borderRadius:    16,
  },
  successBtnText: {
    fontFamily: FontFamily.bodySemiBold, fontSize: 16,
    color:      '#fff',
  },
});





