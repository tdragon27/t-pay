import { checkPair, vaultRole, type VaultPair } from './vaultPolicy';
import type { WalletInfo } from './walletCrypto';
import { createWalletVault, VAULT_KEY, WalletSaveUnverifiedError, type SaveWalletOptions, type VaultStorage } from './walletVault';

type Address = WalletInfo['address'];
export const ACCOUNTS_KEY = 'tpay_accounts_v1';
export const MAX_WALLETS = 8;
export type WalletEntry = { id: number; address: Address; original?: true; quick?: true };
type Directory = { version: 1; active: Address | null; entries: WalletEntry[]; vault?: VaultPair; removing?: WalletEntry };

export function recordKey(entry: WalletEntry) {
  return entry.original ? VAULT_KEY : 'tpay_account_' + entry.address.toLowerCase();
}

export function parseDirectory(raw: string): Directory {
  try {
    const value: Directory = JSON.parse(raw);
    const { active, entries, removing } = value;
    if (value.version !== 1 || !Array.isArray(entries) || entries.length > MAX_WALLETS ||
        (entries.length === 0 ? active !== null : !entries.some(e => e.address === active))) throw new Error();
    const all = removing ? [...entries, removing] : entries;
    if (all.some(e => !Number.isSafeInteger(e.id) || e.id < 1 || !/^0x[0-9a-fA-F]{40}$/.test(e.address) ||
        (e.original !== undefined && e.original !== true) || (e.quick !== undefined && e.quick !== true)) ||
        new Set(all.map(e => e.address.toLowerCase())).size !== all.length ||
        new Set(all.map(e => e.id)).size !== all.length || all.filter(e => e.original).length > 1) throw new Error();
    if (value.vault !== undefined) checkPair(value.vault, entries);
    return value;
  } catch {
    throw new Error('Wallet list could not be verified. Do not create or replace any wallets.');
  }
}

export function assertActive(expected: string | null, actual: string | null) {
  if (!expected || !actual || expected.toLowerCase() !== actual.toLowerCase()) {
    throw new Error('Active wallet changed. Reopen this action and check the sender.');
  }
}

export function createWalletAccounts(storage: VaultStorage, originalQuick = false) {
  const original = createWalletVault(storage);
  let tail: Promise<unknown> = Promise.resolve();
  function serial<T>(operation: () => Promise<T>) {
    const result = tail.then(operation);
    tail = result.catch(() => undefined);
    return result;
  }
  function vault(entry: WalletEntry) {
    if (entry.original) return original;
    const key = recordKey(entry);
    return createWalletVault({
      getItem: async k => k === VAULT_KEY ? storage.getItem(key) : null,
      setItem: async (k, value) => {
        if (k !== VAULT_KEY) throw new Error('Invalid wallet record.');
        await storage.setItem(key, value);
      },
      removeItem: async () => { /* Legacy keys belong to the original wallet only. */ },
    });
  }
  async function commit(dir: Directory) {
    const raw = JSON.stringify(dir);
    parseDirectory(raw);
    try {
      await storage.setItem(ACCOUNTS_KEY, raw);
      if (await storage.getItem(ACCOUNTS_KEY) !== raw) throw new Error();
    } catch { throw new WalletSaveUnverifiedError(); }
  }
  // Commit the replacement pointer first. A crash during deletion is retried on boot.
  async function finishRemoval(dir: Directory) {
    if (!dir.removing) return dir;
    const target = vault(dir.removing);
    const prior = await target.read();
    if (prior) {
      assertActive(dir.removing.address, prior.address);
      await target.wipe();
      if (await target.read()) throw new Error('Could not verify local wallet removal.');
    }
    const clean = { ...dir, removing: undefined };
    await commit(clean);
    return clean;
  }
  async function directory(): Promise<Directory> {
    const raw = await storage.getItem(ACCOUNTS_KEY);
    if (raw !== null) return finishRemoval(parseDirectory(raw));
    // Legacy v1/v2 stays in its existing slot, including its backup verification state.
    const existing = await original.read();
    return {
      version: 1, active: existing?.address ?? null,
      entries: existing ? [{ id: 1, address: existing.address, original: true, quick: originalQuick || undefined }] : [],
    };
  }
  async function checked(entry: WalletEntry) {
    const record = await vault(entry).read();
    if (!record) throw new Error('Wallet record missing. Check your backup before continuing.');
    assertActive(entry.address, record.address);
    return record;
  }
  const current = (dir: Directory) => dir.entries.find(e => e.address === dir.active);
  let uncertain: Address | undefined;
  return {
    read: () => serial(async () => {
      const entry = current(await directory());
      return entry ? checked(entry) : null;
    }),
    list: () => serial(async () => {
      const dir = await directory();
      return { active: dir.active, entries: dir.entries, vault: dir.vault };
    }),
    pair: (pair: VaultPair, expected: Address) => serial(async () => {
      const dir = await directory();
      assertActive(expected, dir.active);
      if (dir.vault) throw new Error('Unpair your current Vault first.');
      const next = { hold: pair.hold, trade: pair.trade };
      checkPair(next, dir.entries);
      for (const entry of dir.entries) {
        if (vaultRole(next, entry.address)) await checked(entry);
      }
      await commit({ ...dir, vault: next });
      return expected;
    }),
    unpair: (pair: VaultPair, expected: Address, suffix: string) => serial(async () => {
      const dir = await directory();
      assertActive(expected, dir.active);
      if (!dir.vault || dir.vault.hold !== expected || dir.vault.hold !== pair.hold || dir.vault.trade !== pair.trade ||
          suffix.toLowerCase() !== expected.slice(-6).toLowerCase()) {
        throw new Error('Switch to Hold and confirm its address before unpairing.');
      }
      await checked(current(dir)!);
      await commit({ ...dir, vault: undefined });
      return expected;
    }),
    add: (wallet: WalletInfo, options: SaveWalletOptions, quick = false) => serial(async () => {
      const dir = await directory();
      if (uncertain === wallet.address && dir.active === wallet.address) {
        await checked(current(dir)!);
        uncertain = undefined;
        return wallet.address;
      }
      if (options.expectedCurrentAddress !== dir.active) throw new Error('Active wallet changed. Review your wallet list.');
      if (dir.entries.some(e => e.address.toLowerCase() === wallet.address.toLowerCase())) {
        throw new Error('This address is already saved. Switch wallets instead.');
      }
      if (dir.entries.length >= MAX_WALLETS) throw new Error('Wallet limit reached on this device.');
      if (dir.active) await checked(current(dir)!);
      const entry: WalletEntry = {
        id: Math.max(0, ...dir.entries.map(e => e.id)) + 1, address: wallet.address, quick: quick || undefined,
      };
      if (!/^0x[0-9a-fA-F]{40}$/.test(entry.address)) throw new Error('Invalid wallet address.');
      const target = vault(entry);
      // Reuse an unindexed record only on a retry with the identical signing key.
      const previous = await target.read();
      if (previous && (previous.privateKey !== wallet.privateKey || previous.mnemonic !== wallet.mnemonic)) {
        throw new Error('Existing wallet record differs. Check your recovery backup.');
      }
      if (previous?.verifiedAt && !options.proof) throw new Error('Retry using the original backup check.');
      await target.save(wallet, { ...options, expectedCurrentAddress: previous?.address ?? null });
      try {
        await commit({ ...dir, active: entry.address, entries: [...dir.entries, entry] });
      } catch (error) {
        uncertain = wallet.address;
        throw error;
      }
      uncertain = undefined;
      return entry.address;
    }),
    select: (address: Address, expected: Address) => serial(async () => {
      const dir = await directory();
      assertActive(expected, dir.active);
      const entry = dir.entries.find(e => e.address === address);
      if (!entry) throw new Error('Wallet not found.');
      await checked(entry);
      await commit({ ...dir, active: entry.address });
      return entry.address;
    }),
    removeActive: (expected: Address) => serial(async () => {
      const dir = await directory();
      assertActive(expected, dir.active);
      if (vaultRole(dir.vault, expected)) throw new Error('Unpair the Vault before removing either wallet.');
      const removing = current(dir)!;
      await checked(removing);
      const entries = dir.entries.filter(e => e !== removing);
      if (entries.length) await checked(entries[0]);
      const next = { ...dir, entries, active: entries[0]?.address ?? null, removing };
      await commit(next);
      await finishRemoval(next);
      return next.active;
    }),
    verifyBackup: (address: string, mnemonic: string, passphrase: string) => serial(async () => {
      const dir = await directory();
      assertActive(address, dir.active);
      await vault(current(dir)!).verifyBackup(address, mnemonic, passphrase);
    }),
  };
}
