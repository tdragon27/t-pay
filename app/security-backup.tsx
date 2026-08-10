import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { safeBack } from '@/utils/navigation';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Colors, FontSize, Radius, Spacing } from '@/constants/theme';
import {
  ADVANCED_SECRET_WORD_COUNT,
  BIP39_RECOVERY_WORD_COUNT,
  hasAdvancedRecoveryPassphrase,
  loadSeedPhrase,
} from '@/lib/wallet';
import { notifySecurityEvent } from '@/services/notificationService';

const BACKUP_CONFIRMED_KEY = 'tpay_backup_confirmed_v1';

export default function SecurityBackupScreen() {
  const router = useRouter();
  const [hasSeed, setHasSeed] = useState(false);
  const [advancedRecovery, setAdvancedRecovery] = useState(false);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);

  async function hydrate() {
    setLoading(true);
    try {
      const [seed, confirmed, advanced] = await Promise.all([
        loadSeedPhrase(),
        AsyncStorage.getItem(BACKUP_CONFIRMED_KEY),
        hasAdvancedRecoveryPassphrase(),
      ]);
      setHasSeed(Boolean(seed));
      setBackupConfirmed(confirmed === 'true');
      setAdvancedRecovery(advanced);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    hydrate();
  }, []);

  async function handleBackupConfirmed() {
    await AsyncStorage.setItem(BACKUP_CONFIRMED_KEY, 'true');
    setBackupConfirmed(true);
    await notifySecurityEvent('Recovery backup confirmed', 'Recovery backup checklist was marked complete.');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }

  const checklist = [
    { label: `${BIP39_RECOVERY_WORD_COUNT}-word recovery phrase exists on this device`, ok: hasSeed },
    ...(advancedRecovery ? [{ label: `${ADVANCED_SECRET_WORD_COUNT} secret recovery words are required for this wallet`, ok: true }] : []),
    { label: 'Backup Checklist confirmed', ok: backupConfirmed },
    { label: 'Never share seed/private key with support or strangers', ok: true },
    { label: 'Testnet only: do not store mainnet funds here yet', ok: true },
  ];

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconBtn}>
          <Ionicons name="arrow-back" size={22} color={Colors.text1} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Recovery & Backup</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Card style={styles.heroCard}>
          <Text style={styles.heroEyebrow}>Self-custody recovery</Text>
          <Text style={styles.heroTitle}>
            {advancedRecovery
              ? `${BIP39_RECOVERY_WORD_COUNT} words + ${ADVANCED_SECRET_WORD_COUNT} secret recovery words`
              : `${BIP39_RECOVERY_WORD_COUNT}-word recovery phrase`}
          </Text>
          <Text style={styles.heroSub}>
            {advancedRecovery
              ? 'Your secret recovery words are never stored by T Pay. Keep them separately from your 24-word phrase.'
              : 'Keep this phrase offline. T Pay never sends your recovery phrase or private key to a server.'}
          </Text>
        </Card>

        <Card style={styles.recoveryCard}>
          <View style={styles.recoveryIcon}>
            <Ionicons name={advancedRecovery ? 'key-outline' : 'shield-checkmark-outline'} size={21} color={Colors.primary} />
          </View>
          <View style={styles.recoveryCopy}>
            <Text style={styles.recoveryTitle}>{advancedRecovery ? 'Advanced recovery is enabled' : 'Standard recovery is enabled'}</Text>
            <Text style={styles.recoveryText}>
              {advancedRecovery
                ? 'Restoring this wallet requires all 24 phrase words and all 3 secret recovery words. The 3 secret words cannot be shown again by T Pay.'
                : 'This wallet can be restored with its 24-word recovery phrase.'}
            </Text>
          </View>
        </Card>

        <Card style={styles.cardGap}>
          <Text style={styles.sectionTitle}>Recovery checklist</Text>
          {checklist.map((item, index) => (
            <View key={item.label} style={[styles.checkRow, index < checklist.length - 1 && styles.rowBorder]}>
              <Ionicons name={item.ok ? 'checkmark-circle' : 'ellipse-outline'} size={21} color={item.ok ? Colors.success : Colors.text3} />
              <Text style={styles.checkLabel}>{item.label}</Text>
            </View>
          ))}
          <Button label={backupConfirmed ? 'Recovery Confirmed' : 'I have backed up my recovery kit'} disabled={backupConfirmed || loading} onPress={handleBackupConfirmed} />
        </Card>

        <Card style={styles.warningCard}>
          <Ionicons name="warning-outline" size={20} color={Colors.warning} />
          <Text style={styles.warningText}>Recovery words protect restoration only. They do not protect an unlocked phone or a leaked private key. Never share them with anyone.</Text>
        </Card>

        <Card style={styles.cardGap}>
          <Text style={styles.sectionTitle}>Export policy</Text>
          <Text style={styles.bodyText}>Clipboard export is disabled to reduce accidental exposure. Keep your recovery kit offline and use this testnet wallet only for test assets.</Text>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: Spacing.md, paddingBottom: Spacing.sm },
  iconBtn: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  headerTitle: { color: Colors.text1, fontSize: FontSize.lg, fontWeight: '800' },
  content: { padding: Spacing.md, gap: Spacing.md, paddingBottom: Spacing.xxl },
  heroCard: { gap: 10, backgroundColor: '#19140D', borderColor: 'rgba(255,181,71,0.28)' },
  heroEyebrow: { color: Colors.warning, fontSize: FontSize.xs, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  heroTitle: { color: Colors.text1, fontSize: 24, lineHeight: 30, fontWeight: '800' },
  heroSub: { color: Colors.text2, fontSize: FontSize.sm, lineHeight: 20 },
  recoveryCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, backgroundColor: Colors.primaryGlow, borderColor: 'rgba(53,213,244,0.24)' },
  recoveryIcon: { width: 40, height: 40, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(53,213,244,0.12)' },
  recoveryCopy: { flex: 1, gap: 3 },
  recoveryTitle: { color: Colors.text1, fontSize: FontSize.md, fontWeight: '800' },
  recoveryText: { color: Colors.text2, fontSize: FontSize.sm, lineHeight: 20 },
  cardGap: { gap: 12 },
  sectionTitle: { color: Colors.text1, fontSize: FontSize.md, fontWeight: '800' },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#1E1E2A' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 },
  checkLabel: { color: Colors.text1, fontSize: FontSize.sm, flex: 1 },
  warningCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: Colors.warningBg, borderColor: 'rgba(255,181,71,0.28)' },
  warningText: { color: Colors.warning, fontSize: FontSize.sm, lineHeight: 20, flex: 1 },
  bodyText: { color: Colors.text2, fontSize: FontSize.sm, lineHeight: 20 },
});






