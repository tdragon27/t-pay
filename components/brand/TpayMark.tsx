import React from 'react';
import { Image } from 'react-native';

export function TpayMark({ size = 64 }: { size?: number }) {
  return (
    <Image
      source={require('../../assets/splash-icon.png')}
      accessible={false}
      resizeMode="contain"
      fadeDuration={0}
      style={{ width: size, height: size, marginVertical: -size * 0.045 }}
    />
  );
}
