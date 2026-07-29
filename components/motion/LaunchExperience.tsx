import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { TpayMark } from '@/components/brand/TpayMark';
import { Colors, FontFamily, Typography } from '@/constants/theme';

export function LaunchExperience() {
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) return;
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 950, easing: Easing.inOut(Easing.cubic) }),
        withTiming(0, { duration: 950, easing: Easing.inOut(Easing.cubic) }),
      ),
      -1,
      false,
    );
  }, [pulse, reduceMotion]);

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: 0.2 + pulse.value * 0.2,
    transform: [{ scale: 0.94 + pulse.value * 0.08 }],
  }));

  return (
    <LinearGradient colors={['#06141B', Colors.bg, '#0A0914']} style={styles.screen}>
      <View style={styles.glow} />
      <View style={styles.logoStage}>
        <Animated.View style={[styles.pulseRing, pulseStyle]} />
        <View style={styles.logoMark}>
          <TpayMark size={84} glow />
        </View>
      </View>
      <Text style={styles.title}>T Pay</Text>
      <View style={styles.networkPill}>
        <View style={styles.networkDot} />
        <Text style={styles.networkText}>ARC TESTNET</Text>
      </View>
      <Text style={styles.detail}>Preparing your wallet</Text>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  glow: {
    position: 'absolute',
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(53,213,244,0.055)',
  },
  logoStage: {
    width: 152,
    height: 152,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 126,
    height: 126,
    borderRadius: 42,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(131,233,251,0.5)',
    backgroundColor: 'rgba(53,213,244,0.045)',
  },
  logoMark: { zIndex: 2 },
  title: {
    color: Colors.text1,
    fontFamily: FontFamily.displaySemiBold,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.7,
    marginTop: 6,
  },
  networkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 11,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(53,213,244,0.09)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(131,233,251,0.24)',
  },
  networkDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#59E0C5' },
  networkText: {
    color: '#83E9FB',
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 9,
    letterSpacing: 1.1,
  },
  detail: {
    color: Colors.text3,
    ...Typography.bodySmall,
    marginTop: 10,
  },
});
