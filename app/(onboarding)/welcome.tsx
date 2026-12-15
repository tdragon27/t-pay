import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LaunchBrand } from '@/components/motion/LaunchExperience';
import { Button } from '@/components/ui/Button';
import { Colors, Typography } from '@/constants/theme';

export default function WelcomeScreen() {
  const router = useRouter();
  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <LaunchBrand welcome />
        <View style={styles.actions}>
          <Button label="Create New Wallet" onPress={() => router.push('/(onboarding)/create-wallet')} />
          <Button
            variant="secondary"
            label="Import Existing Wallet"
            onPress={() => router.push('/(onboarding)/import-wallet')}
          />
          <Text style={styles.disclaimer}>
            Testnet assets only. You control your keys and recovery phrase.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  content: { flexGrow: 1, minHeight: 550 },
  actions: { width: '100%', maxWidth: 480, alignSelf: 'center', padding: 20, paddingTop: 6, gap: 12 },
  disclaimer: { ...Typography.bodySmall, textAlign: 'center', color: Colors.text2, paddingHorizontal: 22 },
});
