// Arc Testnet USDC is one balance exposed through two interfaces:
// native gas accounting uses 18 decimals while the ERC-20 interface uses 6.
// Docs: https://docs.arc.io/arc/concepts/stablecoin-native-model

export const ARC_USDC_INTERFACE_DECIMALS = 6;
export const ARC_NATIVE_GAS_DECIMALS = 18;
export const ARC_USDC_NATIVE_SCALE = 10n ** BigInt(ARC_NATIVE_GAS_DECIMALS - ARC_USDC_INTERFACE_DECIMALS);

// MAX is available before a recipient exists, so use a small conservative
// reserve. The final send path replaces this estimate with a live gas quote.
export const ARC_DEFAULT_GAS_RESERVE_USDC_RAW = 20_000n; // 0.02 USDC
export const ARC_MIN_MAX_FEE_PER_GAS = 20n * 10n ** 9n; // Arc testnet floor: 20 Gwei
export const ARC_DEFAULT_PRIORITY_FEE_PER_GAS = 1n * 10n ** 9n;

export function maxSpendableUsdcRaw(
  balanceRaw: bigint | null | undefined,
  reserveRaw = ARC_DEFAULT_GAS_RESERVE_USDC_RAW,
): bigint {
  if (balanceRaw == null || balanceRaw <= reserveRaw) return 0n;
  return balanceRaw - reserveRaw;
}

export function usdcInterfaceRawToNativeWei(amountRaw: bigint): bigint {
  return amountRaw * ARC_USDC_NATIVE_SCALE;
}

export function addArcGasLimitBuffer(estimatedGas: bigint): bigint {
  // Add 20% and round upward so a state change between estimate and inclusion
  // does not leave the transaction under-gassed.
  return (estimatedGas * 120n + 99n) / 100n;
}

export function arcGasCostWei(gasLimit: bigint, maxFeePerGas: bigint): bigint {
  return gasLimit * maxFeePerGas;
}

export interface ArcTransferFundingInput {
  nativeBalanceWei: bigint;
  transferAmountRaw: bigint;
  tokenSymbol: string;
  gasLimit: bigint;
  maxFeePerGas: bigint;
}

export function requiredNativeUsdcWei(input: ArcTransferFundingInput): bigint {
  const transferWei = input.tokenSymbol === 'USDC'
    ? usdcInterfaceRawToNativeWei(input.transferAmountRaw)
    : 0n;
  return transferWei + arcGasCostWei(input.gasLimit, input.maxFeePerGas);
}

export function hasEnoughNativeUsdc(input: ArcTransferFundingInput): boolean {
  return input.nativeBalanceWei >= requiredNativeUsdcWei(input);
}
