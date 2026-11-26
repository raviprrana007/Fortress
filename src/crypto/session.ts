/**
 * Vault Session Manager — holds non-extractable runtime CryptoKeys and per-entry
 * sealed secrets strictly in an unexported module closure.
 *
 * - Never stores raw master passwords.
 * - All CryptoKey instances are non-extractable (extractable: false).
 * - Sensitive entry fields (password, notes, TOTP, password customFields) are sealed
 *   under an ephemeral per-session AES-GCM key and decrypted lazily on demand.
 */

import {
  encryptWithKey,
  decryptWithKey,
  bufferToBase64,
  wipeBuffer,
  type VaultCryptoKeys,
} from './vault';
import type { ActivityAction, ActivityLog, CustomField, EncryptedActivityLog, VaultEntry } from '@/types';
import { activityLogRepository } from '@/db/repository';

export interface SealedEntrySecrets {
  password: string;
  notes: string;
  twoFactorSecret?: string;
  passwordCustomFields: Record<string, string>;
}

let activeKeys: VaultCryptoKeys | null = null;
let sessionSealKey: CryptoKey | null = null;
let reuseMacKey: CryptoKey | null = null;
const sealedSecretsMap = new Map<string, { iv: string; blob: string }>();

export async function initVaultSession(keys: VaultCryptoKeys): Promise<void> {
  clearVaultSession();
  activeKeys = keys;
  sessionSealKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  reuseMacKey = await crypto.subtle.generateKey(
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign']
  );
}

export function clearVaultSession(): void {
  activeKeys = null;
  sessionSealKey = null;
  reuseMacKey = null;
  sealedSecretsMap.clear();
}

export function getActiveVaultKeys(): VaultCryptoKeys {
  if (!activeKeys) {
    throw new Error('Vault is locked');
  }
  return activeKeys;
}

export function updateActiveVaultKeys(keys: VaultCryptoKeys): void {
  activeKeys = keys;
}

export function hasActiveVaultKeys(): boolean {
  return activeKeys !== null && sessionSealKey !== null;
}

async function computePasswordReuseToken(password: string): Promise<string | undefined> {
  if (!password || !reuseMacKey) return undefined;
  const bytes = new TextEncoder().encode(password);
  let sig: ArrayBuffer | null = null;
  try {
    sig = await crypto.subtle.sign('HMAC', reuseMacKey, bytes);
    return bufferToBase64(sig);
  } finally {
    wipeBuffer(bytes, sig);
  }
}

/**
 * Seal sensitive fields of a VaultEntry in memory and return a scrubbed entry
 * containing zero plaintext passwords, notes, or TOTP secrets.
 */
export async function sealEntryForMemory(entry: VaultEntry): Promise<VaultEntry> {
  if (!sessionSealKey) {
    throw new Error('Vault session not initialized');
  }

  const passwordCustomFields: Record<string, string> = {};
  const scrubbedCustomFields: CustomField[] = entry.customFields.map(field => {
    if (field.type === 'password' && field.value) {
      passwordCustomFields[field.id] = field.value;
      return { ...field, value: '' };
    }
    return field;
  });

  const secrets: SealedEntrySecrets = {
    password: entry.password || '',
    notes: entry.notes || '',
    twoFactorSecret: entry.twoFactorSecret,
    passwordCustomFields,
  };

  const sealed = await encryptWithKey(
    secrets,
    sessionSealKey,
    `fortress:entry-seal:v2:${entry.id}`
  );
  sealedSecretsMap.set(entry.id, sealed);

  const reuseToken = await computePasswordReuseToken(secrets.password);

  return {
    ...entry,
    password: '',
    notes: '',
    twoFactorSecret: undefined,
    customFields: scrubbedCustomFields,
    hasPassword: Boolean(secrets.password),
    hasNotes: Boolean(secrets.notes),
    hasTwoFactor: Boolean(secrets.twoFactorSecret),
    passwordReuseToken: reuseToken,
  };
}

export async function unsealEntrySecrets(entryId: string): Promise<SealedEntrySecrets> {
  if (!sessionSealKey) {
    throw new Error('Vault is locked');
  }
  const sealed = sealedSecretsMap.get(entryId);
  if (!sealed) {
    return { password: '', notes: '', twoFactorSecret: undefined, passwordCustomFields: {} };
  }
  return decryptWithKey<SealedEntrySecrets>(
    sealed.iv,
    sealed.blob,
    sessionSealKey,
    `fortress:entry-seal:v2:${entryId}`
  );
}

export function deleteSealedEntry(entryId: string): void {
  sealedSecretsMap.delete(entryId);
}

export async function rehydrateEntriesForPersistence(entries: VaultEntry[]): Promise<VaultEntry[]> {
  const result: VaultEntry[] = [];
  for (const entry of entries) {
    const secrets = await unsealEntrySecrets(entry.id);
    const fullCustomFields = entry.customFields.map(cf =>
      cf.type === 'password' && secrets.passwordCustomFields[cf.id] !== undefined
        ? { ...cf, value: secrets.passwordCustomFields[cf.id] }
        : cf
    );
    const { hasPassword: _hp, hasNotes: _hn, hasTwoFactor: _htf, passwordReuseToken: _rt, ...clean } = entry;
    result.push({
      ...clean,
      password: secrets.password,
      notes: secrets.notes,
      twoFactorSecret: secrets.twoFactorSecret,
      customFields: fullCustomFields,
    });
  }
  return result;
}

// ─── Encrypted Activity Log Helpers ───────────────────────────────────────────

export async function recordEncryptedActivity(
  action: ActivityAction,
  details?: { entryId?: string; entryName?: string; metadata?: Record<string, string> }
): Promise<void> {
  if (!activeKeys) return;
  const id = crypto.randomUUID();
  const timestamp = Date.now();
  const payload: ActivityLog = {
    id,
    action,
    entryId: details?.entryId,
    entryName: details?.entryName,
    timestamp,
    metadata: details?.metadata,
  };

  const encrypted = await encryptWithKey(
    payload,
    activeKeys.dek,
    `fortress:activity:v2:${id}`
  );

  // Coarse 1-hour bucket for pruning/ordering without leaking fine-grained activity times
  const order = Math.floor(timestamp / 3_600_000);
  const record: EncryptedActivityLog = {
    id,
    iv: encrypted.iv,
    blob: encrypted.blob,
    order,
    version: 2,
  };

  await activityLogRepository.addEncrypted(record);
}

export async function loadDecryptedActivityLogs(days = 90): Promise<ActivityLog[]> {
  if (!activeKeys) return [];
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const records = await activityLogRepository.getAllEncrypted();
  const logs: ActivityLog[] = [];

  for (const rec of records) {
    try {
      const decrypted = await decryptWithKey<ActivityLog>(
        rec.iv,
        rec.blob,
        activeKeys.dek,
        `fortress:activity:v2:${rec.id}`
      );
      if (decrypted.timestamp >= cutoff) {
        logs.push(decrypted);
      }
    } catch {
      // Skip corrupted or unauthenticated entries
    }
  }

  return logs.sort((a, b) => b.timestamp - a.timestamp);
}

