import { VAULT_KEY, type VaultStorage } from './walletVault';

export function quickTestAllowed(flag: string | undefined, env: string | undefined, chain: string | undefined, host: string) {
  return flag === '1' && env === 'testnet' && chain === '5042002' &&
    (host === 'localhost' || host === '127.0.0.1' || host === '[::1]');
}

const slot = 'tpay_quick_test_5042002_v1';
type TabStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// Only a non-exportable wrapping key lives in IndexedDB. The encrypted record
// stays in this tab. This is a convenience for local tests, not an XSS defense.
async function wrappingKey(): Promise<CryptoKey> {
  const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(slot, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('Browser storage is busy.'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('keys', 'readwrite');
      const keys = tx.objectStore('keys');
      const existing = keys.get('wrap');
      existing.onsuccess = () => {
        if (!existing.result) keys.add(candidate, 'wrap');
      };
      tx.oncomplete = () => resolve(existing.result ?? candidate);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

export function quickTestSession(tab: TabStore, getKey = wrappingKey) {
  return {
    has: () => tab.getItem(slot) !== null,
    clear: () => tab.removeItem(slot),
    async load() {
      const text = tab.getItem(slot);
      if (!text) return null;
      try {
        const { iv, data } = JSON.parse(text);
        const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, await getKey(), new Uint8Array(data));
        return new TextDecoder().decode(bytes);
      } catch {
        throw new Error('Could not reopen this test wallet. Check browser storage before retrying.');
      }
    },
    async retain(record: string) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(), new TextEncoder().encode(record));
      tab.setItem(slot, JSON.stringify({ iv: Array.from(iv), data: Array.from(new Uint8Array(bytes)) }));
    },
  };
}

export function previewStorage(session?: ReturnType<typeof quickTestSession>) {
  const memory = new Map<string, string>();
  // Opt in only for a freshly generated standard wallet. An import, a regular
  // save or a wipe must never default to keeping browser credentials.
  let pending: string | undefined;
  let active = false;
  const storage: VaultStorage = {
    async getItem(key) {
      if (key === VAULT_KEY && session && !memory.has(key)) {
        const restored = await session.load();
        if (restored) { memory.set(key, restored); active = true; }
      }
      return memory.get(key) ?? null;
    },
    async setItem(key, value) {
      if (key === VAULT_KEY && session) {
        const record = JSON.parse(value);
        const current = memory.get(key);
        const verifiedSameTestWallet = active && current && record.verifiedAt &&
          record.address === JSON.parse(current).address && record.kind === 'phrase';
        if (verifiedSameTestWallet || (pending && record.address === pending && record.kind === 'phrase' && !record.verifiedAt)) {
          await session.retain(value);
          if (await session.load() !== value) throw new Error('Test wallet could not be read back.');
          active = true;
        } else if (active || session.has()) {
          session.clear();
          active = false;
        }
      }
      memory.set(key, value);
    },
    async removeItem(key) {
      if (key === VAULT_KEY) { session?.clear(); active = false; }
      memory.delete(key);
    },
  };
  return {
    storage,
    active: () => active,
    async retainNew(address: string, save: () => Promise<void>) {
      if (!session || pending || session.has()) throw new Error('A new test wallet is not available.');
      pending = address;
      try { await save(); } finally { pending = undefined; }
    },
  };
}
