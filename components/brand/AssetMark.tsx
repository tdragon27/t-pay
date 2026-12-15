import React from 'react';
import { StyleSheet } from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { SupportedArcTokenSymbol } from '@/constants/tokens';
import { Colors } from '@/constants/theme';

export function AssetMark({ symbol }: { symbol: SupportedArcTokenSymbol }) {
  const btc = symbol === 'cirBTC';
  return (
    <LinearGradient colors={btc ? ['#FFC042', '#FF9300'] : ['#179CFF', '#005DE2']} style={styles.mark}>
      <FontAwesome
        name={btc ? 'bitcoin' : symbol === 'EURC' ? 'euro' : 'dollar'}
        size={btc ? 22 : 20}
        color={Colors.white}
        style={btc && styles.btc}
      />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  mark: { width: 37, height: 37, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  btc: { transform: [{ rotate: '14deg' }] },
});
