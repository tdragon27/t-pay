import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { isAddress, type Hex } from 'viem';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { GroupFeedback, PassQRCode, groupStyles as s } from './GroupPassUI';
import { displayGroupAmount as usd, GROUP_EXPLORER, type GroupPass, type GroupSeat } from '@/utils/groupPass';
import { toUSDC, checkoutAmounts, type SponsorState, type Order } from '@/utils/sponsoredPass';
import { describeGroupError, type Session } from '@/services/groupPassClient';
import { sendAction, type PassAction } from '@/services/groupPassActions';
import { prepareSponsorAction, sponsorRequest } from '@/services/sponsoredPass';
import { copyToClipboard } from '@/utils/copyToClipboard';
import { passContract } from '@/utils/groupPassContract';

type Action = 'fund' | 'withdraw' | 'spend';
type Props = {
  group: GroupPass;
  session: Session;
  link: string;
  orderId?: Hex;
  desk: boolean;
  invited: boolean;
  renderTickets?: (status?: SponsorState) => React.ReactNode;
};
const show = (hash: Hex) => void Linking.openURL(`${GROUP_EXPLORER}/tx/${hash}`);
function share(url: string) {
  void copyToClipboard(url, { successMessage: 'Link copied' });
}
function amountPreview(text: string, count: number) {
  try {
    return usd(toUSDC(text) * BigInt(count)) + ' USDC';
  } catch {
    return 'Enter an amount';
  }
}

export function SponsoredPass({ group, session, link, orderId, desk, invited, renderTickets }: Props) {
  const router = useRouter();
  const focused = useIsFocused();
  const [networkError, setNetworkError] = useState('');
  const account = session.address.toLowerCase();
  const host = account === group.merchant.toLowerCase();
  const [state, setState] = useState<SponsorState>();
  const [editing, setEditing] = useState(false);
  const [sponsor, setSponsor] = useState<string>(group.merchant);
  const [merchant, setMerchant] = useState('');
  const [hours, setHours] = useState(24);
  const [cap, setCap] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [invoice, setInvoice] = useState<Hex | undefined>(orderId);
  const [review, setReview] = useState<{
    action: Action;
    tx: PassAction;
    seat?: number;
    amount: bigint;
    title: string;
  }>();
  const [submitted, setSubmitted] = useState<Hex>();
  const [confirmed, setConfirmed] = useState(false);
  const running = useRef(false);
  const version = useRef(0);
  const c = state?.campaign;
  const shop = c?.merchant === account;
  const owner = c?.sponsor === account;
  const order = state?.order;
  const mine = group.seats.filter((t) => t.mine && t.checkedIn && !t.refunded && !t.refundPending);
  const eligible = mine.filter((t) => !state?.used?.includes(t.invoiceId));
  const invite = link + '?sponsor=1';
  const refresh = useCallback(async () => {
    const current = ++version.current;
    try {
      const next = await sponsorRequest(group, session, { action: 'status', order: invoice });
      if (current === version.current) {
        setState(next);
        setNetworkError('');
      }
    } catch (e) {
      if (current === version.current) setNetworkError(describeGroupError(e));
    }
  }, [group.id, session.token, invoice, group.seats.filter((t) => t.mine && t.checkedIn).length]);
  useEffect(() => {
    if (review || busy || !focused) return;
    let checking = false;
    async function run() {
      if (checking || running.current) return;
      checking = true;
      try {
        await refresh();
      } finally {
        checking = false;
      }
    }
    void run();
    const timer = setInterval(run, invoice ? 3500 : 15000);
    return () => {
      version.current++;
      clearInterval(timer);
    };
  }, [refresh, review, busy, focused]);
  async function work(job: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    version.current++;
    setBusy(true);
    setError('');
    try {
      await job();
    } catch (e) {
      setError(describeGroupError(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function setup() {
    void work(async () => {
      if (!isAddress(merchant) || !isAddress(sponsor)) throw new Error('Check both wallet addresses.');
      setState(
        await sponsorRequest(group, session, {
          action: 'plan',
          merchant,
          sponsor,
          hours,
          cap: toUSDC(cap).toString(),
        }),
      );
      setEditing(false);
    });
  }
  function create() {
    void work(async () => {
      const item = await sponsorRequest<Order>(group, session, {
        action: 'order',
        amount: toUSDC(amount).toString(),
      });
      setInvoice(item.id);
      setAmount('');
      setState(undefined);
      setConfirmed(false);
      setSubmitted(undefined);
    });
  }
  function prepare(action: Action, seat?: GroupSeat) {
    void work(async () => {
      if (!c) return;
      setSubmitted(undefined);
      setConfirmed(false);
      const tx = await prepareSponsorAction(group, session, c, action, order, seat);
      const raw =
        action === 'fund'
          ? BigInt(c.cap) * BigInt(c.seats)
          : action === 'withdraw'
            ? BigInt(c.budget) - BigInt(c.spent)
            : checkoutAmounts(order!.amount, c.cap).guest;
      setReview({
        action,
        tx,
        seat: seat?.number,
        amount: raw,
        title:
          action === 'fund' ? 'Deposit to fund' : action === 'withdraw' ? 'Return to sponsor' : 'You pay',
      });
    });
  }
  function confirm() {
    void work(async () => {
      if (!review) return;
      const hash = await sendAction(session, review.tx, setSubmitted);
      setConfirmed(true);
      setReview(undefined);
      setState(
        await sponsorRequest(group, session, {
          action: 'status',
          order: invoice,
          hash: review.action === 'spend' ? hash : undefined,
        }),
      );
    });
  }
  const activeOrder = order && !order.invoice_id;
  const showDetails = host || invited || invoice || c || error || networkError;
  return (
    <>
      {renderTickets?.(networkError ? undefined : state)}
      {showDetails ? (
        <View style={s.card}>
          <Text style={s.heading}>Sponsored Pass</Text>
          {networkError ? <GroupFeedback variant="error">{networkError}</GroupFeedback> : null}
          {error ? <GroupFeedback variant="error">{error}</GroupFeedback> : null}
          {!state && !error ? <Text style={s.copy}>Checking sponsorship…</Text> : null}
          {state && !c && host && desk && !editing ? (
            <>
              <Text style={s.copy}>Offer one purchase per checked-in pass at a chosen shop.</Text>
              <Button label="Set up sponsorship" variant="secondary" onPress={() => setEditing(true)} />
            </>
          ) : null}
          {state && !c && (!host || !desk) ? <Text style={s.copy}>This group has no sponsor yet.</Text> : null}
          {!c && editing ? (
            <>
              <Input
                label="Sponsor wallet"
                value={sponsor}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(v) => setSponsor(v.trim())}
              />
              <Input
                label="Shop wallet"
                value={merchant}
                autoCorrect={false}
                autoCapitalize="none"
                onChangeText={(v) => setMerchant(v.trim())}
              />
              <Input
                label="Maximum per ticket (USDC)"
                value={cap}
                keyboardType="decimal-pad"
                onChangeText={setCap}
              />
              <Text style={s.label}>
                Total for {group.seats.length} seats · {amountPreview(cap, group.seats.length)}
              </Text>
              <Text style={s.caption}>Offer window from now, ending no later than admission close.</Text>
              <View style={s.row}>
                {[1, 24, 72].map((h) => (
                  <Button
                    key={h}
                    style={{ flex: 1 }}
                    fullWidth={false}
                    variant={hours === h ? 'primary' : 'secondary'}
                    label={h + 'h'}
                    onPress={() => setHours(h)}
                  />
                ))}
              </View>
              <Text style={s.caption}>
                This invitation locks the shop and sponsor for this group. No funds move until the sponsor
                confirms.
              </Text>
              <Button label="Create invitation" loading={busy} onPress={setup} />
              <Button variant="ghost" label="Cancel" onPress={() => setEditing(false)} disabled={busy} />
            </>
          ) : null}
          {c ? (
            <>
              <Text style={s.label}>
                {usd(c.cap)} USDC per ticket ·{' '}
                {c.closed
                  ? 'Closed'
                  : Date.now() >= c.ends * 1000
                    ? 'Expired'
                    : c.live
                      ? 'Funded'
                      : 'Awaiting funding'}
              </Text>
              <Text style={s.caption}>Ends {new Date(c.ends * 1000).toLocaleString()} · Arc Testnet</Text>
              <Text style={s.caption}>Shop</Text>
              <Text style={s.mono} selectable>
                {c.merchant}
              </Text>
              {host || owner || shop ? (
                <>
                  <Text style={s.caption}>Sponsor</Text>
                  <Text style={s.mono} selectable>
                    {c.sponsor}
                  </Text>
                  <Text style={s.copy}>
                    {c.funded
                      ? `Funded ${usd(c.budget)} · Used ${usd(c.spent)} · ${c.closed ? 'Returned' : 'Remaining'} ${usd(BigInt(c.budget) - BigInt(c.spent))} USDC`
                      : `Requested budget: ${usd(BigInt(c.cap) * BigInt(c.seats))} USDC`}
                  </Text>
                  <Text style={s.caption}>
                    {c.uses} of {c.seats} benefits used
                  </Text>
                  {host && desk ? (
                    <Button
                      label="Copy link for sponsor & shop"
                      variant="secondary"
                      onPress={() => share(invite)}
                    />
                  ) : null}
                </>
              ) : null}
              {submitted ? (
                <>
                  <GroupFeedback variant={confirmed ? 'success' : 'info'}>
                    {confirmed
                      ? 'Transaction confirmed on Arc Testnet.'
                      : 'Transaction submitted. Check the receipt before retrying.'}
                  </GroupFeedback>
                  <Button variant="secondary" label="View transaction" onPress={() => show(submitted)} />
                </>
              ) : null}
              {activeOrder && !c.live ? (
                <GroupFeedback variant="error">
                  This benefit is not active. No payment is available.
                </GroupFeedback>
              ) : null}
              {activeOrder && c.live ? (
                <>
                  <Text style={s.heading}>Invoice · {order.id.slice(-8)}</Text>
                  <Text style={s.copy}>Total {usd(order.amount)} USDC</Text>
                  {shop ? (
                    <>
                      <PassQRCode label="Sponsored checkout" value={link + '?order=' + order.id} />
                      <Button
                        label="Copy checkout link"
                        variant="secondary"
                        onPress={() => share(link + '?order=' + order.id)}
                      />
                    </>
                  ) : (
                    <>
                      <Text style={s.copy}>
                        Sponsored {usd(checkoutAmounts(order.amount, c.cap).benefit)} USDC
                      </Text>
                      <Text style={s.label}>
                        You pay {usd(checkoutAmounts(order.amount, c.cap).guest)} USDC plus network fee
                      </Text>
                      {!eligible.length ? (
                        <GroupFeedback>
                          {mine.length
                            ? 'All checked-in benefits have been used.'
                            : 'A paid, checked-in ticket from this group is required.'}
                        </GroupFeedback>
                      ) : null}
                    </>
                  )}
                </>
              ) : null}
              {order?.invoice_id ? (
                <>
                  <GroupFeedback variant="success">
                    Paid · {usd(order.amount)} USDC received by the shop. Sponsored {usd(order.benefit!)} USDC.
                  </GroupFeedback>
                  {order.tx ? (
                    <Button label="View purchase receipt" variant="ghost" onPress={() => show(order.tx!)} />
                  ) : null}
                </>
              ) : null}
              {review && !submitted ? (
                <>
                  <Text style={s.heading}>Review · {group.name}</Text>
                  <Text style={s.label}>
                    {review.title} {usd(review.amount)} USDC {review.seat ? '· Seat ' + review.seat : ''}
                  </Text>
                  <Text style={s.copy}>Estimated fee {review.tx.fee} · Arc Testnet</Text>
                  <Text style={s.caption}>
                    {review.action === 'fund'
                      ? 'Separate from ticket revenue. Only the sponsor can reclaim unused funds after the deadline.'
                      : review.action === 'spend'
                        ? 'This uses the entire one-time benefit, even on a smaller purchase.'
                        : 'Remaining funds go to the original sponsor.'}
                  </Text>
                  <Text style={s.caption}>Settlement contract</Text>
                  <Text style={s.mono} selectable>
                    {passContract}
                  </Text>
                  <Button
                    label={
                      review.action === 'fund'
                        ? 'Confirm deposit'
                        : review.action === 'withdraw'
                          ? 'Confirm withdrawal'
                          : 'Confirm purchase'
                    }
                    loading={busy}
                    onPress={confirm}
                  />
                  <Button
                    label="Cancel"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => {
                      setReview(undefined);
                      setError('');
                    }}
                  />
                </>
              ) : null}
              {!review ? (
                <>
                  {owner && !c.funded && Date.now() < c.ends * 1000 ? (
                    <Button loading={busy} label="Review deposit" onPress={() => prepare('fund')} />
                  ) : null}
                  {owner && c.funded && !c.closed && Date.now() >= c.ends * 1000 ? (
                    <Button loading={busy} label="Review withdrawal" onPress={() => prepare('withdraw')} />
                  ) : null}
                  {c.live && shop && !invoice ? (
                    <>
                      <Input
                        label="Shop invoice (USDC)"
                        keyboardType="decimal-pad"
                        value={amount}
                        onChangeText={setAmount}
                      />
                      <Button label="Create payment QR" loading={busy} onPress={create} />
                    </>
                  ) : null}
                  {shop && invoice && !busy ? (
                    <Button
                      label="Back to shop"
                      variant="secondary"
                      onPress={() => {
                        setInvoice(undefined);
                        setState(undefined);
                        setSubmitted(undefined);
                        setConfirmed(false);
                        setError('');
                      }}
                    />
                  ) : null}
                  {!networkError && c.live && !shop && activeOrder
                    ? eligible.map((t) => (
                        <Button
                          key={t.invoiceId}
                          label={'Review purchase · Seat ' + t.number}
                          loading={busy}
                          onPress={() => prepare('spend', t)}
                        />
                      ))
                    : null}
                  {!shop && !invoice && c.live && eligible.length > 0 ? (
                    <>
                      <Text style={s.caption}>Open the shop checkout link in this same wallet.</Text>
                      {session.kind === 'tpay' && Platform.OS !== 'web' ? (
                        <Button label="Scan shop QR" onPress={() => router.push('/scan' as never)} />
                      ) : null}
                    </>
                  ) : null}
                  {!invoice && mine.length > 0 ? (
                    <Text style={s.caption}>
                      {c.live ? eligible.length : 0} available · {mine.length - eligible.length} used
                    </Text>
                  ) : null}
                  {!invoice && state?.orders?.length ? (
                    <>
                      <Text style={s.label}>Shop invoices</Text>
                      {state.orders.map((row) => (
                        <Button
                          key={row.id}
                          label={
                            row.id.slice(-8) +
                            ' · ' +
                            usd(row.amount) +
                            ' USDC · ' +
                            (row.invoice_id ? 'Paid' : 'Check status')
                          }
                          variant="secondary"
                          onPress={() => {
                            setInvoice(row.id);
                            setState(undefined);
                            setSubmitted(undefined);
                            setConfirmed(false);
                            setError('');
                          }}
                        />
                      ))}
                    </>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {submitted && review ? (
            <Button
              label="Check transaction status"
              variant="secondary"
              disabled={busy}
              onPress={() =>
                void work(async () => {
                  const { client } = await import('@/services/groupPassClient');
                  const receipt = await client.getTransactionReceipt({ hash: submitted });
                  if (receipt.status !== 'success') {
                    setReview(undefined);
                    setSubmitted(undefined);
                    throw new Error('Transaction reverted. Review again.');
                  }
                  setConfirmed(true);
                  setState(
                    await sponsorRequest(group, session, {
                      action: 'status',
                      order: invoice,
                      hash: review.action === 'spend' ? submitted : undefined,
                    }),
                  );
                  setReview(undefined);
                })
              }
            />
          ) : null}
          {(error || networkError) && !review ? (
            <Button variant="ghost" label="Retry" onPress={() => void refresh()} />
          ) : null}
        </View>
      ) : null}
    </>
  );
}
