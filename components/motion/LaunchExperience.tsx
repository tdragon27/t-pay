import React from 'react';
import { Image, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TpayMark } from '@/components/brand/TpayMark';
import { Colors, FontFamily, Typography } from '@/constants/theme';

export function LaunchBrand({ welcome = false }: { welcome?: boolean }) {
  const { width, height } = useWindowDimensions();
  const size = Math.min(width * 0.58, height * (welcome ? 0.21 : 0.29), 238);
  return (
    <View style={styles.hero}>
      <Image
        source={require('../../assets/brand/launch-tide.jpg')}
        accessible={false}
        resizeMode="stretch"
        fadeDuration={0}
        style={[styles.tide, welcome && styles.welcomeTide]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={[Colors.bg, 'rgba(0,23,19,0)', 'rgba(0,23,19,0)', Colors.bg]}
        locations={[0, 0.57, 0.87, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View style={welcome && styles.raised}>
        <TpayMark size={size} />
        <Text style={[styles.title, { fontSize: size * 0.285 }]}>T Pay</Text>
      </View>
      <Text style={styles.network}>Arc Testnet</Text>
    </View>
  );
}

export function LaunchExperience() {
  return (
    <SafeAreaView style={styles.screen}>
      <LaunchBrand />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  hero: {
    flex: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  tide: { position: 'absolute', width: '100%', height: '53%', bottom: 0 },
  welcomeTide: { height: '61%' },
  raised: { marginBottom: '18%' },
  title: {
    color: Colors.white,
    fontFamily: FontFamily.displayBold,
    letterSpacing: -1.4,
    textAlign: 'center',
  },
  network: { ...Typography.cardTitle, color: Colors.text1, position: 'absolute', bottom: 18 },
});
