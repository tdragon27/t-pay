import { encodeFunctionData, erc20Abi, isAddress, maxUint256, parseEventLogs, parseUnits, type Address, type Hex, type TransactionReceipt } from 'viem';
import { ARC_TESTNET_DEFAULTS } from '../constants/chains';
import { SUPPORTED_ARC_TESTNET_TOKENS, type SupportedArcTokenSymbol } from '../constants/tokens';
import { ARC_DEFAULT_GAS_RESERVE_USDC_RAW, usdcInterfaceRawToNativeWei } from '../utils/arcTransfer';

export type VaultPair = Readonly<{ hold: Address; trade: Address }>;
export type VaultTransfer = Readonly<{
  pair: VaultPair;
  from: Address;
  to: Address;
  symbol: SupportedArcTokenSymbol;
  amount: bigint;
}>;
export const VAULT_FEE_CAP = usdcInterfaceRawToNativeWei(ARC_DEFAULT_GAS_RESERVE_USDC_RAW);
export const HOLD_RESTRICTED = 'Hold is protected. Use T Pay Vault to move funds to Trade, or switch wallets.';

export function vaultRole(pair: VaultPair | undefined, address: string | null) {
  if (!pair || !address) return null;
  if (pair.hold.toLowerCase() === address.toLowerCase()) return 'Hold';
  if (pair.trade.toLowerCase() === address.toLowerCase()) return 'Trade';
  return null;
}

export function checkPair(pair: VaultPair, entries: readonly { address: Address; quick?: true }[]) {
  const hold = entries.find(e => e.address === pair.hold);
  const trade = entries.find(e => e.address === pair.trade);
  if (!hold || !trade || !isAddress(pair.hold) || !isAddress(pair.trade) || pair.hold.toLowerCase() === pair.trade.toLowerCase()) {
    throw new Error('Choose two different saved wallets.');
  }
  if (hold.quick !== trade.quick) throw new Error('Use two quick test wallets or two regular wallets. Their storage must match.');
}

export function checkSigningRole(pair: VaultPair | undefined, address: Address, move?: VaultTransfer) {
  if (!move) {
    if (vaultRole(pair, address) === 'Hold') throw new Error(HOLD_RESTRICTED);
    return;
  }
  if (!pair || pair.hold !== move.pair.hold || pair.trade !== move.pair.trade ||
      address !== move.from || !vaultRole(pair, address) ||
      move.to !== (address === pair.hold ? pair.trade : pair.hold) ||
      !SUPPORTED_ARC_TESTNET_TOKENS.some(t => t.symbol === move.symbol) ||
      move.amount <= 0n || move.amount > maxUint256) {
    throw new Error('Vault details changed. Review both wallets and the amount again.');
  }
}

export function vaultAmount(text: string, decimals: number) {
  const raw = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(raw) || raw.length > 80 || (raw.split('.')[1]?.length ?? 0) > decimals) return null;
  const amount = parseUnits(raw, decimals);
  return amount > 0n && amount <= maxUint256 ? amount : null;
}

export function reviewVaultTransfer(pair: VaultPair, from: Address, symbol: SupportedArcTokenSymbol, text: string): VaultTransfer {
  const token = SUPPORTED_ARC_TESTNET_TOKENS.find(t => t.symbol === symbol);
  const amount = token && vaultAmount(text, token.decimals);
  if (!amount) throw new Error('Enter a valid token amount.');
  const move = Object.freeze({
    pair: Object.freeze({ ...pair }), from, to: from === pair.hold ? pair.trade : pair.hold, amount, symbol,
  });
  checkSigningRole(pair, from, move);
  return move;
}

type SigningRequest = {
  chainId?: number; to?: string | null; data?: Hex; value?: bigint; type?: string;
  gas?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint;
  authorizationList?: unknown; blobs?: unknown; blobVersionedHashes?: unknown;
};

// Check the final Viem signing request, not just the form or the route parameters.
export function checkVaultTransaction(move: VaultTransfer, tx: SigningRequest) {
  const token = SUPPORTED_ARC_TESTNET_TOKENS.find(t => t.symbol === move.symbol);
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [move.to, move.amount] });
  if (!token || tx.chainId !== ARC_TESTNET_DEFAULTS.CHAIN_ID || token.chainId !== tx.chainId ||
      tx.to?.toLowerCase() !== token.contractAddress.toLowerCase() || tx.data?.toLowerCase() !== data.toLowerCase() ||
      (tx.value ?? 0n) !== 0n || tx.type !== 'eip1559' || tx.authorizationList || tx.blobs || tx.blobVersionedHashes ||
      tx.gasPrice != null || !tx.gas || tx.gas <= 0n || !tx.maxFeePerGas || tx.maxFeePerGas <= 0n ||
      tx.gas * tx.maxFeePerGas > VAULT_FEE_CAP) {
    throw new Error('Transaction does not match the reviewed Vault transfer or exceeds the network fee limit.');
  }
}

export function matchesVaultReceipt(move: VaultTransfer, hash: Hex, receipt: Pick<TransactionReceipt, 'logs' | 'status' | 'transactionHash'>) {
  const token = SUPPORTED_ARC_TESTNET_TOKENS.find(t => t.symbol === move.symbol);
  if (!token || receipt.status !== 'success' || receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) return false;
  const logs = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs, strict: true });
  return logs.some(log => log.address.toLowerCase() === token.contractAddress.toLowerCase() &&
    log.args.from.toLowerCase() === move.from.toLowerCase() && log.args.to.toLowerCase() === move.to.toLowerCase() &&
    log.args.value === move.amount);
}
