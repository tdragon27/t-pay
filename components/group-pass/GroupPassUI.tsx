import React, { type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MintTide } from '@/components/brand/MintGlass';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import { UtilityBackButton } from '@/components/ui/UtilityBackButton';
import { Colors, FontFamily, Layout, Radius, Spacing, Typography } from '@/constants/theme';

export function GroupPassScreen({
  ticket = false,
  title,
  subtitle,
  children,
}: {
  ticket?: boolean;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.body, ticket && styles.passBody]}
      >
        <View style={styles.top}>
          <UtilityBackButton fallbackRoute="/(tabs)/merchant" />
          <Text style={[groupStyles.heading, ticket && styles.passHeading]}>
            {ticket ? 'Group Pass' : 'T Pay'}
          </Text>
          <Text style={styles.network}>Arc Testnet</Text>
        </View>
        {!ticket && (
          <View style={[groupStyles.card, styles.cover]}>
            <View style={styles.coverTide} pointerEvents="none">
              <MintTide />
            </View>
            <View style={styles.icon}>
              <Ionicons name="ticket-outline" color={Colors.primary} size={24} />
            </View>
            <Text accessibilityRole="header" style={groupStyles.title}>
              {title}
            </Text>
            <Text style={groupStyles.copy}>{subtitle}</Text>
          </View>
        )}
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function PassQRCode({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.qrWrap} accessibilityLabel={label}>
      <QRCode value={value} size={176} quietZone={12} backgroundColor="#FFFFFF" color="#000000" />
    </View>
  );
}

export function GroupFeedback({
  children,
  variant = 'info',
}: {
  children: ReactNode;
  variant?: 'info' | 'error' | 'success';
}) {
  return (
    <Text
      accessibilityRole={variant === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={[
        styles.notice,
        variant === 'error' && { color: Colors.error, backgroundColor: Colors.errorBg },
        variant === 'success' && { color: Colors.success, backgroundColor: Colors.successBg },
      ]}
    >
      {children}
    </Text>
  );
}

export const groupStyles = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.lg,
    padding: Layout.cardPadding,
    gap: Spacing.md,
  },
  title: { ...Typography.screenTitle, color: Colors.text1 },
  heading: { ...Typography.sectionTitle, color: Colors.text1 },
  copy: { ...Typography.body, color: Colors.text2 },
  label: { ...Typography.cardTitle, color: Colors.text1 },
  caption: { ...Typography.bodySmall, color: Colors.text2 },
  mono: { ...Typography.mono, color: Colors.text1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  separator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border, paddingTop: 12 },
});

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  body: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    padding: Layout.screenPadding,
    paddingBottom: Spacing.xxl,
    gap: Spacing.md,
  },
  passBody: { maxWidth: 480, paddingHorizontal: 16, paddingTop: 10 },
  passHeading: { flex: 1, textAlign: 'center', paddingLeft: 24 },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  cover: { overflow: 'hidden', borderWidth: 1, borderColor: '#407B6C' },
  coverTide: { ...StyleSheet.absoluteFillObject, opacity: 0.28 },
  icon: {
    width: 46,
    height: 46,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primaryGlow,
  },
  network: { ...Typography.label, color: Colors.text2, marginLeft: 'auto' },
  qrWrap: { alignSelf: 'center', borderRadius: Radius.md, padding: 5, backgroundColor: '#FFFFFF' },
  notice: {
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: Colors.primaryGlow,
    color: Colors.primary,
    fontFamily: FontFamily.body,
    fontSize: 14,
    lineHeight: 20,
  },
});
