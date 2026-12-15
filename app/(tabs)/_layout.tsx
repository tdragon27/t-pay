import React from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useWalletStore } from '@/store/walletStore';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, FontFamily } from '@/constants/theme';

function TabIcon({ name, focused }: { name: keyof typeof Ionicons.glyphMap; focused: boolean }) {
  return (
    <View style={styles.iconWrap}>
      <View style={styles.iconBubble}>
        <Ionicons name={name} size={25} color={focused ? Colors.primary : Colors.text1} />
      </View>
    </View>
  );
}

function TabBackground() {
  return <LinearGradient colors={['#0B4035', '#00251F', '#001D19']} style={styles.background} />;
}

export default function TabsLayout() {
  const address = useWalletStore(state => state.address);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const webTabWidth = Math.min(width, 480);
  const webTabOffset = Math.max(0, (width - webTabWidth) / 2);

  return (
    <Tabs key={address}
      screenOptions={{
        headerShown: false,
        lazy: true,
        tabBarStyle: [
          styles.tabBar,
          { height: 64 + insets.bottom, paddingBottom: insets.bottom + 4 },
          Platform.OS === 'web' ? { width: webTabWidth, left: webTabOffset, right: undefined } : undefined,
        ],
        tabBarItemStyle: styles.tabItem,
        tabBarShowLabel: true,
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.text1,
        tabBarLabelStyle: styles.tabLabel,
        tabBarIconStyle: styles.tabIcon,
        tabBarBackground: () => <TabBackground />,
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Home',
          tabBarIcon: ({ focused }) => <TabIcon name={focused ? 'home' : 'home-outline'} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="portfolio"
        options={{
          title: 'Activity',
          tabBarIcon: ({ focused }) => <TabIcon name="reorder-three-outline" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="merchant"
        options={{
          title: 'Merchant',
          tabBarIcon: ({ focused }) => (
            <TabIcon name={focused ? 'storefront' : 'storefront-outline'} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ focused }) => (
            <TabIcon name={focused ? 'person' : 'person-outline'} focused={focused} />
          ),
        }}
      />

      <Tabs.Screen name="scan-tab" options={{ href: null }} />
      <Tabs.Screen name="pay-hub" options={{ href: null }} />
      <Tabs.Screen name="earn" options={{ href: null }} />
      <Tabs.Screen name="markets" options={{ href: null }} />
      <Tabs.Screen name="more" options={{ href: null }} />
      <Tabs.Screen name="portfolio_v2" options={{ href: null }} />
      <Tabs.Screen name="recurring" options={{ href: null }} />
      <Tabs.Screen name="invoices" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 6,
    paddingHorizontal: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#599F8E',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: 'transparent',
    overflow: 'hidden',
    elevation: 0,
  },
  background: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: Colors.bg,
  },
  tabItem: {
    minHeight: 54,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tabIcon: { marginBottom: 0 },
  iconWrap: {
    width: 36,
    height: 31,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  iconBubble: {
    width: 39,
    height: 29,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 12,
    lineHeight: 16,
    includeFontPadding: false,
    marginTop: 1,
  },
});
