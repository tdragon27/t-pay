import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { PressScale } from '@/components/ui/PressScale';
import { Colors, FontFamily, Layout, Radius, Spacing, Typography } from '@/constants/theme';

export const recoveryStyles = StyleSheet.create({
  card: { padding: Layout.cardPadding, gap: Spacing.md, backgroundColor: Colors.surface, borderColor: Colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.lg },
  title: { ...Typography.screenTitle, color: Colors.text1 },
  heading: { ...Typography.sectionTitle, color: Colors.text1 },
  body: { ...Typography.body, color: Colors.text2 },
  label: { ...Typography.label, color: Colors.text2 },
  caption: { ...Typography.bodySmall, color: Colors.text2 },
  address: { ...Typography.mono, color: Colors.text1, flexShrink: 1 },
  stack: { gap: Spacing.md },
  row: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' },
  error: { ...Typography.body, color: Colors.error, padding: Spacing.md, backgroundColor: Colors.errorBg, borderRadius: Radius.md },
});

export function RecoveryScreen({ title, subtitle, progress, onBack, busy, covered, onResume, children }: {
  title: string; subtitle?: string; progress?: string; onBack: () => void; busy?: boolean;
  covered?: boolean; onResume?: () => void; children: ReactNode;
}) {
  const scroll = useRef<ScrollView>(null);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [title, progress]);
  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <PressScale accessibilityRole="button" accessibilityLabel="Go back" disabled={busy} onPress={onBack} contentStyle={styles.back}>
            <Ionicons name="arrow-back" size={22} color={Colors.text1} />
          </PressScale>
          <Text style={styles.brand}>T Pay</Text>
          <Text style={styles.testnet}>Arc Testnet</Text>
        </View>
        <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {covered ? <View style={recoveryStyles.card}>
            <Ionicons name="eye-off-outline" size={28} color={Colors.primary} />
            <Text style={recoveryStyles.heading}>Recovery details hidden</Text>
            <Text style={recoveryStyles.body}>Make sure your screen is private before continuing. Sensitive fields have been cleared.</Text>
            <Button label="Continue privately" onPress={onResume} />
          </View> : <>
            <View style={styles.intro}>
              {progress ? <Text style={styles.progress}>{progress}</Text> : null}
              <Text accessibilityRole="header" style={recoveryStyles.title}>{title}</Text>
              {subtitle ? <Text style={recoveryStyles.body}>{subtitle}</Text> : null}
            </View>
            {children}
          </>}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function RecoveryNotice({ children, warning = false }: { children: ReactNode; warning?: boolean }) {
  return <View style={[styles.notice, warning && styles.warning]}>
    <Ionicons name={warning ? 'warning-outline' : 'information-circle-outline'} size={19} color={warning ? Colors.warning : Colors.primary} />
    <Text style={[recoveryStyles.caption, styles.flex]}>{children}</Text>
  </View>;
}
export function BrowserWalletNotice() {
  return Platform.OS === 'web' ? <RecoveryNotice warning>Browser preview only. This wallet disappears when the tab reloads or closes. Use test assets only and keep your recovery backup offline.</RecoveryNotice> : null;
}

export function SecretInput({ label, value, onChangeText, placeholder = 'Enter from your offline backup', multiline = false, editable = true }: {
  label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; multiline?: boolean; editable?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <Input
      label={label}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      secureTextEntry={!visible}
      multiline={visible && multiline}
      style={visible && multiline ? styles.multiline : undefined}
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      autoComplete="off"
      textContentType="none"
      importantForAutofill="noExcludeDescendants"
      editable={editable}
      keyboardType="default"
      contextMenuHidden={false}
      rightIcon={
        <PressScale accessibilityRole="button" accessibilityLabel={`${visible ? 'Hide' : 'Show'} ${label}`}
          onPress={() => setVisible(!visible)} contentStyle={styles.reveal}>
          <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={20} color={Colors.text2} />
        </PressScale>
      }
    />
  );
}

export function RecoveryWords({ words, visible }: { words: string[]; visible: boolean }) {
  return <View style={styles.words}>
    {words.map((word, index) => <View key={index} style={styles.word}>
      <Text style={styles.wordIndex}>{index + 1}</Text>
      <Text selectable={false} style={styles.wordText}>{visible ? word : '------'}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg }, flex: { flex: 1 },
  header: { width: '100%', maxWidth: 520, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: Spacing.md, padding: Layout.screenPadding },
  back: { width: 44, height: 44, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface },
  brand: { ...Typography.cardTitle, color: Colors.text1, flex: 1 },
  testnet: { ...Typography.label, color: Colors.text2 },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', padding: Layout.screenPadding, paddingTop: Spacing.sm, paddingBottom: Spacing.xxl, gap: Spacing.lg },
  intro: { gap: Spacing.sm }, progress: { ...Typography.label, color: Colors.primary },
  notice: { flexDirection: 'row', gap: Spacing.sm, padding: Spacing.md, backgroundColor: Colors.elevated, borderRadius: Radius.md },
  warning: { backgroundColor: Colors.warningBg },
  multiline: { minHeight: 130 },
  reveal: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  words: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  word: { flexBasis: '45%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: 12, borderRadius: Radius.sm, backgroundColor: Colors.elevated },
  wordIndex: { ...Typography.label, color: Colors.text3, width: 20 },
  wordText: { fontFamily: FontFamily.bodyMedium, fontSize: 14, color: Colors.text1, flexShrink: 1 },
});
