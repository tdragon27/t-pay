import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Redirect } from 'expo-router';
import { useWalletStore } from '@/store/walletStore';

export default function IndexRoute() {
  const { isLoaded, address } = useWalletStore();

  if (!isLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: '#001713', alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color="#6CF4D5" />
      </View>
    );
  }

  return <Redirect href={address ? '/(tabs)/home' : '/(onboarding)/welcome'} />;
}
