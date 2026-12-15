import React, { useState } from 'react';
import { StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { Input } from '@/components/ui/Input';
import { Ionicons } from '@expo/vector-icons';
import { AssetMark } from '@/components/brand/AssetMark';
import { TpayMark } from '@/components/brand/TpayMark';
import { PressScale } from '@/components/ui/PressScale';
import { Colors, FontFamily, Radius, Spacing } from '@/constants/theme';
import {
  getArcTestnetToken,
  SUPPORTED_ARC_TESTNET_TOKENS,
  type SupportedArcTokenSymbol,
} from '@/constants/tokens';
import { useWalletStore } from '@/store/walletStore';
import { copyWalletAddress } from '@/utils/copyWalletAddress';
import { shortenAddress } from '@/utils/format';

export function PaymentRecipient({ address }: { address: string | null }) {
  return (
    <PressScale
      onPress={() => void copyWalletAddress(address)}
      disabled={!address}
      contentStyle={styles.recipient}
      accessibilityRole="button"
      accessibilityLabel="Copy receiving wallet address"
    >
      <TpayMark size={34} />
      <View style={styles.copy}>
        <Text style={styles.label}>Receiving wallet</Text>
        <Text style={styles.address}>
          {address ? shortenAddress(address, 6) : 'Connect a wallet first'}
        </Text>
      </View>
      <Ionicons name="copy-outline" size={18} color={Colors.text2} />
    </PressScale>
  );
}

export function PaymentAssetPicker({
  selected,
  onSelect,
}: {
  selected: SupportedArcTokenSymbol;
  onSelect: (symbol: SupportedArcTokenSymbol) => void;
}) {
  const [open, setOpen] = useState(false);
  const balances = useWalletStore((state) => state.tokenBalances);
  const token = getArcTestnetToken(selected);
  function row(item: typeof token, option = false) {
    const balance = balances[item.symbol];
    return (
      <>
        <AssetMark symbol={item.symbol} />
        <View style={styles.copy}>
          <Text style={styles.symbol}>{item.symbol}</Text>
          <Text style={styles.name}>{item.displayName ?? item.name}</Text>
        </View>
        <View style={styles.balanceCopy}>
          <Text style={styles.label}>Balance</Text>
          <Text style={styles.balance}>
            {balance?.raw != null
              ? balance.formatted
              : balance?.isLoading
                ? 'Loading'
                : 'Unavailable'}
          </Text>
        </View>
        <Ionicons
          name={
            option
              ? item.symbol === selected
                ? 'checkmark'
                : 'ellipse-outline'
              : open
                ? 'chevron-up'
                : 'chevron-down'
          }
          size={17}
          color={option && item.symbol === selected ? Colors.primary : Colors.text2}
        />
      </>
    );
  }
  return (
    <View style={styles.picker}>
      <Text style={styles.label}>Receive asset</Text>
      <PressScale
        contentStyle={styles.selected}
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityLabel={`Select payment asset. Current asset ${selected}`}
        accessibilityState={{ expanded: open }}
      >
        {row(token)}
      </PressScale>
      {open ? (
        <View style={styles.options}>
          {SUPPORTED_ARC_TESTNET_TOKENS.map((item) => (
            <PressScale
              key={item.symbol}
              contentStyle={[styles.option, item.symbol === selected && styles.active]}
              onPress={() => {
                onSelect(item.symbol);
                setOpen(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Receive ${item.symbol}`}
              accessibilityState={{ selected: item.symbol === selected }}
            >
              {row(item, true)}
            </PressScale>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function PaymentAmountField({
  symbol,
  error,
  ...props
}: TextInputProps & { symbol: string; error?: string | null }) {
  return (
    <Input
      {...props}
      label={`Amount (${symbol})`}
      placeholder="0.00"
      keyboardType="decimal-pad"
      autoCorrect={false}
      spellCheck={false}
      error={error}
    />
  );
}

export const paymentFormStyles = StyleSheet.create({
  form: { flexGrow: 1, gap: Spacing.lg, paddingTop: Spacing.md },
  footer: { marginTop: 'auto', paddingTop: Spacing.lg, gap: Spacing.sm },
  footnote: {
    color: Colors.text2,
    fontFamily: FontFamily.body,
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
  },
  disclosure: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
});

const styles = StyleSheet.create({
  recipient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 62,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: Colors.surface,
    borderRadius: Radius.md,
  },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  label: { fontFamily: FontFamily.body, fontSize: 12, color: Colors.text2 },
  address: { fontFamily: FontFamily.mono, fontSize: 12, color: Colors.text1 },
  picker: { gap: 10 },
  selected: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 70,
    padding: 12,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  symbol: { fontSize: 14, fontFamily: FontFamily.bodySemiBold, color: Colors.text1 },
  name: { fontSize: 11, fontFamily: FontFamily.body, color: Colors.text2 },
  balanceCopy: { alignItems: 'flex-end', gap: 4, maxWidth: '30%' },
  balance: { fontFamily: FontFamily.mono, fontSize: 11, color: Colors.text2, textAlign: 'right' },
  options: {
    backgroundColor: Colors.surface,
    borderRadius: Radius.lg,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  option: { flexDirection: 'row', alignItems: 'center', minHeight: 68, gap: 10, padding: 12 },
  active: { backgroundColor: Colors.primaryGlow },
});
