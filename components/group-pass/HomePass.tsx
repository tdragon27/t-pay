import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { MintTide } from '@/components/brand/MintGlass';
import { PressScale } from '@/components/ui/PressScale';
import { Colors, Typography } from '@/constants/theme';
import { groupSession, listMyPasses, loadGroupPass } from '@/services/groupPassClient';
import { sponsorRequest } from '@/services/sponsoredPass';
import { passBenefit } from './passBenefit';

type Preview = {
  wallet: string;
  name: string;
  route: string;
  number: number;
  benefit: ReturnType<typeof passBenefit>;
};

export function HomePass({ address, hidden }: { address?: string | null; hidden: boolean }) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview>();
  useFocusEffect(
    useCallback(() => {
      let current = true;
      let expiry: ReturnType<typeof setTimeout> | undefined;
      setPreview(undefined);
      async function load() {
        if (!address) return;
        const session = groupSession(address);
        if (!session) return;
        const passes = await listMyPasses(session);
        const next = passes.find((p) => !p.refunded && !p.checkedAt && p.dueAt + 86_400_000 > Date.now());
        if (!current || !next) return;
        const group = await loadGroupPass(next.id, session);
        const seat = group.seats.find(
          (t) =>
            t.invoiceId === next.invoiceId &&
            t.paid &&
            t.mine &&
            !t.checkedIn &&
            !t.refunded &&
            !t.refundPending &&
            t.code,
        );
        if (!current || !seat || group.admissionsEnd <= Date.now()) return;
        const item = {
          wallet: address,
          name: group.name,
          number: seat.number,
          route: '/group-pass/' + group.id + '?seat=' + seat.invoiceId,
        };
        setPreview({ ...item, benefit: null });
        const status = await sponsorRequest(group, session, { action: 'status' }).catch(() => undefined);
        if (!current) return;
        const benefit = passBenefit(seat, status);
        setPreview({ ...item, benefit });
        let deadline = Math.min(group.admissionsEnd, benefit?.expires ?? Infinity);
        function checkExpiry() {
          if (!current) return;
          const now = Date.now();
          if (now >= group.admissionsEnd) {
            setPreview(undefined);
            return;
          }
          if (now >= deadline) {
            setPreview({ ...item, benefit: null });
            deadline = group.admissionsEnd;
          }
          expiry = setTimeout(checkExpiry, Math.min(2147483647, deadline - now));
        }
        checkExpiry();
      }
      // Missing configuration or a signed-out session must not block Home or prompt a signature.
      void load().catch(() => undefined);
      return () => {
        current = false;
        clearTimeout(expiry);
      };
    }, [address]),
  );
  if (!preview || preview.wallet !== address || hidden) return null;
  return (
    <PressScale
      contentStyle={styles.pass}
      accessibilityRole="button"
      onPress={() => router.push(preview.route as any)}
    >
      <MintTide />
      <Ionicons name="ticket-outline" size={34} color={Colors.white} />
      <View style={styles.details}>
        <Text numberOfLines={1} style={styles.name}>
          {preview.name}
        </Text>
        <Text style={styles.caption}>
          {preview.benefit
            ? 'Sponsored · up to ' + preview.benefit.limit + ' USDC'
            : 'Group Pass · Seat ' + preview.number}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={24} color={Colors.white} />
    </PressScale>
  );
}
const styles = StyleSheet.create({
  pass: {
    minHeight: 72,
    padding: 13,
    borderRadius: 17,
    backgroundColor: Colors.surface,
    overflow: 'hidden',
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#74BBA5',
  },
  details: { flex: 1, paddingRight: 14 },
  name: { ...Typography.sectionTitle, color: Colors.white },
  caption: { ...Typography.bodySmall, color: Colors.text1, marginTop: 2 },
});
