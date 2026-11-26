/**
 * IndexedDB database layer using the `idb` library.
 * Schema version 2 — zero plaintext vault or activity log metadata.
 *
 * Stores:
 *  - encrypted_vault: The single AES-256-GCM + HMAC-SHA256 authenticated vault blob
 *  - account: User profile & PBKDF2-SHA512 auth verifier
 *  - activity_log: AES-256-GCM encrypted audit trail
 */

import { openDB, type IDBPDatabase } from 'idb';
import type { EncryptedVault, AuthAccount, EncryptedActivityLog } from '@/types';

const DB_NAME = 'fortress-db';
const DB_VERSION = 2;

export interface FortressDB {
  encrypted_vault: {
    key: string;
    value: EncryptedVault;
  };
  account: {
    key: string;
    value: AuthAccount;
  };
  activity_log: {
    key: string;
    value: EncryptedActivityLog;
    indexes: { by_order: number };
  };
}

let db: IDBPDatabase<FortressDB> | null = null;
let dbPromise: Promise<IDBPDatabase<FortressDB>> | null = null;

export async function getDB(): Promise<IDBPDatabase<FortressDB>> {
  if (db) return db;
  if (dbPromise) return dbPromise;

  dbPromise = openDB<FortressDB>(DB_NAME, DB_VERSION, {
    upgrade(database, oldVersion) {
      if (!database.objectStoreNames.contains('encrypted_vault')) {
        database.createObjectStore('encrypted_vault', { keyPath: 'id' });
      }

      if (!database.objectStoreNames.contains('account')) {
        database.createObjectStore('account', { keyPath: 'id' });
      }

      // Recreate activity_log on upgrade to v2 to purge any legacy plaintext logs
      if (oldVersion < 2 && database.objectStoreNames.contains('activity_log')) {
        database.deleteObjectStore('activity_log');
      }
      if (!database.objectStoreNames.contains('activity_log')) {
        const logStore = database.createObjectStore('activity_log', { keyPath: 'id' });
        logStore.createIndex('by_order', 'order');
      }
    },
    terminated() {
      db = null;
      dbPromise = null;
    },
  })
    .then(database => {
      db = database;
      return database;
    })
    .catch(err => {
      db = null;
      dbPromise = null;
      throw err;
    });

  return dbPromise;
}

// ─── Vault Repository ─────────────────────────────────────────────────────────

export const vaultRepository = {
  async save(vault: EncryptedVault): Promise<void> {
    const database = await getDB();
    await database.put('encrypted_vault', vault);
  },

  async get(): Promise<EncryptedVault | undefined> {
    const database = await getDB();
    return database.get('encrypted_vault', 'primary');
  },

  async delete(): Promise<void> {
    const database = await getDB();
    await database.delete('encrypted_vault', 'primary');
  },

  async exists(): Promise<boolean> {
    const database = await getDB();
    const count = await database.count('encrypted_vault');
    return count > 0;
  },
};

// ─── Account Repository ───────────────────────────────────────────────────────

export const accountRepository = {
  async save(account: AuthAccount): Promise<void> {
    const database = await getDB();
    await database.put('account', account);
  },

  async get(): Promise<AuthAccount | undefined> {
    const database = await getDB();
    const all = await database.getAll('account');
    return all[0];
  },

  async delete(): Promise<void> {
    const database = await getDB();
    const account = await this.get();
    if (account) await database.delete('account', account.id);
  },

  async exists(): Promise<boolean> {
    const database = await getDB();
    const count = await database.count('account');
    return count > 0;
  },
};

// ─── Encrypted Activity Log Repository ────────────────────────────────────────

export const activityLogRepository = {
  async addEncrypted(log: EncryptedActivityLog): Promise<void> {
    const database = await getDB();
    await database.put('activity_log', log);
    const all = await database.getAllFromIndex('activity_log', 'by_order');
    if (all.length > 500) {
      const toDelete = all.slice(0, all.length - 500);
      for (const entry of toDelete) {
        await database.delete('activity_log', entry.id);
      }
    }
  },

  async getAllEncrypted(): Promise<EncryptedActivityLog[]> {
    const database = await getDB();
    const all = await database.getAllFromIndex('activity_log', 'by_order');
    return all.reverse();
  },

  async clear(): Promise<void> {
    const database = await getDB();
    await database.clear('activity_log');
  },
};

export async function purgeAllDatabaseData(): Promise<void> {
  const database = await getDB();
  const tx = database.transaction(['encrypted_vault', 'account', 'activity_log'], 'readwrite');
  await Promise.all([
    tx.objectStore('encrypted_vault').clear(),
    tx.objectStore('account').clear(),
    tx.objectStore('activity_log').clear(),
    tx.done,
  ]);
}
