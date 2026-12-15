import '../global.css';

import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { FullWindowOverlay } from 'react-native-screens';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Toast from 'react-native-toast-message';
import { Buffer } from 'buffer';

import { toastConfig } from '@/components/ui/ToastConfig';
import { Button } from '@/components/ui/Button';
import { vaultRole } from '@/lib/vaultPolicy';
import { useArcWallet } from '@/hooks/useArcWallet';
import { useWalletStore } from '@/store/walletStore';
import { hasPinSetup, isAppLocked, isPinSecurityEnabled, lockIfInactive, setAppLocked } from '@/services/securityService';
import { NetworkProvider } from '@/hooks/useNetworkStatus';
import { OfflineBanner } from '@/components/OfflineBanner';
import { LaunchExperience } from '@/components/motion/LaunchExperience';
import { Colors, FontFamily } from '@/constants/theme';

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: Colors.bg,
    card: Colors.surface,
    border: Colors.border,
    text: Colors.text1,
    primary: Colors.primary,
  },
};

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

let launchExperienceShown = false;

if (typeof globalThis.Buffer === 'undefined') {
  (globalThis as any).Buffer = Buffer;
}

function RootNavigator() {
  const router = useRouter();
  const segments = useSegments();
  const { isLoaded, address, vault } = useWalletStore();
  const hold = vaultRole(vault, address) === 'Hold';

  useEffect(() => {
    if (!isLoaded) return;

    const current = String(segments[0] ?? '');
    const inOnboarding = current === '(onboarding)';
    const inSecurity = current === 'pin-setup' || current === 'lock';
    const hasWallet = Boolean(address);
    const pinSecurityEnabled = isPinSecurityEnabled();

    async function routeSecurity() {
      if (!hasWallet && !inOnboarding && current !== 'group-pass') {
        router.replace('/(onboarding)/welcome');
        return;
      }
      if (!hasWallet) return;

      const blocked = hold && ['send', 'fx', 'bridge', 'universal-pay', 'batch-payout', 'pay', 'market', 'markets'].includes(current);
      if (!pinSecurityEnabled) {
        if (blocked) { router.replace('/vault'); return; }
        if (inSecurity) router.replace('/(tabs)/home');
        return;
      }

      const pinReady = await hasPinSetup();
      if (!pinReady && current !== 'pin-setup') {
        router.replace('/pin-setup' as any);
        return;
      }

      const locked = await isAppLocked();
      if (pinReady && current === 'lock' && !locked) {
        router.replace('/(tabs)/home');
        return;
      }
      if (pinReady && current === 'pin-setup') {
        router.replace('/(tabs)/home');
        return;
      }
      if (pinReady && !inSecurity && locked) {
        router.replace('/lock' as any);
        return;
      }
      if (blocked) { router.replace('/vault'); return; }
      if (pinReady && inOnboarding && String(segments[1]) === 'welcome') {
        router.replace('/(tabs)/home');
      }
    }

    void routeSecurity();
  }, [isLoaded, address, hold, segments, router]);


  useEffect(() => {
    if (!isLoaded || !address || !isPinSecurityEnabled()) return;

    const activeSegment = String(segments[0] ?? '');
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        void setAppLocked(true);
      } else if (state === 'active') {
        void lockIfInactive().then((locked) => {
          if (locked && activeSegment !== 'lock') router.replace('/lock' as any);
        });
      }
    });

    const timer = setInterval(() => {
      void lockIfInactive().then((locked) => {
        if (locked && activeSegment !== 'lock' && activeSegment !== 'pin-setup') router.replace('/lock' as any);
      });
    }, 5000);

    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [isLoaded, address, segments, router]);
  if (!isLoaded) {
    return (
      <View style={styles.walletBoot}>
        <ActivityIndicator color={Colors.primary} />
        <Text style={styles.walletBootText}>Loading wallet securely</Text>
      </View>
    );
  }

  const modal = {
    presentation: 'modal',
    animation: 'slide_from_bottom',
    contentStyle: Platform.OS === 'web' ? styles.webModal : styles.nativeModal,
  } as const;
  const full = { presentation: 'fullScreenModal', animation: 'fade' } as const;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: Colors.bg }, animation: 'slide_from_right' }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(onboarding)" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="pin-setup" />
      <Stack.Screen name="lock" />
      <Stack.Screen name="send" options={modal} />
      <Stack.Screen name="universal-pay" options={modal} />
      <Stack.Screen name="batch-payout" options={modal} />
      <Stack.Screen name="receive" options={modal} />
      <Stack.Screen name="bridge" options={modal} />
      <Stack.Screen name="faucet" options={modal} />
      <Stack.Screen name="fx" options={modal} />
      <Stack.Screen name="merchant-request" options={modal} />
      <Stack.Screen name="merchant-pos" options={modal} />
      <Stack.Screen name="group-pass/index" options={modal} />
      <Stack.Screen name="group-pass/[id]" options={modal} />
      <Stack.Screen name="merchant-analytics" options={modal} />
      <Stack.Screen name="markets" options={modal} />
      <Stack.Screen name="market/[id]" options={modal} />
      <Stack.Screen name="pay" options={modal} />
      <Stack.Screen name="notifications" options={modal} />
      <Stack.Screen name="vault" options={modal} />
      <Stack.Screen name="wallets" options={modal} />
      <Stack.Screen name="security-backup" options={modal} />
      <Stack.Screen name="gas-sponsorship" options={modal} />
      <Stack.Screen name="invoice/[id]" options={modal} />
      <Stack.Screen name="scan" options={full} />
      <Stack.Screen name="smart-qr" options={modal} />
      <Stack.Screen name="contacts" options={modal} />
      <Stack.Screen name="split-bill" options={modal} />
      <Stack.Screen name="split/[id]" options={modal} />
      <Stack.Screen name="history" options={modal} />
      <Stack.Screen name="autoflow" options={modal} />
      <Stack.Screen name="insights" options={modal} />
    </Stack>
  );
}

function GlobalToast() {
  const toast = <Toast config={toastConfig} />;
  return Platform.OS === 'ios' ? <FullWindowOverlay>{toast}</FullWindowOverlay> : toast;
}

const styles = StyleSheet.create({
  webModal: { backgroundColor: Colors.bg, width: '100%', maxWidth: 560, alignSelf: 'center' },
  nativeModal: { backgroundColor: Colors.bg },
  walletBoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: Colors.bg,
  },
  walletBootText: {
    color: Colors.text3,
    fontFamily: FontFamily.body,
    fontSize: 12,
  },
});

export default function RootLayout() {
  const { bootError, initWallet } = useArcWallet();
  const [fontsLoaded, fontError] = useFonts({
    'GeneralSans-Semibold': require('../assets/fonts/GeneralSans-Semibold.ttf'),
    'GeneralSans-Bold': require('../assets/fonts/GeneralSans-Bold.ttf'),
    'Inter-Regular': require('../assets/fonts/Inter-Regular.ttf'),
    'Inter-Medium': require('../assets/fonts/Inter-Medium.ttf'),
    'Inter-SemiBold': require('../assets/fonts/Inter-SemiBold.ttf'),
    'SpaceMono-Regular': require('../assets/fonts/SpaceMono-Regular.ttf'),
  });
  const [showLaunchExperience, setShowLaunchExperience] = useState(!launchExperienceShown);

  useEffect(() => {
    if (!fontsLoaded && !fontError) return undefined;
    void SplashScreen.hideAsync().catch(() => undefined);
    if (!showLaunchExperience) return undefined;
    const timer = setTimeout(() => {
      launchExperienceShown = true;
      setShowLaunchExperience(false);
    }, 1600);
    return () => clearTimeout(timer);
  }, [fontError, fontsLoaded, showLaunchExperience]);

  if (!fontsLoaded && !fontError) return null;

  if (showLaunchExperience) {
    return (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <StatusBar style="light" backgroundColor="#001713" />
          <LaunchExperience />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <NetworkProvider>
          <View style={{ flex: 1, backgroundColor: Colors.bg }}>
            <StatusBar style="light" backgroundColor="#001713" />
            <OfflineBanner />
            <ThemeProvider value={navigationTheme}>
              {bootError ? (
                <View style={styles.walletBoot}>
                  <Text style={styles.walletBootText}>Could not verify wallet storage. Your wallets have not been reset.</Text>
                  <Button label="Retry loading wallets" onPress={initWallet} />
                </View>
              ) : <RootNavigator />}
            </ThemeProvider>
            <GlobalToast />
          </View>
        </NetworkProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
















