// Platform adapter. All callers use the same serialized, versioned wallet vault.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { RecoveryMetadata, SaveWalletOptions } from './walletVault';
import { createNewWallet, deriveFromMnemonic, type WalletInfo } from './walletCrypto';
import { vaultSigningAccount } from './signingAccount';
import { checkSigningRole, type VaultPair, type VaultTransfer } from './vaultPolicy';
import { useWalletStore } from '@/store/walletStore';
import { ensureCriticalAuth } from '@/services/securityService';
import { browserWallets } from './browserWallets';
import { createWalletAccounts, assertActive } from './walletAccounts';
import { quickTestAllowed, quickTestSession } from './quickTestWallet';

export * from './walletCrypto';
export type { RecoveryMetadata } from './walletVault';
export { WalletSaveUnverifiedError } from './walletVault';

function localTestSession() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  if (!quickTestAllowed(process.env.EXPO_PUBLIC_QUICK_TEST_WALLET, process.env.EXPO_PUBLIC_ENV,
    process.env.EXPO_PUBLIC_ARC_CHAIN_ID, window.location.hostname)) return;
  try {
    if (window.crypto?.subtle && window.indexedDB) return quickTestSession(window.sessionStorage);
  } catch { /* Restricted browser: keep the usual memory-only wallet. */ }
}
const testSession = localTestSession();

export const canCreateQuickTestWallet = () => Boolean(testSession);
export const isQuickTestWallet = () => useWalletStore.getState().quick;
export function usesEphemeralBrowserWallet() { return Platform.OS === 'web'; }
const vault = createWalletAccounts(usesEphemeralBrowserWallet() ? browserWallets(testSession) : {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: async (key, value) => {
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  },
  removeItem: async (key) => {
    await SecureStore.deleteItemAsync(key);
  },
}, Boolean(testSession));

type Address = WalletInfo['address'];
const active = () => useWalletStore.getState().address;
let changing = false;

function requireTestnet() {
  if (process.env.EXPO_PUBLIC_ENV !== 'testnet' || process.env.EXPO_PUBLIC_ARC_CHAIN_ID !== '5042002') {
    throw new Error('Wallet management is available only on Arc Testnet.');
  }
}

export async function restoreWalletSession() {
  const record = await vault.read();
  const { active: address, entries, vault: pair } = await vault.list();
  if ((record?.address ?? null) !== address) throw new Error('Wallet changed while loading.');
  const entry = entries.find(e => e.address === address);
  useWalletStore.getState().setAddress(address, entry?.quick, entry?.original, pair);
  return address;
}

async function change(expected: string | null, operation: () => Promise<Address | null>) {
  requireTestnet();
  if (changing || active() !== expected) throw new Error('Wallet changed. Check your active wallet.');
  changing = true;
  try {
    if (expected) await ensureCriticalAuth();
    const address = await operation();
    await restoreWalletSession();
    return address;
  } finally { changing = false; }
}

export async function listWallets() {
  requireTestnet();
  await ensureCriticalAuth();
  const result = await vault.list();
  assertActive(active(), result.active);
  return result;
}
export const pairVault = (pair: VaultPair, expected: Address) => change(expected, () => vault.pair(pair, expected));
export const unpairVault = (pair: VaultPair, expected: Address, suffix: string) =>
  change(expected, () => vault.unpair(pair, expected, suffix));
export const switchWallet = (target: Address, expected: Address) => change(expected, () => vault.select(target, expected));
export const removeActiveWallet = (expected: Address) => change(expected, () => vault.removeActive(expected));
export const saveWalletSecurely = (wallet: WalletInfo, options: SaveWalletOptions) =>
  change(options.expectedCurrentAddress ?? null, () => vault.add(wallet, options));

export async function createQuickTestWallet() {
  if (!testSession) throw new Error('Quick creation is restricted to localhost.');
  const expectedCurrentAddress = active();
  const wallet = await createNewWallet();
  await change(expectedCurrentAddress, () => vault.add(wallet, { expectedCurrentAddress }, true));
  return wallet.address;
}

async function authorizeActive(expected: string | null) {
  if (changing) throw new Error('Wallet switch in progress.');
  assertActive(expected, active());
  await ensureCriticalAuth();
  const { active: stored, vault: pair } = await vault.list();
  if (changing) throw new Error('Wallet switch in progress.');
  assertActive(expected, stored);
  assertActive(expected, active());
  return { pair, address: stored! };
}

export async function authorizeSigner(expected: string | null) {
  const { pair, address } = await authorizeActive(expected);
  checkSigningRole(pair, address);
}

// Hold's key never leaves this adapter for a transfer: only a one-use signer does.
export async function vaultTransferSigner(move: VaultTransfer, onSigned: (hash: `0x${string}`) => void) {
  async function authorize(expected: Address) {
    requireTestnet();
    const { pair, address } = await authorizeActive(expected);
    checkSigningRole(pair, address, move);
  }
  await authorize(move.from);
  const record = await vault.read();
  assertActive(move.from, record?.address ?? null);
  return vaultSigningAccount(record!.privateKey, move, authorize, onSigned);
}

export async function loadPrivateKey(expected: string | null = active()) {
  const record = await vault.read();
  await authorizeSigner(expected);
  assertActive(expected, active());
  assertActive(expected, record?.address ?? null);
  return record!.privateKey;
}
export async function loadSeedPhrase() {
  const expected = active();
  await authorizeActive(expected);
  const record = await vault.read();
  assertActive(expected, record?.address ?? null);
  if (record?.needsRecoveryVerification) throw new Error('Verify your existing recovery backup in Security backup before revealing this legacy phrase.');
  if (record?.kind === 'phrase' && record.mnemonic && (await deriveFromMnemonic(record.mnemonic)).address !== record.address) {
    throw new Error('Stored recovery phrase does not match this wallet. Verify your offline backup in Security backup.');
  }
  assertActive(expected, active());
  return record?.mnemonic ?? null;
}
export async function loadRecoveryMetadata(): Promise<RecoveryMetadata | null> {
  const record = await vault.read();
  if ((record?.address ?? null) !== active()) throw new Error('Wallet changed. Reload T Pay before continuing.');
  if (!record) return null;
  const { address, kind, wordCount, verifiedAt, needsRecoveryVerification } = record;
  return { address, kind, wordCount, verifiedAt, needsRecoveryVerification };
}
export async function hasAdvancedRecoveryPassphrase() { return (await loadRecoveryMetadata())?.kind === 'passphrase'; }
export async function hasWallet() { return (await vault.read()) !== null; }
export async function verifyRecoveryBackup(address: string, mnemonic: string, passphrase: string) {
  await authorizeActive(address);
  await vault.verifyBackup(address, mnemonic, passphrase);
}
