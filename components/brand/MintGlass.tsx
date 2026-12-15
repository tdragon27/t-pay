import React, { useEffect } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { Colors, FontFamily, Motion } from '@/constants/theme';
import { PressScale } from '@/components/ui/PressScale';

export function MintTide({ active = false, inverted = false }: { active?: boolean; inverted?: boolean }) {
  const phase = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (active && !reduced) {
      phase.value = withRepeat(withTiming(1, { duration: 5400, easing: Easing.inOut(Easing.sin) }), -1, true);
    } else {
      phase.value = 0;
    }
    return () => cancelAnimation(phase);
  }, [active, reduced, phase]);

  const drift = useAnimatedStyle(() => ({
    transform: [
      { translateX: 3 - phase.value * 9 },
      { scaleX: 1.04 + phase.value * 0.055 },
      { scaleY: (inverted ? -1 : 1) * (1.02 + phase.value * 0.12) },
    ],
  }));
  return (
    <View style={styles.tide} pointerEvents="none">
      <Animated.Image
        source={require('../../assets/brand/mint-tide.jpg')}
        accessible={false}
        fadeDuration={0}
        resizeMode="stretch"
        style={[styles.image, drift]}
      />
      <LinearGradient
        colors={['rgba(0,23,19,0.17)', 'rgba(0,23,19,0.3)', 'rgba(0,23,19,0)']}
        locations={[0, 0.54, 0.84]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={['rgba(189,255,236,0.72)', 'rgba(125,255,217,0.13)', 'rgba(0,23,19,0)']}
        locations={[0, 0.12, 0.48]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.34, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function MintAction({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
}) {
  const { width } = useWindowDimensions();
  const size = Math.min(74, Math.floor((width - 62) / 4));
  const pressed = useSharedValue(0);
  const reduced = useReducedMotion();
  const refraction = useAnimatedStyle(() => ({
    transform: [{ rotate: pressed.value * 19 + 'deg' }, { scale: 1 + pressed.value * 0.055 }],
  }));
  return (
    <PressScale
      style={styles.action}
      contentStyle={styles.center}
      haptic
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityRole="button"
      onPressIn={() => {
        if (!reduced) pressed.value = withTiming(1, { duration: Motion.pressIn });
      }}
      onPressOut={() => {
        pressed.value = withTiming(0, { duration: reduced ? 0 : 180 });
      }}
    >
      <View style={[styles.center, { width: size, height: size }]}>
        <Animated.Image
          source={require('../../assets/brand/lens.png')}
          accessible={false}
          fadeDuration={0}
          style={[styles.lens, refraction]}
        />
        <Ionicons
          name={icon}
          size={Math.round(size * 0.49)}
          color={Colors.white}
          style={icon.startsWith('arrow-') && styles.diagonal}
        />
      </View>
      <Text style={styles.label}>{label}</Text>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  tide: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  action: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  lens: { position: 'absolute', width: '114%', height: '114%' },
  diagonal: { transform: [{ rotate: '45deg' }] },
  label: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 14,
    color: Colors.text1,
    marginTop: 6,
    textAlign: 'center',
  },
});
