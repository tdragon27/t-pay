import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/** A shallow engraved T, using fixed geometry rather than a 3D runtime. */
export function EngravedMark() {
  const glyph = 'M8 10 H56 V22 H39 V58 H25 V22 H8 Z';
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={styles.mark}
    >
      <Svg width={64} height={68} viewBox="0 0 64 68">
        <Path
          d={glyph}
          fill="none"
          stroke="rgba(108,244,213,0.18)"
          strokeWidth={1}
          transform="translate(0 1)"
        />
        <Path d={glyph} fill="#205248" stroke="rgba(0,0,0,0.48)" strokeWidth={1} />
      </Svg>
    </View>
  );
}
const styles = StyleSheet.create({
  mark: { position: 'absolute', right: 18, top: 58, opacity: 0.72 },
});
