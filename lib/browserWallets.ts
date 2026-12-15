import { ACCOUNTS_KEY, parseDirectory, recordKey } from './walletAccounts';
import type { quickTestSession } from './quickTestWallet';
import { VAULT_KEY, type VaultStorage } from './walletVault';

// In-memory by default. Only locally generated quick-test records may cross a reload.
export function browserWallets(session?: ReturnType<typeof quickTestSession>): VaultStorage {
  const memory = new Map<string, string>();
  let opening: Promise<void> | undefined;
  async function hydrate() {
    const raw = await session?.load();
    if (!raw) return;
    const snapshot = JSON.parse(raw);
    if (snapshot.version === 2) {
      memory.set(VAULT_KEY, raw);
      return;
    }
    if (snapshot.format !== 'quick-accounts-v1') throw new Error('Unknown test wallet format.');
    const dir = parseDirectory(snapshot.index);
    for (const entry of dir.entries) {
      const key = recordKey(entry);
      const value = snapshot.records[key];
      if (!entry.quick || typeof value !== 'string' || JSON.parse(value).address !== entry.address) {
        throw new Error('Invalid test wallet snapshot.');
      }
      memory.set(key, value);
    }
    memory.set(ACCOUNTS_KEY, snapshot.index);
  }
  async function persist(key: string, value: string) {
    if (!session) return;
    const raw = key === ACCOUNTS_KEY ? value : memory.get(ACCOUNTS_KEY);
    if (!raw) {
      if (key === VAULT_KEY && memory.has(key)) await session.retain(value);
      return;
    }
    const dir = parseDirectory(raw);
    const entries = dir.entries.filter(e => e.quick);
    if (key !== ACCOUNTS_KEY && !entries.some(e => recordKey(e) === key)) return;
    if (!entries.length) { session.clear(); return; }
    const records: Record<string, string> = {};
    for (const entry of entries) {
      const slot = recordKey(entry);
      const record = slot === key ? value : memory.get(slot);
      if (!record || JSON.parse(record).address !== entry.address || JSON.parse(record).kind !== 'phrase') {
        throw new Error('Could not verify this test wallet.');
      }
      records[slot] = record;
    }
    const active = entries.find(e => e.address === dir.active)?.address ?? entries[0].address;
    const vault = entries.some(e => e.address === dir.vault?.hold) ? dir.vault : undefined;
    const index = JSON.stringify({ version: 1, active, entries, vault });
    const snapshot = JSON.stringify({ format: 'quick-accounts-v1', index, records });
    await session.retain(snapshot);
    if (await session.load() !== snapshot) throw new Error('Test wallet could not be read back.');
  }
  return {
    async getItem(key) {
      await (opening ??= hydrate());
      return memory.get(key) ?? null;
    },
    async setItem(key, value) {
      await (opening ??= hydrate());
      await persist(key, value);
      memory.set(key, value);
    },
    async removeItem(key) {
      await (opening ??= hydrate());
      memory.delete(key);
    },
  };
}
