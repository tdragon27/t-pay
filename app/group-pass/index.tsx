import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { GroupFeedback, GroupPassScreen, groupStyles as s } from '@/components/group-pass/GroupPassUI';
import {
  estimateFee,
  groupTransaction,
  listMyPasses,
  connectGroupWallet,
  createGroupPass,
  describeGroupError,
  GroupApiError,
  groupSession,
  hasBrowserGroupWallet,
  listGroupPasses,
  publishGroupPass,
} from '@/services/groupPassClient';
import { useWalletStore } from '@/store/walletStore';
import {
  displayGroupAmount,
  isGroupHash,
  splitGroupTotal,
  validateGroupName,
  type GroupHash,
  type MyPass,
  type PassSummary,
} from '@/utils/groupPass';

type WalletKind = 'tpay' | 'browser';
const pendingKey = (address: string) => `tpay_group_pending_v1_${address.toLowerCase()}`;

export default function GroupPassOrganizer() {
  const router = useRouter();
  const { view } = useLocalSearchParams<{ view?: string }>();
  const ticketsOnly = view === 'tickets';
  const [tickets, setTickets] = useState<MyPass[]>([]);
  const [hours, setHours] = useState(24);
  const [fee, setFee] = useState('');
  const deviceAddress = useWalletStore((state) => state.address);

  const [wallet, setWallet] = useState('');
  const [name, setName] = useState('');
  const [total, setTotal] = useState('');
  const [count, setCount] = useState('3');
  const [review, setReview] = useState<bigint[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [history, setHistory] = useState<PassSummary[]>([]);
  const running = useRef(false);

  function open(id: GroupHash) {
    router.push(`/group-pass/${id}?desk=1` as never);
  }
  function setFailure(error: unknown) {
    if (error instanceof GroupApiError && error.status === 401) {
      setWallet('');
      setReview(null);
      setHistory([]);
      setTickets([]);
    }
    setError(describeGroupError(error));
  }

  async function loadOrganizer(session: Awaited<ReturnType<typeof connectGroupWallet>>) {
    setWallet(session.address);

    setTickets([]);
    setHistory([]);
    const hash = await AsyncStorage.getItem(pendingKey(session.address));
    setPending(hash ?? '');
    if (ticketsOnly) {
      const items = await listMyPasses(session);
      if (groupSession(session.address)?.token === session.token) setTickets(items);
    } else {
      const items = await listGroupPasses(session);
      if (groupSession(session.address)?.token === session.token) setHistory(items);
    }
  }

  useEffect(() => {
    setWallet('');
    setTickets([]);
    setHistory([]);
    setReview(null);
    setPending('');
  }, [deviceAddress, view]);
  useFocusEffect(
    React.useCallback(() => {
      if (view === 'groups') return;
      try {
        const existing = groupSession(deviceAddress);
        if (existing) void loadOrganizer(existing).catch(setFailure);
        else {
          setWallet('');
          setHistory([]);
          setTickets([]);
        }
      } catch {
        /* Setup is explained when connect is requested. */
      }
    }, [deviceAddress, view]),
  );

  async function connect(nextKind: WalletKind) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setReview(null);
    try {
      const session = await connectGroupWallet(nextKind);

      await loadOrganizer(session);
    } catch (error) {
      setFailure(error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function preview() {
    setError('');
    setBusy(true);
    try {
      validateGroupName(name);
      const shares = splitGroupTotal(total, Number(count));
      setReview(shares);
      setFee('');
      const active = groupSession(wallet);
      if (!active) throw new GroupApiError('Please verify the wallet again.', 401);
      const tx = await groupTransaction({ name, total, count: Number(count), hours }, active.address);
      setFee(await estimateFee(tx));
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  async function submit(recover: boolean) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const session = groupSession(wallet);
      if (!session) throw new GroupApiError('Connect your organizer wallet first.', 401);
      const group =
        recover && isGroupHash(pending)
          ? await publishGroupPass(pending, session)
          : await createGroupPass({ name, total, count: Number(count), hours }, session, async (hash) => {
              setPending(hash);
              await AsyncStorage.setItem(pendingKey(wallet), hash).catch(() => undefined);
            });
      setPending('');
      setReview(null);
      await AsyncStorage.removeItem(pendingKey(wallet)).catch(() => undefined);

      open(group.id);
    } catch (error) {
      setFailure(error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (view === 'groups')
    return (
      <GroupPassScreen title="Groups" subtitle="Collect a shared bill or issue tickets for your event.">
        <View style={s.card}>
          <Text style={s.heading}>Group Pass</Text>
          <Text style={s.copy}>One link for paid seats, check-in and optional Sponsored Pass benefits.</Text>
          <Button label="Create or manage passes" onPress={() => router.push('/group-pass' as never)} />
          <Button
            label="My passes"
            variant="secondary"
            onPress={() => router.push('/group-pass?view=tickets' as never)}
          />
        </View>
        <View style={s.card}>
          <Text style={s.heading}>Split a bill</Text>
          <Text style={s.copy}>Share an expense without tickets or check-in.</Text>
          <Button
            label="Split bill"
            variant="secondary"
            onPress={() => router.push('/split-bill' as never)}
          />
        </View>
      </GroupPassScreen>
    );
  return (
    <GroupPassScreen
      title={ticketsOnly ? 'My passes' : 'Group Pass'}
      subtitle={
        ticketsOnly
          ? 'Find tickets paid for by your verified wallet.'
          : 'Sell seats, check guests in and add a Sponsored Pass for purchases at one shop.'
      }
    >
      {!ticketsOnly ? (
        <Button
          variant="secondary"
          label="My passes"
          onPress={() => router.push('/group-pass?view=tickets' as never)}
        />
      ) : null}
      <View style={s.card}>
        <Text style={s.heading}>
          {ticketsOnly ? 'Ticket wallet' : wallet ? 'Organizer wallet' : 'Connect as organizer'}
        </Text>
        {wallet ? (
          <Text style={s.mono} selectable>
            {wallet}
          </Text>
        ) : (
          <>
            <Text style={s.copy}>Verify your wallet with a message signature. This does not send funds.</Text>
            {deviceAddress ? (
              <Button label="Verify T Pay wallet" loading={busy} onPress={() => void connect('tpay')} />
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
              <>
                <Text style={s.copy}>
                  Open this page in a wallet browser such as MetaMask, or set up a T Pay test wallet and
                  return through Home &gt; Groups.
                </Text>
                <Button
                  label="Set up a T Pay test wallet"
                  variant="secondary"
                  onPress={() => router.push('/(onboarding)/welcome')}
                />
              </>
            ) : null}
          </>
        )}
      </View>
      {error ? <GroupFeedback variant="error">{error}</GroupFeedback> : null}
      {wallet && ticketsOnly ? (
        <View style={s.card}>
          {tickets.length === 0 ? (
            <Text style={s.copy}>
              No confirmed passes found for this wallet. Scan a group QR to get started.
            </Text>
          ) : null}
          {tickets.map((t) => (
            <View key={t.invoiceId} style={s.separator}>
              <Text style={s.heading}>{t.name}</Text>
              <Text style={s.copy}>
                Seat {t.number} · {displayGroupAmount(t.amount)} USDC ·{' '}
                {t.refunded
                  ? 'Refunded'
                  : t.checkedAt
                    ? 'Checked in'
                    : Date.now() >= t.dueAt + 86400000
                      ? 'Closed'
                      : 'Paid'}
              </Text>
              <Button
                variant="secondary"
                label="Open pass"
                onPress={() => router.push(`/group-pass/${t.id}?seat=${t.invoiceId}` as never)}
              />
            </View>
          ))}
          <Button
            label="Refresh"
            variant="ghost"
            onPress={() => void connect(groupSession(wallet)?.kind ?? 'tpay')}
            loading={busy}
          />
        </View>
      ) : wallet ? (
        <>
          {pending ? (
            <View style={s.card}>
              <Text style={s.heading}>Resume group creation</Text>
              <Text style={s.copy}>Check your submitted transaction before creating another group.</Text>
              <Input
                label="Creation transaction hash"
                value={pending}
                onChangeText={setPending}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
              />
              <Button
                label="Verify and open group"
                loading={busy}
                disabled={!isGroupHash(pending)}
                onPress={() => void submit(true)}
              />
              <Button
                label="Return to form"
                variant="ghost"
                disabled={busy}
                onPress={() => {
                  setPending('');
                  setReview(null);
                }}
              />
            </View>
          ) : review ? (
            <View style={s.card}>
              <Text style={s.heading}>Review group</Text>
              <Text style={s.label}>{name.trim()}</Text>
              <Text style={s.copy}>
                {review.length} seats · {displayGroupAmount(review.reduce((a, b) => a + b, 0n))} USDC total
              </Text>
              <Text style={s.copy}>
                {review.every((share) => share === review[0])
                  ? `${displayGroupAmount(review[0])} USDC per seat.`
                  : `${displayGroupAmount(review[review.length - 1])}–${displayGroupAmount(review[0])} USDC per seat after rounding.`}{' '}
                Payment closes after {hours}h. Check-in ends 24h later.
              </Text>
              <Text style={s.caption}>
                Creates one Arc Testnet invoice per seat in a single transaction. Estimated network fee:{' '}
                {fee || 'checking…'}.
              </Text>
              <Button
                label="Confirm and create group"
                disabled={!fee}
                onPress={() => void submit(false)}
                loading={busy}
              />
              <Button label="Edit group" variant="ghost" disabled={busy} onPress={() => setReview(null)} />
            </View>
          ) : (
            <View style={s.card}>
              <Text style={s.heading}>New group</Text>
              <Input
                label="Event name"
                placeholder="Arc builder workshop"
                value={name}
                onChangeText={setName}
                maxLength={60}
              />
              <Text style={s.caption}>The name is public on Arc. Leave out personal information.</Text>
              <Input
                label="Total (USDC)"
                value={total}
                onChangeText={setTotal}
                keyboardType="decimal-pad"
                placeholder="12"
                maxLength={12}
              />
              <Input
                label="Number of seats (2–50)"
                value={count}
                onChangeText={setCount}
                keyboardType="number-pad"
                maxLength={2}
              />
              <Text style={s.label}>Payment window</Text>
              <View style={s.row}>
                {[1, 24, 72].map((h) => (
                  <Button
                    key={h}
                    label={h + 'h'}
                    style={{ flex: 1 }}
                    fullWidth={false}
                    variant={h === hours ? 'primary' : 'secondary'}
                    onPress={() => setHours(h)}
                  />
                ))}
              </View>
              <Button label="Review group" onPress={preview} disabled={busy} />
            </View>
          )}
          <View style={s.card}>
            <Text style={s.heading}>My groups</Text>
            {history.length === 0 ? (
              <Text style={s.copy}>Your published groups appear here.</Text>
            ) : (
              history.map((group) => (
                <View key={group.id} style={s.separator}>
                  <Text style={s.heading}>{group.name}</Text>
                  <Text style={s.copy}>
                    {group.paid}/{group.total} paid · {group.checked} admitted
                  </Text>
                  <Text style={s.caption}>
                    Net {displayGroupAmount(BigInt(group.received) - BigInt(group.refunded))} USDC · Refunded{' '}
                    {displayGroupAmount(group.refunded)} USDC
                  </Text>
                  <Button label="Open desk" variant="secondary" onPress={() => open(group.id)} />
                </View>
              ))
            )}
            {!pending ? (
              <Button
                label="Recover from a transaction hash"
                variant="ghost"
                onPress={() => setPending(' ')}
              />
            ) : null}
          </View>
        </>
      ) : null}
    </GroupPassScreen>
  );
}
