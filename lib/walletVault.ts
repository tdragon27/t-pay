import { deriveFromMnemonic, importFromPrivateKey, validateMnemonic, type WalletInfo } from './walletCrypto';
import { matchesRecoveryProof, type RecoveryProof } from '../utils/recoveryProof';

export const VAULT_KEY = 'tpay_wallet_record_v2';
export const LEGACY_KEYS = {
  privateKey: 'tpay_private_key_v1', mnemonic: 'tpay_seed_phrase_v1', advanced: 'tpay_advanced_recovery_enabled_v1',
} as const;
export interface VaultStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
export interface RecoveryMetadata {
  address: `0x${string}`;
  kind: 'phrase' | 'passphrase' | 'private-key';
  wordCount: number;
  verifiedAt: number | null;
  needsRecoveryVerification: boolean;
}
interface WalletRecord extends RecoveryMetadata {
  version: 2;
  privateKey: `0x${string}`;
  mnemonic?: string;
}
export interface SaveWalletOptions {
  proof?: RecoveryProof;
  /** Omit only for callers that have independently confirmed replacement. */
  expectedCurrentAddress?: string | null;
}
export class WalletSaveUnverifiedError extends Error {
  constructor() {
    super('Wallet save is not yet verified. Stay on this screen and retry with the same recovery details.');
    this.name = 'WalletSaveUnverifiedError';
  }
}

export function createWalletVault(storage: VaultStorage) {
  let tail: Promise<unknown> = Promise.resolve();
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation);
    tail = result.catch(() => undefined);
    return result;
  }
  async function read(): Promise<WalletRecord | null> {
    const raw = await storage.getItem(VAULT_KEY);
    if (raw !== null) {
      try {
        const value = JSON.parse(raw);
        if (value.version === 2 && value.deleted === true) return null;
        const wallet = await importFromPrivateKey(value.privateKey);
        if (value.version !== 2 || wallet.address !== value.address ||
          !['phrase', 'passphrase', 'private-key'].includes(value.kind) ||
          (value.kind === 'private-key' ? value.mnemonic !== undefined || value.wordCount !== 0 :
            typeof value.mnemonic !== 'string' || !validateMnemonic(value.mnemonic) || value.wordCount !== value.mnemonic.split(' ').length) ||
          (value.verifiedAt !== null && (!Number.isFinite(value.verifiedAt) || value.verifiedAt <= 0)) ||
          typeof value.needsRecoveryVerification !== 'boolean') throw new Error();
        return value as WalletRecord;
      } catch {
        // Never resurrect a previous wallet when the active record is corrupt.
        throw new Error('Wallet storage could not be verified. Do not replace it; restore from your backup.');
      }
    }
    const key = await storage.getItem(LEGACY_KEYS.privateKey);
    if (!key) return null;
    const wallet = await importFromPrivateKey(key);
    const mnemonic = await storage.getItem(LEGACY_KEYS.mnemonic);
    const advanced = (await storage.getItem(LEGACY_KEYS.advanced)) === '1';
    let usableSeed = mnemonic && validateMnemonic(mnemonic) ? mnemonic.trim().toLowerCase().split(/\s+/).join(' ') : undefined;
    if (usableSeed && !advanced) {
      const restored = await deriveFromMnemonic(usableSeed);
      if (restored.address !== wallet.address) usableSeed = undefined;
    }
    // Advanced legacy records cannot be linked to a seed without the passphrase.
    // Keep signing with the original key, but do not reveal an unverified seed.
    return {
      version: 2, privateKey: wallet.privateKey, address: wallet.address, mnemonic: usableSeed,
      kind: usableSeed ? advanced ? 'passphrase' : 'phrase' : 'private-key',
      wordCount: usableSeed?.split(' ').length ?? 0, verifiedAt: null,
      needsRecoveryVerification: Boolean(usableSeed && advanced),
    };
  }
  async function cleanupLegacy() {
    for (const key of Object.values(LEGACY_KEYS)) {
      // The committed record/tombstone remains authoritative if cleanup fails.
      try { await storage.removeItem(key); } catch { /* Retry on the next explicit save or wipe. */ }
    }
  }
  async function commit(record: WalletRecord) {
    const serialized = JSON.stringify(record);
    try {
      await storage.setItem(VAULT_KEY, serialized);
      if (await storage.getItem(VAULT_KEY) !== serialized) throw new Error();
    } catch { throw new WalletSaveUnverifiedError(); }
    await cleanupLegacy();
  }
  return {
    read: () => serial(read),
    save: (wallet: WalletInfo, options: SaveWalletOptions = {}) => serial(async () => {
      const previous = await read();
      if (options.expectedCurrentAddress !== undefined &&
        (previous?.address.toLowerCase() ?? null) !== (options.expectedCurrentAddress?.toLowerCase() ?? null) &&
        // A retry after a read-back failure may already have committed this wallet.
        previous?.address !== wallet.address) {
        throw new Error('The active wallet changed. Review the address again before replacing it.');
      }
      const fromKey = await importFromPrivateKey(wallet.privateKey);
      if (fromKey.address !== wallet.address) throw new Error('Wallet address does not match its key.');
      let mnemonic: string | undefined;
      if (wallet.mnemonic) {
        const restored = await deriveFromMnemonic(wallet.mnemonic, wallet.recoveryPassphrase);
        if (restored.address !== wallet.address) throw new Error('Recovery phrase does not restore this wallet.');
        mnemonic = restored.mnemonic;
      }
      let verifiedAt: number | null = null;
      if (options.proof) {
        if (!mnemonic || !matchesRecoveryProof(mnemonic, options.proof) ||
          (options.proof.passphrase ?? '').normalize('NFKD') !== (wallet.recoveryPassphrase ?? '').normalize('NFKD')) {
          throw new Error('Backup check did not match. Check the words and their order.');
        }
        verifiedAt = Date.now();
      }
      await commit({
        version: 2, address: wallet.address, privateKey: wallet.privateKey, mnemonic,
        kind: mnemonic ? wallet.recoveryPassphrase ? 'passphrase' : 'phrase' : 'private-key',
        wordCount: mnemonic?.split(' ').length ?? 0, verifiedAt, needsRecoveryVerification: false,
      });
    }),
    verifyBackup: (address: string, mnemonic: string, passphrase: string) => serial(async () => {
      const current = await read();
      if (!current || current.address.toLowerCase() !== address.toLowerCase()) throw new Error('The active wallet changed. Reopen the backup screen.');
      const restored = await deriveFromMnemonic(mnemonic, passphrase);
      if (restored.address !== current.address) throw new Error('This backup opens a different address. Nothing has been changed.');
      await commit({
        ...current, mnemonic: restored.mnemonic, wordCount: restored.mnemonic!.split(' ').length,
        kind: passphrase ? 'passphrase' : 'phrase', verifiedAt: Date.now(), needsRecoveryVerification: false,
      });
    }),
    wipe: () => serial(async () => {
      await storage.setItem(VAULT_KEY, JSON.stringify({ version: 2, deleted: true }));
      await cleanupLegacy();
    }),
  };
}
