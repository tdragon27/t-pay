import React, { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { MintTide } from '@/components/brand/MintGlass';
import { TpayMark } from '@/components/brand/TpayMark';
import { Colors, FontFamily, Typography } from '@/constants/theme';
import type { SponsorState } from '@/utils/sponsoredPass';
import { passBenefit } from './passBenefit';
import { Button } from '@/components/ui/Button';
import { displayGroupAmount, GROUP_EXPLORER, type GroupPass, type GroupSeat } from '@/utils/groupPass';
import { consentToScan, describeGroupError, type Session } from '@/services/groupPassClient';
import { prepareRefund, sendAction, confirmRefund, type PassAction } from '@/services/groupPassActions';
import { copyToClipboard } from '@/utils/copyToClipboard';
import { GroupFeedback, groupStyles as s, PassQRCode } from './GroupPassUI';

type Props = { group: GroupPass; seat: GroupSeat; session: Session; refresh: () => void };
export function Ticket({ group, seat, session, refresh, status }: Props & { status?: SponsorState }) {
  const eligible = seat.paid && !seat.refunded && !seat.refundPending;
  const showCode = eligible && !seat.checkedIn && !seat.scan && !!seat.code;
  const benefit = seat.checkedIn || seat.code ? passBenefit(seat, status) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function consent(approve: boolean) {
    setBusy(true);
    setError('');
    try {
      await consentToScan(group.id, seat, approve, session);
      refresh();
    } catch (e) {
      setError(describeGroupError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={styles.stack}>
      <View style={styles.ticket}>
        <View style={styles.art}>
          <MintTide inverted />
        </View>
        <View style={styles.front}>
          <TpayMark size={64} />
          <Text style={styles.name} accessibilityRole="header">
            {group.name}
          </Text>
          <View style={s.row}>
            <Text style={styles.seat}>Seat {String(seat.number).padStart(2, '0')}</Text>
            {eligible ? (
              <View style={styles.badge}>
                <Ionicons name="checkmark" size={20} color={Colors.primary} />
                <Text style={styles.paid}>{seat.checkedIn ? 'Checked in' : 'Paid'}</Text>
              </View>
            ) : null}
          </View>
          {seat.refunded || seat.refundPending ? (
            <GroupFeedback variant="error">
              {seat.refunded ? 'Refunded' : 'Refund pending. Admission paused.'}
            </GroupFeedback>
          ) : seat.checkedIn ? (
            <GroupFeedback>Checked in · {new Date(seat.checkedAt!).toLocaleString()}</GroupFeedback>
          ) : !eligible || !seat.code ? (
            <GroupFeedback>Check-in closed</GroupFeedback>
          ) : seat.scan ? (
            seat.scan.approved ? (
              <GroupFeedback>Confirmed. Wait for the desk to admit you.</GroupFeedback>
            ) : (
              <>
                <Text style={s.label}>Did staff just scan this pass?</Text>
                <Text style={s.copy}>Only confirm if you are at the door. This will use your pass.</Text>
                <Button label="Yes, check me in" loading={busy} onPress={() => void consent(true)} />
                <Button
                  label="Reject scan"
                  variant="danger"
                  disabled={busy}
                  onPress={() => void consent(false)}
                />
              </>
            )
          ) : (
            <>
              <PassQRCode value={seat.code} label={`Check-in QR for seat ${seat.number}`} />
              <Text style={styles.show}>Show at check-in</Text>
              <Text style={styles.hint}>Keep this screen open to confirm the scan.</Text>
            </>
          )}
        </View>
        {benefit ? (
          <View>
            <LinearGradient
              colors={['#BCFFED', '#82E4C4', '#5AC5A6', '#A0FFE0']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0.65 }}
              style={styles.stub}
            >
              <Text style={styles.sponsored}>Sponsored Pass</Text>
              <Text style={styles.amount}>Up to {benefit.limit} USDC</Text>
              <Text style={styles.condition}>
                {seat.checkedIn ? 'Available at the participating shop' : 'Available after check-in'}
              </Text>
            </LinearGradient>
            <View style={styles.perforation} />
            <View style={[styles.notch, { left: -18 }]} />
            <View style={[styles.notch, { right: -18 }]} />
          </View>
        ) : null}
      </View>
      {showCode ? (
        <Button
          label="Copy check-in code"
          icon={<Ionicons name="copy-outline" size={23} color={Colors.bg} />}
          onPress={() => void copyToClipboard(seat.code!, { successMessage: 'Check-in code copied' })}
        />
      ) : null}
      {error ? <GroupFeedback variant="error">{error}</GroupFeedback> : null}
      {seat.paymentHash ? (
        <Button
          variant="ghost"
          label="View Arc receipt"
          onPress={() => void Linking.openURL(`${GROUP_EXPLORER}/tx/${seat.paymentHash}`)}
        />
      ) : null}
    </View>
  );
}

export function Refund({ group, seat, session, refresh }: Props) {
  const [review, setReview] = useState<PassAction>();
  const [opened, setOpened] = useState(false);
  const [hash, setHash] = useState<`0x${string}`>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (hash || review) {
        const tx = hash ?? (await sendAction(session, review!, setHash));
        await confirmRefund(group.id, seat.invoiceId, tx, session);
        setReview(undefined);
      } else setReview(await prepareRefund(group, seat, session));
    } catch (e) {
      setError(describeGroupError(e));
    } finally {
      setBusy(false);
      refresh();
    }
  }
  if (seat.refunded || seat.checkedIn || !seat.payer) return null;
  if (!opened)
    return (
      <Button
        variant="ghost"
        label={seat.refundPending ? 'Resume refund' : 'Refund ticket'}
        onPress={() => setOpened(true)}
      />
    );
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.label}>Return {displayGroupAmount(seat.amount)} USDC to the original payer</Text>
      <Text style={s.mono}>{seat.payer}</Text>
      <Text style={s.caption}>
        From your organizer wallet on Arc Testnet. Reviewing pauses admission for up to 3 minutes.{' '}
        {review ? 'Estimated fee: ' + review.fee : ''}
      </Text>
      {hash ? (
        <Button
          variant="secondary"
          label="View transaction"
          onPress={() => void Linking.openURL(`${GROUP_EXPLORER}/tx/${hash}`)}
        />
      ) : null}
      <Button
        label={hash ? 'Check refund' : review ? 'Confirm refund' : 'Review refund'}
        loading={busy}
        onPress={() => void submit()}
      />
      {!hash ? (
        <Button
          variant="ghost"
          label="Cancel"
          disabled={busy}
          onPress={() => {
            setReview(undefined);
            setOpened(false);
            setError('');
          }}
        />
      ) : null}
      {error ? <GroupFeedback variant="error">{error}</GroupFeedback> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  ticket: {
    borderWidth: 1,
    borderColor: '#72CBB4',
    borderRadius: 27,
    overflow: 'hidden',
    backgroundColor: '#00251F',
  },
  art: { position: 'absolute', top: 0, left: 0, right: 0, height: 130 },
  front: { padding: 22, gap: 12 },
  name: {
    color: Colors.white,
    fontSize: 36,
    lineHeight: 41,
    letterSpacing: -1,
    fontFamily: FontFamily.displayBold,
  },
  seat: { ...Typography.sectionTitle, color: Colors.text1 },
  badge: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: Colors.primary,
    flexDirection: 'row',
    paddingVertical: 4,
    paddingHorizontal: 12,
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.bg,
  },
  paid: { ...Typography.cardTitle, color: Colors.primary },
  show: { ...Typography.cardTitle, color: Colors.text1, textAlign: 'center' },
  hint: { ...Typography.bodySmall, color: Colors.text2, textAlign: 'center', marginTop: -6 },
  stub: { paddingHorizontal: 26, paddingVertical: 21, gap: 4 },
  sponsored: { ...Typography.sectionTitle, color: Colors.bg },
  amount: { fontFamily: FontFamily.displayBold, letterSpacing: -0.8, fontSize: 32, color: Colors.bg },
  condition: { ...Typography.body, color: Colors.bg },
  perforation: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: Colors.bg,
  },
  notch: {
    position: 'absolute',
    width: 36,
    height: 36,
    borderRadius: 18,
    top: -18,
    backgroundColor: Colors.bg,
  },
});
