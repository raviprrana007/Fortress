/**
 * Vault Service — manages encrypted vault CRUD operations using KEK -> DEK wrapping.
 * - Zero plaintext metadata stored in IndexedDB.
 * - Sensitive fields sealed in memory under an ephemeral session key and decrypted lazily.
 */

import {
  createWrappedVaultKeys,
  unwrapVaultKeys,
  unwrapKeysWithWebAuthn,
  rewrapVaultKeys,
  encryptVaultPayload,
  decryptVaultPayload,
  VAULT_ALGORITHM,
  VAULT_KDF,
  VAULT_VERSION,
} from '@/crypto/vault';
import {
  initVaultSession,
  clearVaultSession,
  getActiveVaultKeys,
  updateActiveVaultKeys,
  sealEntryForMemory,
  unsealEntrySecrets,
  rehydrateEntriesForPersistence,
  type SealedEntrySecrets,
} from '@/crypto/session';
import { vaultRepository } from '@/db/repository';
import { scorePassword } from '@/crypto/generator';
import type { AuthAccount, VaultEntry, EncryptedVault, EntryCategory, CustomField } from '@/types';

export interface VaultData {
  entries: VaultEntry[];
  version: number;
}

// ─── Vault Initialization ─────────────────────────────────────────────────────

export async function initializeVault(masterPassword: string): Promise<void> {
  await initializeVaultWithEntries(masterPassword, []);
}

export async function initializeVaultWithEntries(
  masterPassword: string,
  entries: VaultEntry[]
): Promise<VaultEntry[]> {
  const createdAt = Date.now();
  const wrapped = await createWrappedVaultKeys(masterPassword, 'primary');
  await initVaultSession(wrapped.keys);

  const vaultData: VaultData = { entries, version: VAULT_VERSION };
  const record = await encryptVaultPayload(vaultData, wrapped.keys.dek, wrapped.keys.macKey, {
    id: 'primary',
    salt: wrapped.salt,
    wrapIv: wrapped.wrapIv,
    wrappedDek: wrapped.wrappedDek,
    macWrapIv: wrapped.macWrapIv,
    wrappedMacKey: wrapped.wrappedMacKey,
    algorithm: VAULT_ALGORITHM,
    kdf: VAULT_KDF,
    kdfIterations: wrapped.kdfIterations,
    version: VAULT_VERSION,
    createdAt,
    updatedAt: createdAt,
  });

  await vaultRepository.save(record);
  return Promise.all(entries.map(sealEntryForMemory));
}

// ─── Unlock / Lock ────────────────────────────────────────────────────────────

export async function unlockVault(masterPassword: string): Promise<VaultEntry[]> {
  const record = await vaultRepository.get();
  if (!record) throw new Error('No vault found. Please create an account first.');

  const keys = await unwrapVaultKeys(masterPassword, record);
  const vaultData = await decryptVaultPayload<VaultData>(record, keys.dek, keys.macKey);
  await initVaultSession(keys);

  return Promise.all(vaultData.entries.map(sealEntryForMemory));
}

export async function unlockVaultWithWebAuthn(
  wrappingKey: CryptoKey,
  account: AuthAccount
): Promise<VaultEntry[]> {
  const record = await vaultRepository.get();
  if (!record) throw new Error('No vault found.');
  if (
    !account.webAuthnWrapIv ||
    !account.webAuthnWrappedDek ||
    !account.webAuthnMacWrapIv ||
    !account.webAuthnWrappedMacKey
  ) {
    throw new Error('WebAuthn key wrapping not configured for this account.');
  }

  const keys = await unwrapKeysWithWebAuthn(
    wrappingKey,
    record.id,
    account.webAuthnWrapIv,
    account.webAuthnWrappedDek,
    account.webAuthnMacWrapIv,
    account.webAuthnWrappedMacKey
  );
  const vaultData = await decryptVaultPayload<VaultData>(record, keys.dek, keys.macKey);
  await initVaultSession(keys);

  return Promise.all(vaultData.entries.map(sealEntryForMemory));
}

export async function rotateMasterPasswordKeys(
  oldPassword: string,
  newPassword: string
): Promise<void> {
  const record = await vaultRepository.get();
  if (!record) throw new Error('No vault found.');

  const { updatedRecord, keys } = await rewrapVaultKeys(oldPassword, newPassword, record);
  await vaultRepository.save(updatedRecord);
  updateActiveVaultKeys(keys);
}

export function lockVaultSession(): void {
  clearVaultSession();
}

// ─── Entry Operations ─────────────────────────────────────────────────────────

export function createEntry(partial: Partial<VaultEntry>): VaultEntry {
  const now = Date.now();
  const password = partial.password || '';
  return {
    id: crypto.randomUUID(),
    name: partial.name || '',
    username: partial.username || '',
    email: partial.email || '',
    password,
    url: partial.url || '',
    notes: partial.notes || '',
    category: (partial.category as EntryCategory) || 'login',
    tags: partial.tags || [],
    isFavorite: partial.isFavorite || false,
    customFields: (partial.customFields as CustomField[]) || [],
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    passwordChangedAt: now,
    strength: scorePassword(password),
    twoFactorSecret: partial.twoFactorSecret,
  };
}

export async function updateSealedEntry(
  entries: VaultEntry[],
  id: string,
  updates: Partial<VaultEntry>
): Promise<VaultEntry[]> {
  const result: VaultEntry[] = [];
  for (const entry of entries) {
    if (entry.id !== id) {
      result.push(entry);
      continue;
    }

    const existingSecrets = await unsealEntrySecrets(id);
    const nextPassword = updates.password !== undefined ? updates.password : existingSecrets.password;
    const passwordChanged = updates.password !== undefined && updates.password !== existingSecrets.password;

    const mergedCustomFields = updates.customFields !== undefined
      ? updates.customFields
      : entry.customFields.map(cf =>
          cf.type === 'password' && existingSecrets.passwordCustomFields[cf.id] !== undefined
            ? { ...cf, value: existingSecrets.passwordCustomFields[cf.id] }
            : cf
        );

    const fullEntry: VaultEntry = {
      ...entry,
      ...updates,
      password: nextPassword,
      notes: updates.notes !== undefined ? updates.notes : existingSecrets.notes,
      twoFactorSecret: updates.twoFactorSecret !== undefined ? updates.twoFactorSecret : existingSecrets.twoFactorSecret,
      customFields: mergedCustomFields,
      updatedAt: Date.now(),
      passwordChangedAt: passwordChanged ? Date.now() : entry.passwordChangedAt,
      strength: updates.password !== undefined ? scorePassword(nextPassword) : entry.strength,
    };

    result.push(await sealEntryForMemory(fullEntry));
  }
  return result;
}

export function deleteEntryFromList(entries: VaultEntry[], id: string): VaultEntry[] {
  return entries.filter(e => e.id !== id);
}

export async function revealEntrySecrets(entryId: string): Promise<SealedEntrySecrets> {
  return unsealEntrySecrets(entryId);
}

export async function getPlaintextEntriesForExport(entries: VaultEntry[]): Promise<VaultEntry[]> {
  return rehydrateEntriesForPersistence(entries);
}

// ─── Persist Encrypted Vault ──────────────────────────────────────────────────

export async function persistVault(entries: VaultEntry[]): Promise<void> {
  const record = await vaultRepository.get();
  if (!record) throw new Error('No vault record found');

  const keys = getActiveVaultKeys();
  const rehydrated = await rehydrateEntriesForPersistence(entries);
  const vaultData: VaultData = { entries: rehydrated, version: VAULT_VERSION };

  const updatedRecord: EncryptedVault = await encryptVaultPayload(
    vaultData,
    keys.dek,
    keys.macKey,
    {
      id: record.id,
      salt: record.salt,
      wrapIv: record.wrapIv,
      wrappedDek: record.wrappedDek,
      macWrapIv: record.macWrapIv,
      wrappedMacKey: record.wrappedMacKey,
      algorithm: VAULT_ALGORITHM,
      kdf: VAULT_KDF,
      kdfIterations: record.kdfIterations,
      version: VAULT_VERSION,
      createdAt: record.createdAt,
      updatedAt: Date.now(),
    }
  );

  // Clear temporary plaintext references
  rehydrated.length = 0;
  vaultData.entries = [];

  await vaultRepository.save(updatedRecord);
}

// ─── Duplicate Detection ──────────────────────────────────────────────────────

export function findDuplicates(entries: VaultEntry[]): Map<string, VaultEntry[]> {
  const byUrl = new Map<string, VaultEntry[]>();

  for (const entry of entries) {
    if (!entry.url) continue;
    try {
      const hostname = new URL(entry.url).hostname;
      if (!byUrl.has(hostname)) byUrl.set(hostname, []);
      byUrl.get(hostname)!.push(entry);
    } catch { /* skip invalid URLs */ }
  }

  const result = new Map<string, VaultEntry[]>();
  for (const [key, list] of byUrl.entries()) {
    if (list.length > 1) result.set(key, list);
  }
  return result;
}

// ─── Vault Health ─────────────────────────────────────────────────────────────

export function getPasswordAge(entry: VaultEntry): number {
  return Math.floor((Date.now() - entry.passwordChangedAt) / (1000 * 60 * 60 * 24));
}

export function isPasswordOld(entry: VaultEntry, thresholdDays = 90): boolean {
  return getPasswordAge(entry) > thresholdDays;
}
