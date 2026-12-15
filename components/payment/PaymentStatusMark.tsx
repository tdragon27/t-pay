import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Colors, Radius } from '@/constants/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);
type Status = 'waiting' | 'confirmed' | 'failed';

export function PaymentStatusMark({
  status,
  size = 48,
  haptic = false,
}: {
  status: Status;
  size?: number;
  haptic?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(status === 'confirmed' && reduceMotion ? 1 : 0);
  const previous = useRef(status);
  const color =
    status === 'confirmed' ? Colors.success : status === 'failed' ? Colors.error : Colors.text2;
  useEffect(() => {
    cancelAnimation(progress);
    progress.value =
      status === 'confirmed'
        ? reduceMotion
          ? 1
          : withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) })
        : 0;
    if (haptic && status === 'confirmed' && previous.current !== 'confirmed') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => undefined,
      );
    }
    previous.current = status;
    return () => cancelAnimation(progress);
  }, [haptic, progress, reduceMotion, status]);
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: 40 * (1 - progress.value) }));
  return (
    <View
      accessibilityLabel={
        status === 'confirmed'
          ? 'Payment confirmed'
          : status === 'failed'
            ? 'Payment not completed'
            : 'Awaiting confirmation'
      }
      style={[
        styles.shell,
        { width: size, height: size, backgroundColor: `${color}0D`, borderColor: `${color}38` },
      ]}
    >
      {status === 'confirmed' ? (
        <Svg width={size * 0.66} height={size * 0.66} viewBox="0 0 40 40">
          <AnimatedPath
            d="M8 21 L16 29 L32 11"
            stroke={color}
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            strokeDasharray="40 40"
            animatedProps={animatedProps}
          />
        </Svg>
      ) : (
        <Ionicons
          name={status === 'failed' ? 'alert-outline' : 'time-outline'}
          size={size * 0.5}
          color={color}
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  shell: {
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
