import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  type Insets,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Layout, Radius, Spacing, Typography } from '@/constants/theme';
import { PressScale } from './PressScale';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
interface ButtonProps extends Omit<PressableProps, 'children' | 'style' | 'hitSlop'> {
  variant?: ButtonVariant;
  label: string;
  loading?: boolean;
  fullWidth?: boolean;
  icon?: React.ReactNode;
  hitSlop?: Insets | null;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  variant = 'primary',
  label,
  loading = false,
  fullWidth = true,
  icon,
  disabled,
  style,
  hitSlop,
  accessibilityLabel,
  accessibilityState,
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);
  const content = loading ? (
    <ActivityIndicator color={Colors.text2} size="small" />
  ) : (
    <View style={styles.inner}>
      {icon}
      <Text
        style={[
          styles.label,
          {
            color: isDisabled
              ? Colors.text2
              : variant === 'primary'
                ? Colors.bg
                : variant === 'danger'
                  ? Colors.error
                  : variant === 'ghost'
                    ? Colors.text2
                    : Colors.text1,
          },
        ]}
      >
        {label}
      </Text>
    </View>
  );
  return (
    <PressScale
      {...rest}
      haptic
      style={[fullWidth && styles.fullWidth, style]}
      contentStyle={[styles.base, styles[variant], isDisabled && styles.disabled]}
      disabled={isDisabled}
      hitSlop={hitSlop ?? undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ ...accessibilityState, disabled: isDisabled, busy: loading }}
    >
      {variant === 'primary' ? (
        <LinearGradient
          pointerEvents="none"
          colors={
            isDisabled
              ? [Colors.elevated, Colors.elevated]
              : ['#C0FFEB', Colors.primary, '#59DBB6', '#A0FCE0']
          }
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.fill, !isDisabled && styles.rim]}
        />
      ) : null}
      {content}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  fullWidth: { width: '100%' },
  base: {
    minHeight: Layout.controlHeight,
    borderRadius: Radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
    overflow: 'hidden',
  },
  primary: { backgroundColor: Colors.primary },
  secondary: {
    backgroundColor: Colors.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  ghost: { backgroundColor: Colors.transparent },
  danger: {
    backgroundColor: Colors.errorBg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.error,
  },
  rim: { borderWidth: 1, borderColor: 'rgba(211,255,244,0.58)' },
  fill: { ...StyleSheet.absoluteFillObject, borderRadius: Radius.lg },
  disabled: { backgroundColor: Colors.elevated },
  inner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  label: { ...Typography.button, flexShrink: 1, textAlign: 'center' },
});
