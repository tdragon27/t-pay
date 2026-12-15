import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { SponsoredPass } from '@/components/group-pass/SponsoredPass';
import { Ticket, Refund } from '@/components/group-pass/GroupTickets';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {
  GroupFeedback,
  GroupPassScreen,
  PassQRCode,
  groupStyles as s,
} from '@/components/group-pass/GroupPassUI';
import {
  estimateFee,
  seatTransaction,
  checkInGroupPass,
  connectGroupWallet,
  describeGroupError,
  GroupApiError,
  groupPassHealth,
  groupPassOrigin,
  groupSession,
  hasBrowserGroupWallet,
  loadGroupPass,
  payGroupSeat,
  reconcileGroupSeat,
} from '@/services/groupPassClient';
import { useWalletStore } from '@/store/walletStore';
import { copyToClipboard } from '@/utils/copyToClipboard';
import {
  displayGroupAmount,
  GROUP_EXPLORER,
  isGroupHash,
  type GroupHash,
  type GroupPass,
  type GroupSeat,
} from '@/utils/groupPass';

type WalletKind = 'tpay' | 'browser';
type Pending = { invoiceId: string; hash: GroupHash };
const pendingKey = (id: string, address: string) => `tpay_group_payment_v1_${id}_${address.toLowerCase()}`;

export default function GroupPassCheckout() {
  const params = useLocalSearchParams<{
    id: string;
    desk?: string;
    seat?: string;
    order?: string;
    sponsor?: string;
  }>();
  const id = isGroupHash(params.id) ? (params.id.toLowerCase() as GroupHash) : null;
  const focused = useIsFocused();
  const desk = params.desk === '1';
  const order = isGroupHash(params.order) ? (params.order.toLowerCase() as GroupHash) : undefined;
  const invited = params.sponsor === '1';
  const checkout = !!params.order || invited;
  const deviceAddress = useWalletStore((state) => state.address);
  const [group, setGroup] = useState<GroupPass | null>(null);
  const [wallet, setWallet] = useState('');
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [outcome, setOutcome] = useState<'success' | 'info' | 'error'>('info');
  const [scan, setScan] = useState<{ key: string; value: string; expires: number }>();
  const [fee, setFee] = useState('');
  const session = wallet ? groupSession(wallet) : undefined;
  const [selectedId, setSelectedId] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [publicOrigin, setPublicOrigin] = useState('');
  const [code, setCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const running = useRef(false);
  const pollVersion = useRef(0);
  const shareLink = group ? `${publicOrigin || groupPassOrigin()}/group-pass/${group.id}` : '';
  const selected = group?.seats.find((seat) => seat.invoiceId === selectedId);
  const isOrganizer = Boolean(group && wallet && group.merchant.toLowerCase() === wallet.toLowerCase());
  const expired = Boolean(group && Date.now() >= group.dueAt);

  const failure = useCallback((cause: unknown) => {
    if (cause instanceof GroupApiError && cause.status === 401) {
      setWallet('');
      setGroup(
        (current) =>
          current && {
            ...current,
            seats: current.seats.map(({ mine: _mine, code: _code, ...seat }) => seat),
          },
      );
    }
    setError(describeGroupError(cause));
  }, []);

  const hydrate = useCallback(
    async (address?: string) => {
      if (!id) {
        setError('This Group Pass link is invalid.');
        setBooting(false);
        return;
      }
      const version = ++pollVersion.current;
      try {
        const result = await loadGroupPass(id, address ? groupSession(address) : undefined);
        if (pollVersion.current === version) setGroup(result);
      } catch (cause) {
        if (pollVersion.current === version) failure(cause);
      } finally {
        if (pollVersion.current === version) setBooting(false);
      }
    },
    [id, failure],
  );

  async function loadPending(address: string) {
    if (!id) return;
    try {
      const saved = await AsyncStorage.getItem(pendingKey(id, address));
      const parsed = saved ? JSON.parse(saved) : null;
      setPending(parsed && typeof parsed.invoiceId === 'string' && isGroupHash(parsed.hash) ? parsed : null);
    } catch {
      setPending(null);
    }
  }

  useEffect(() => {
    setScan(undefined);
    setWallet('');
    setPending(null);
    setGroup(null);
    setSelectedId('');
    setError('');
    setMessage('');
    setBooting(true);
    try {
      const session = groupSession(deviceAddress);
      if (session) {
        setWallet(session.address);
        void loadPending(session.address);
      }
      void hydrate(session?.address);
    } catch (cause) {
      failure(cause);
      setBooting(false);
    }
    return () => {
      pollVersion.current++;
    };
  }, [id, deviceAddress, hydrate, failure]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    void groupPassHealth()
      .then(({ site }) => {
        if (active) setPublicOrigin(site);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    if (!group?.id || !focused) return;
    let refreshing = false;
    const timer = setInterval(
      () => {
        if (!running.current && !refreshing) {
          refreshing = true;
          void hydrate(wallet).finally(() => {
            refreshing = false;
          });
        }
      },
      desk ? 4000 : 2500,
    );
    return () => clearInterval(timer);
  }, [group?.id, wallet, hydrate, focused, desk]);
  useEffect(() => {
    if (!message || outcome !== 'success') return;
    const timeout = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(timeout);
  }, [message, outcome]);

  function start() {
    if (running.current) return false;
    pollVersion.current++;
    running.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    return true;
  }
  function finish() {
    running.current = false;
    setBusy(false);
  }
  function requireSession() {
    const session = wallet && groupSession(wallet);
    if (!session) throw new GroupApiError('Connect and verify your wallet first.', 401);
    return session;
  }

  async function connect(next: WalletKind) {
    if (!start()) return;
    try {
      const session = await connectGroupWallet(next);
      setSelectedId('');
      setScan(undefined);
      setCode('');
      setScanning(false);
      setFee('');
      setWallet(session.address);
      await loadPending(session.address);
      await hydrate(session.address);
    } catch (cause) {
      failure(cause);
    } finally {
      finish();
    }
  }

  async function pay(seat: GroupSeat) {
    if (!group || pending || !start()) return;
    try {
      const result = await payGroupSeat(group, seat, requireSession(), async (hash) => {
        const record = { invoiceId: seat.invoiceId, hash };
        setPending(record);
        await AsyncStorage.setItem(pendingKey(group.id, wallet), JSON.stringify(record)).catch(
          () => undefined,
        );
      });
      setGroup(result);
      setPending(null);
      setSelectedId('');
      await AsyncStorage.removeItem(pendingKey(group.id, wallet)).catch(() => undefined);
    } catch (cause) {
      failure(cause);
    } finally {
      finish();
    }
  }
  async function verifyPayment() {
    if (!id || !pending || !start()) return;
    try {
      const result = await reconcileGroupSeat(id, pending.invoiceId, requireSession(), pending.hash);
      setGroup(result);
      setPending(null);
      setSelectedId('');
      await AsyncStorage.removeItem(pendingKey(id, wallet)).catch(() => undefined);
    } catch (cause) {
      failure(cause);
    } finally {
      finish();
    }
  }

  useEffect(() => {
    if (!scan || !focused) return;
    let active = true;
    let checking = false;
    const timer = setInterval(async () => {
      if (checking || !active || !id) return;
      checking = true;
      try {
        if (Date.now() > scan.expires)
          throw new Error('Scan expired. Ask the guest to show their pass again.');
        const result = await checkInGroupPass(id, scan.value, requireSession(), scan.key);
        if (!active || result.status === 'waiting') return;
        setScan(undefined);
        setError('');
        showResult(result);
        void hydrate(wallet);
      } catch (e) {
        if (active) {
          setScan(undefined);
          setMessage('');
          failure(e);
        }
      } finally {
        checking = false;
      }
    }, 1400);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [scan, id, wallet, focused]);
  function showResult(result: Awaited<ReturnType<typeof checkInGroupPass>>) {
    const time = result.time ? new Date(result.time).toLocaleTimeString() : '';
    setOutcome(result.status === 'checked_in' ? 'success' : result.status === 'waiting' ? 'info' : 'error');
    setMessage(
      result.status === 'checked_in'
        ? `ADMIT · Seat ${result.seat} · ${time}`
        : result.status === 'already_checked_in'
          ? `ALREADY USED · Seat ${result.seat} · ${time}. Do not admit.`
          : `Seat ${result.seat} · Waiting for guest confirmation. Do not admit yet.`,
    );
  }
  async function choose(seat: GroupSeat) {
    if (!group || !start()) return;
    setSelectedId(seat.invoiceId);
    setFee('');
    try {
      setFee(await estimateFee(await seatTransaction(group, seat, requireSession().address)));
    } catch (e) {
      failure(e);
    } finally {
      finish();
    }
  }
  async function redeem(value: string) {
    if (!id || !isOrganizer || scan || !start()) return;
    setScanning(false);
    try {
      const result = await checkInGroupPass(id, value, requireSession());
      setCode('');
      showResult(result);
      if (result.status === 'waiting' && result.key && result.expires)
        setScan({ key: result.key, value, expires: result.expires });
      await hydrate(wallet);
    } catch (cause) {
      failure(cause);
    } finally {
      finish();
    }
  }
  async function startCamera() {
    setMessage('');
    setError('');
    try {
      const next = permission?.granted ? permission : await requestPermission();
      if (!next.granted) {
        setError('Camera permission was not granted. You can paste the code below.');
        return;
      }
      setError('');
      setScanning(true);
    } catch {
      setError('Camera is unavailable here. Paste the code below.');
    }
  }

  const tickets = session && !desk && !checkout && group
    ? group.seats.filter((seat) => seat.mine && (!params.seat || seat.invoiceId === params.seat))
    : [];
  if (params.order && !order)
    return (
      <GroupPassScreen title="Invalid invoice" subtitle="Ask the shop for a new QR code.">
        {null}
      </GroupPassScreen>
    );
  return (
    <GroupPassScreen
      ticket={tickets.length > 0}
      title={group?.name ?? 'Group Pass'}
      subtitle={
        checkout
          ? 'Sponsored checkout · Verify your wallet to see this offer.'
          : desk
            ? 'Share your group checkout and admit guests using their paid passes.'
            : 'Choose your seat, pay in test USDC, then show your one-time QR at the door.'
      }
    >
      {selected?.paid && !selected.mine ? (
        <GroupFeedback variant="error">
          Another wallet paid for this seat. Select a different one.
        </GroupFeedback>
      ) : null}
      {booting ? <GroupFeedback>Loading group details…</GroupFeedback> : null}
      {group ? (
        <>
          {session && (!desk || isOrganizer) ? (
            <SponsoredPass
              key={group.id + session.address + (order ?? '')}
              group={group}
              session={session}
              link={shareLink}
              orderId={order}
              desk={desk}
              invited={invited}
              renderTickets={(status) => tickets.map((seat) => (
                <Ticket key={seat.invoiceId} seat={seat} group={group} session={session}
                  status={status} refresh={() => void hydrate(wallet)} />
              ))}
            />
          ) : null}
          <View style={s.card}>
            <View style={s.row}>
              <Text style={s.label}>
                {group.seats.filter((seat) => seat.paid).length}/{group.seats.length} paid
              </Text>
              <Text style={s.label}>
                {group.seats.filter((seat) => seat.checkedIn).length}/{group.seats.length} checked in
              </Text>
            </View>
            <Text style={s.copy}>Ticket organizer</Text>
            <Text style={s.mono} selectable>
              {group.merchant}
            </Text>
            <Text style={s.caption}>
              {expired ? 'Payments closed' : `Pay by ${new Date(group.dueAt).toLocaleString()}`} · USDC
              testnet
            </Text>
          </View>
          {!wallet ? (
            <View style={s.card}>
              <Text style={s.heading}>
                {desk ? 'Verify organizer wallet' : 'Connect to pay or view your pass'}
              </Text>
              <Text style={s.copy}>
                You will sign a message to verify your wallet. Payment is a separate step.
              </Text>
              {deviceAddress ? (
                <Button label="Use T Pay wallet" loading={busy} onPress={() => void connect('tpay')} />
              ) : null}
              {hasBrowserGroupWallet() ? (
                <Button
                  label="Connect browser wallet"
                  variant={deviceAddress ? 'secondary' : 'primary'}
                  loading={busy}
                  onPress={() => void connect('browser')}
                />
              ) : null}
              {!deviceAddress && !hasBrowserGroupWallet() ? (
                <Text style={s.copy}>
                  Open this link in MetaMask’s in-app browser or a browser with a compatible wallet extension.
                  In the T Pay app, scan the group QR with an active testnet wallet.
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={s.card}>
              <Text style={s.label}>Connected wallet</Text>
              <Text style={s.mono} selectable>
                {wallet}
              </Text>
              {deviceAddress && wallet.toLowerCase() !== deviceAddress.toLowerCase() ? (
                <Button
                  label="Switch to T Pay wallet"
                  variant="secondary"
                  loading={busy}
                  onPress={() => void connect('tpay')}
                />
              ) : null}
              {hasBrowserGroupWallet() ? (
                <Button
                  label="Verify browser wallet"
                  variant="ghost"
                  loading={busy}
                  onPress={() => void connect('browser')}
                />
              ) : null}
            </View>
          )}
          {desk && isOrganizer ? (
            <>
              <View style={s.card}>
                <Text style={s.heading}>Ticket revenue</Text>
                <Text style={s.label}>
                  {displayGroupAmount(
                    group.seats.reduce((n, s) => n + (s.paid && !s.refunded ? BigInt(s.amount) : 0n), 0n),
                  )}{' '}
                  USDC net
                </Text>
                <Text style={s.caption}>
                  Refunded{' '}
                  {displayGroupAmount(
                    group.seats.reduce((n, s) => n + (s.refunded ? BigInt(s.amount) : 0n), 0n),
                  )}{' '}
                  USDC · Admission ends {new Date(group.admissionsEnd).toLocaleString()}
                </Text>
              </View>
              <View style={s.card}>
                <Text style={s.heading}>Share one QR with the group</Text>
                <PassQRCode value={shareLink} label="Group checkout QR" />
                <Button
                  label="Copy checkout link"
                  variant="secondary"
                  onPress={() => void copyToClipboard(shareLink, { successMessage: 'Group link copied' })}
                />
              </View>
              <View style={s.card}>
                <Text style={s.heading}>Check in a guest</Text>
                {Platform.OS !== 'web' || (typeof window !== 'undefined' && window.isSecureContext) ? (
                  <Button
                    label={scanning ? 'Close camera' : 'Scan check-in QR'}
                    variant="secondary"
                    disabled={busy || !!scan}
                    onPress={() => (scanning ? setScanning(false) : void startCamera())}
                  />
                ) : null}
                {scanning ? (
                  <CameraView
                    style={{ width: '100%', height: 236, borderRadius: 12, overflow: 'hidden' }}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onBarcodeScanned={({ data }) => void redeem(data)}
                    onMountError={() => {
                      setScanning(false);
                      setError('Camera is unavailable. Paste the code below.');
                    }}
                  />
                ) : null}
                <Input
                  label="Paste a check-in code"
                  value={code}
                  onChangeText={(v) => {
                    setMessage('');
                    setCode(v);
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={75}
                  editable={!busy && !scan}
                />
                <Button
                  label="Verify code"
                  loading={busy}
                  disabled={!code.trim() || !!scan}
                  onPress={() => void redeem(code)}
                />
                {message ? <GroupFeedback variant={outcome}>{message}</GroupFeedback> : null}
                {error ? <GroupFeedback variant="error">{error}</GroupFeedback> : null}
              </View>
            </>
          ) : null}
          {desk && wallet && !isOrganizer ? (
            <GroupFeedback variant="error">
              Connect the wallet that created this group to open the check-in desk.
            </GroupFeedback>
          ) : null}
          {!desk && pending ? (
            <View style={s.card}>
              <Text style={s.heading}>Payment submitted</Text>
              <Text style={s.copy}>Verify the existing payment before trying again.</Text>
              <Button label="Verify payment" loading={busy} onPress={() => void verifyPayment()} />
              <Button
                label="View transaction"
                variant="secondary"
                onPress={() => void Linking.openURL(`${GROUP_EXPLORER}/tx/${pending.hash}`)}
              />
              <Button
                label="Clear pending check"
                variant="ghost"
                disabled={busy}
                onPress={async () => {
                  await AsyncStorage.removeItem(pendingKey(group.id, wallet)).catch(() => undefined);
                  setPending(null);
                  void hydrate(wallet);
                }}
              />
            </View>
          ) : null}
          {!checkout ? (
            <View style={s.card}>
              <Text style={s.heading}>{desk ? 'Guest list' : 'Seats and passes'}</Text>
              {group.seats.map((seat) => (
                <View key={seat.invoiceId} style={[s.separator, { gap: 10 }]}>
                  <View style={s.row}>
                    <Text style={[s.label, { flexShrink: 1 }]}>
                      Seat {seat.number} · {displayGroupAmount(seat.amount)} USDC
                    </Text>
                    <Text style={s.caption}>
                      {seat.refunded
                        ? 'Refunded'
                        : seat.refundPending
                          ? 'Refund pending'
                          : seat.checkedIn
                            ? 'Checked in'
                            : seat.paid
                              ? 'Paid'
                              : expired
                                ? 'Expired'
                                : 'Open'}
                    </Text>
                  </View>
                  {!desk && !seat.paid && !expired && !pending ? (
                    selected === seat ? (
                      <View style={{ gap: 10 }}>
                        <Text style={s.heading}>Review seat {seat.number}</Text>
                        <Text style={s.label}>{displayGroupAmount(seat.amount)} USDC on Arc Testnet</Text>
                        <Text style={s.caption}>Recipient · Estimated fee {fee || 'pending'}</Text>
                        <Text style={s.mono}>{group.merchant}</Text>
                        {error ? <GroupFeedback variant="error">{error}</GroupFeedback> : null}
                        <Button
                          label="Confirm payment"
                          loading={busy}
                          disabled={!fee}
                          onPress={() => void pay(seat)}
                        />
                        <Button
                          label="Cancel"
                          variant="ghost"
                          disabled={busy}
                          onPress={() => {
                            setSelectedId('');
                            setError('');
                          }}
                        />
                      </View>
                    ) : (
                      <Button
                        label={`Select seat ${seat.number}`}
                        variant="secondary"
                        disabled={!wallet || busy}
                        onPress={() => void choose(seat)}
                      />
                    )
                  ) : null}
                  {desk && isOrganizer && session && seat.paid ? (
                    <Refund
                      seat={seat}
                      group={group}
                      session={session}
                      refresh={() => void hydrate(wallet)}
                    />
                  ) : null}
                  {seat.refundHash ? (
                    <Button
                      variant="ghost"
                      label="Refund receipt"
                      onPress={() => void Linking.openURL(`${GROUP_EXPLORER}/tx/${seat.refundHash}`)}
                    />
                  ) : null}
                  {seat.paymentHash && desk ? (
                    <Button
                      label="View Arc receipt"
                      variant="ghost"
                      onPress={() => void Linking.openURL(`${GROUP_EXPLORER}/tx/${seat.paymentHash}`)}
                    />
                  ) : null}
                </View>
              ))}
              <Button
                label="Refresh status"
                variant="ghost"
                disabled={busy}
                onPress={() => {
                  setError('');
                  void hydrate(wallet);
                }}
              />
            </View>
          ) : null}
        </>
      ) : null}
      {error && !(desk && isOrganizer) && (!selected || selected.paid || pending) ? (
        <GroupFeedback variant="error">{error}</GroupFeedback>
      ) : null}
      {!group && !booting && id ? (
        <Button
          label="Try again"
          onPress={() => {
            setError('');
            setBooting(true);
            void hydrate(wallet);
          }}
        />
      ) : null}
    </GroupPassScreen>
  );
}
