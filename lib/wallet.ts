// lib/wallet.ts
// Wallet creation/import and secure persistence.

import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { HDKey } from '@scure/bip32';
import {
  generateMnemonic as generateBip39Mnemonic,
  mnemonicToSeedSync,
  validateMnemonic as validateBip39Mnemonic,
} from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3';
import { DERIVATION_PATH } from '@/constants/chains';

export type Hex = `0x${string}`;

const SECURE_KEYS = {
  SEED_PHRASE: 'tpay_seed_phrase_v1',
  PRIVATE_KEY: 'tpay_private_key_v1',
  ADVANCED_RECOVERY_ENABLED: 'tpay_advanced_recovery_enabled_v1',
} as const;

export const BIP39_RECOVERY_WORD_COUNT = 24;
export const ADVANCED_SECRET_WORD_COUNT = 3;

export interface WalletInfo {
  address: `0x${string}`;
  privateKey: Hex;
  mnemonic?: string;
  /** Runtime-only. Never persist this alongside the recovery phrase. */
  recoveryPassphrase?: string;
}

interface BrowserSessionWallet {
  privateKey: Hex;
  mnemonic?: string;
  hasAdvancedRecovery: boolean;
}

// SecureStore has no web implementation. Browser preview credentials remain
// in memory only, so a reload or closed tab destroys them instead of writing
// a seed phrase/private key to localStorage.
let browserSessionWallet: BrowserSessionWallet | null = null;

export function usesEphemeralBrowserWallet(): boolean {
  return Platform.OS === 'web';
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hexNoPrefix: string): Uint8Array {
  if (hexNoPrefix.length % 2 !== 0) {
    throw new Error('Invalid hex length.');
  }
  const out = new Uint8Array(hexNoPrefix.length / 2);
  for (let i = 0; i < hexNoPrefix.length; i += 2) {
    const byte = Number.parseInt(hexNoPrefix.slice(i, i + 2), 16);
    if (Number.isNaN(byte)) {
      throw new Error('Invalid hex string.');
    }
    out[i / 2] = byte;
  }
  return out;
}

function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeRecoveryPassphrase(passphrase: string): string {
  // BIP-39 uses UTF-8 NFKD for the optional passphrase. Do not lowercase,
  // trim, or otherwise alter it: each character is part of the recovery key.
  return passphrase.normalize('NFKD');
}

function checksumAddress(lowerHexNoPrefix: string): `0x${string}` {
  const hashHex = bytesToHex(new Uint8Array(keccak_256(new TextEncoder().encode(lowerHexNoPrefix))));
  let out = '0x';
  for (let i = 0; i < lowerHexNoPrefix.length; i++) {
    const ch = lowerHexNoPrefix[i];
    out += Number.parseInt(hashHex[i], 16) >= 8 ? ch.toUpperCase() : ch.toLowerCase();
  }
  return out as `0x${string}`;
}

function addressFromPrivateKeyBytes(privateKeyBytes: Uint8Array): `0x${string}` {
  const publicKey = secp256k1.getPublicKey(privateKeyBytes, false);
  const publicKeyWithoutPrefix = publicKey.slice(1);
  const hash = keccak_256(publicKeyWithoutPrefix);
  const addressLower = bytesToHex(hash.slice(-20));
  return checksumAddress(addressLower);
}

/**
 * Creates three random BIP-39 English words for T Pay's Advanced Wallet mode.
 * They form a BIP-39 passphrase, not a non-standard 25th mnemonic word.
 */
export function generateAdvancedSecretWords(): string {
  // generateMnemonic uses the platform CSPRNG. The first three words are then
  // used as an independently backed-up passphrase in the deterministic seed.
  return generateBip39Mnemonic(wordlist, 128)
    .split(' ')
    .slice(0, ADVANCED_SECRET_WORD_COUNT)
    .join(' ');
}

/** Normalizes the three generated BIP-39 words for Advanced Wallet recovery. */
export function normalizeAdvancedSecretWords(words: string): string {
  return words.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function hasValidAdvancedSecretWords(words: string): boolean {
  const normalized = normalizeAdvancedSecretWords(words);
  const entries = normalized ? normalized.split(' ') : [];
  return entries.length === ADVANCED_SECRET_WORD_COUNT && entries.every((word) => wordlist.includes(word));
}

export async function createNewWallet(recoveryPassphrase = ''): Promise<WalletInfo> {
  const mnemonic = generateBip39Mnemonic(wordlist, 256);
  return deriveFromMnemonic(mnemonic, recoveryPassphrase);
}

export async function deriveFromMnemonic(
  mnemonic: string,
  recoveryPassphrase = '',
): Promise<WalletInfo> {
  const normalized = normalizeMnemonic(mnemonic);
  if (!validateBip39Mnemonic(normalized, wordlist)) {
    throw new Error('Invalid seed phrase. Please check each word and try again.');
  }

  // MetaMask-compatible path: m/44'/60'/0'/0/0
  const normalizedPassphrase = normalizeRecoveryPassphrase(recoveryPassphrase);
  const seed = mnemonicToSeedSync(normalized, normalizedPassphrase);
  const root = HDKey.fromMasterSeed(seed);
  const child = root.derive(DERIVATION_PATH);
  if (!child.privateKey) {
    throw new Error('Key derivation failed: no private key produced.');
  }

  const privateKey = `0x${bytesToHex(child.privateKey)}` as Hex;
  const address = addressFromPrivateKeyBytes(child.privateKey);

  return {
    address,
    privateKey,
    mnemonic: normalized,
    recoveryPassphrase: normalizedPassphrase || undefined,
  };
}

export async function importFromPrivateKey(rawKey: string): Promise<WalletInfo> {
  const normalized = rawKey.trim().toLowerCase();
  const hex = normalized.startsWith('0x') ? normalized : `0x${normalized}`;
  if (!/^0x[0-9a-f]{64}$/.test(hex)) {
    throw new Error('Invalid private key. Must be 64 hex characters.');
  }

  const privateKeyBytes = hexToBytes(hex.slice(2));
  const address = addressFromPrivateKeyBytes(privateKeyBytes);

  return {
    address,
    privateKey: hex as Hex,
  };
}

export async function saveWalletSecurely(wallet: WalletInfo): Promise<void> {
  if (usesEphemeralBrowserWallet()) {
    browserSessionWallet = {
      privateKey: wallet.privateKey,
      mnemonic: wallet.mnemonic,
      hasAdvancedRecovery: Boolean(wallet.recoveryPassphrase),
    };
    return;
  }

  await SecureStore.setItemAsync(SECURE_KEYS.PRIVATE_KEY, wallet.privateKey, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  if (wallet.mnemonic) {
    await SecureStore.setItemAsync(SECURE_KEYS.SEED_PHRASE, wallet.mnemonic, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }
  if (wallet.recoveryPassphrase) {
    await SecureStore.setItemAsync(SECURE_KEYS.ADVANCED_RECOVERY_ENABLED, '1', {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } else {
    await SecureStore.deleteItemAsync(SECURE_KEYS.ADVANCED_RECOVERY_ENABLED);
  }
  // Intentionally do not persist wallet.recoveryPassphrase. Advanced Wallet
  // users must keep the three secret words separately from their 24 words.
}

export async function loadPrivateKey(): Promise<Hex | null> {
  if (usesEphemeralBrowserWallet()) {
    return browserSessionWallet?.privateKey ?? null;
  }
  const key = await SecureStore.getItemAsync(SECURE_KEYS.PRIVATE_KEY);
  return key as Hex | null;
}

export async function loadSeedPhrase(): Promise<string | null> {
  if (usesEphemeralBrowserWallet()) {
    return browserSessionWallet?.mnemonic ?? null;
  }
  return SecureStore.getItemAsync(SECURE_KEYS.SEED_PHRASE);
}

/** Returns only a non-sensitive marker; the three secret words are never stored. */
export async function hasAdvancedRecoveryPassphrase(): Promise<boolean> {
  if (usesEphemeralBrowserWallet()) {
    return browserSessionWallet?.hasAdvancedRecovery ?? false;
  }
  return (await SecureStore.getItemAsync(SECURE_KEYS.ADVANCED_RECOVERY_ENABLED)) === '1';
}

export async function hasWallet(): Promise<boolean> {
  if (usesEphemeralBrowserWallet()) {
    return browserSessionWallet !== null;
  }
  const key = await SecureStore.getItemAsync(SECURE_KEYS.PRIVATE_KEY);
  return key !== null;
}

export async function wipeWallet(): Promise<void> {
  if (usesEphemeralBrowserWallet()) {
    browserSessionWallet = null;
    return;
  }
  await SecureStore.deleteItemAsync(SECURE_KEYS.PRIVATE_KEY);
  await SecureStore.deleteItemAsync(SECURE_KEYS.SEED_PHRASE);
  await SecureStore.deleteItemAsync(SECURE_KEYS.ADVANCED_RECOVERY_ENABLED);
}

export function validateMnemonic(mnemonic: string): boolean {
  return validateBip39Mnemonic(normalizeMnemonic(mnemonic), wordlist);
}
