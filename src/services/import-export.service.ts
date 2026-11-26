/**
 * Import/Export Service
 * - Defaults to AES-256-GCM encrypted Fortress backup format (`fortress-encrypted`)
 *   which includes all vault entries (passwords/secrets), user profile, and all UserSettings.
 * - Strict schema validation, prototype-pollution guards, URL protocol validation,
 *   string control-char sanitization, and CSV formula-injection neutralization
 * - Zeroizes temporary plaintext buffers after encryption/import
 */

import type {
  AuthAccount,
  VaultEntry,
  ImportResult,
  ExportFormat,
  ImportFormat,
  EntryCategory,
  CustomField,
  UserSettings,
} from '@/types';
import { createEntry } from './vault.service';
import {
  encryptExportPayload,
  decryptExportPayload,
  wipeBuffer,
  type EncryptedExportEnvelope,
} from '@/crypto/vault';
import { DEFAULT_GENERATOR_OPTIONS, scorePassword } from '@/crypto/generator';
import { getColorThemeById } from '@/constants/themes';
import { sanitizeSafeUrl } from '@/utils';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_IMPORT_ENTRIES = 10_000;
const MAX_FIELD_LEN = 16_384;

const ALLOWED_CATEGORIES: ReadonlySet<EntryCategory> = new Set([
  'login', 'card', 'identity', 'note', 'ssh-key', 'api-key', 'bank', 'crypto', 'other',
]);

const ALLOWED_CUSTOM_FIELD_TYPES: ReadonlySet<CustomField['type']> = new Set([
  'text', 'password', 'url', 'email', 'phone',
]);

export interface FortressBackupPayload {
  version: number;
  exported_at: string;
  app: 'Fortress Password Manager';
  profile?: {
    displayName: string;
    email: string;
    avatarColor: string;
    createdAt: number;
  };
  settings?: UserSettings;
  entries: VaultEntry[];
}

// ─── Sanitization & Validation Helpers ────────────────────────────────────────

function sanitizeText(value: unknown, allowNewlines = false, maxLen = 2048): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const pattern = allowNewlines ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g;
  return value.replace(pattern, '').slice(0, maxLen).trim();
}

function sanitizeSecret(value: unknown, maxLen = MAX_FIELD_LEN): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u0000/g, '').slice(0, maxLen);
}

function sanitizeCategory(value: unknown): EntryCategory {
  if (typeof value === 'string' && ALLOWED_CATEGORIES.has(value as EntryCategory)) {
    return value as EntryCategory;
  }
  return 'login';
}

function sanitizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags: string[] = [];
  for (const item of value.slice(0, 50)) {
    const clean = sanitizeText(item, false, 64);
    if (clean) tags.push(clean);
  }
  return tags;
}

function sanitizeCustomFields(value: unknown): CustomField[] {
  if (!Array.isArray(value)) return [];
  const fields: CustomField[] = [];
  for (const raw of value.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const type = typeof obj.type === 'string' && ALLOWED_CUSTOM_FIELD_TYPES.has(obj.type as CustomField['type'])
      ? (obj.type as CustomField['type'])
      : 'text';
    const label = sanitizeText(obj.label, false, 128);
    const val = type === 'password'
      ? sanitizeSecret(obj.value, MAX_FIELD_LEN)
      : type === 'url'
        ? (sanitizeSafeUrl(String(obj.value ?? '')) ?? '')
        : sanitizeText(obj.value, false, 2048);
    if (label || val) {
      fields.push({ id: crypto.randomUUID(), label, value: val, type });
    }
  }
  return fields;
}

function sanitizeSettings(raw: unknown, fallback: UserSettings): UserSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fallback;
  }
  const s = raw as Record<string, unknown>;
  const theme = s.theme === 'dark' || s.theme === 'light' || s.theme === 'system' ? s.theme : fallback.theme;
  const themeColor = typeof s.themeColor === 'string'
    ? getColorThemeById(s.themeColor).id
    : (fallback.themeColor || 'sunset_coral');
  const viewMode = s.viewMode === 'list' || s.viewMode === 'grid'
    ? s.viewMode
    : (fallback.viewMode || 'list');
  const autoLockTimeout = typeof s.autoLockTimeout === 'number' && Number.isFinite(s.autoLockTimeout) && s.autoLockTimeout >= 0 && s.autoLockTimeout <= 1440
    ? Math.floor(s.autoLockTimeout)
    : fallback.autoLockTimeout;
  const clipboardClearTimeout = typeof s.clipboardClearTimeout === 'number' && Number.isFinite(s.clipboardClearTimeout) && s.clipboardClearTimeout >= 0 && s.clipboardClearTimeout <= 600
    ? Math.floor(s.clipboardClearTimeout)
    : fallback.clipboardClearTimeout;
  const defaultGeneratorLength = typeof s.defaultGeneratorLength === 'number' && Number.isFinite(s.defaultGeneratorLength) && s.defaultGeneratorLength >= 4 && s.defaultGeneratorLength <= 256
    ? Math.floor(s.defaultGeneratorLength)
    : fallback.defaultGeneratorLength;

  const genRaw = (s.defaultGeneratorOptions && typeof s.defaultGeneratorOptions === 'object')
    ? (s.defaultGeneratorOptions as Record<string, unknown>)
    : {};

  return {
    theme,
    themeColor,
    viewMode,
    autoLockTimeout,
    clipboardClearTimeout,
    defaultGeneratorLength,
    defaultGeneratorOptions: {
      ...DEFAULT_GENERATOR_OPTIONS,
      length: typeof genRaw.length === 'number' ? Math.max(4, Math.min(256, Math.floor(genRaw.length))) : DEFAULT_GENERATOR_OPTIONS.length,
      uppercase: typeof genRaw.uppercase === 'boolean' ? genRaw.uppercase : DEFAULT_GENERATOR_OPTIONS.uppercase,
      lowercase: typeof genRaw.lowercase === 'boolean' ? genRaw.lowercase : DEFAULT_GENERATOR_OPTIONS.lowercase,
      numbers: typeof genRaw.numbers === 'boolean' ? genRaw.numbers : DEFAULT_GENERATOR_OPTIONS.numbers,
      symbols: typeof genRaw.symbols === 'boolean' ? genRaw.symbols : DEFAULT_GENERATOR_OPTIONS.symbols,
      excludeAmbiguous: typeof genRaw.excludeAmbiguous === 'boolean' ? genRaw.excludeAmbiguous : DEFAULT_GENERATOR_OPTIONS.excludeAmbiguous,
      customSymbols: typeof genRaw.customSymbols === 'string' ? sanitizeText(genRaw.customSymbols, false, 64) : DEFAULT_GENERATOR_OPTIONS.customSymbols,
      mode: genRaw.mode === 'password' || genRaw.mode === 'passphrase' || genRaw.mode === 'pin' ? genRaw.mode : DEFAULT_GENERATOR_OPTIONS.mode,
      passphraseWords: typeof genRaw.passphraseWords === 'number' ? Math.max(3, Math.min(20, Math.floor(genRaw.passphraseWords))) : DEFAULT_GENERATOR_OPTIONS.passphraseWords,
      passphraseSeparator: typeof genRaw.passphraseSeparator === 'string' ? sanitizeText(genRaw.passphraseSeparator, false, 3) || '-' : DEFAULT_GENERATOR_OPTIONS.passphraseSeparator,
      passphraseCapitalize: typeof genRaw.passphraseCapitalize === 'boolean' ? genRaw.passphraseCapitalize : DEFAULT_GENERATOR_OPTIONS.passphraseCapitalize,
    },
    requireReauthForReveal: typeof s.requireReauthForReveal === 'boolean' ? s.requireReauthForReveal : fallback.requireReauthForReveal,
    requireReauthForCopy: typeof s.requireReauthForCopy === 'boolean' ? s.requireReauthForCopy : fallback.requireReauthForCopy,
    requireReauthForExport: typeof s.requireReauthForExport === 'boolean' ? s.requireReauthForExport : fallback.requireReauthForExport,
    language: typeof s.language === 'string' ? sanitizeText(s.language, false, 16) || 'en' : fallback.language,
    twoFactorEnabled: typeof s.twoFactorEnabled === 'boolean' ? s.twoFactorEnabled : fallback.twoFactorEnabled,
  };
}

// ─── Export ───────────────────────────────────────────────────────────────────

export async function exportVaultEncrypted(
  entries: VaultEntry[],
  masterPassword: string,
  account?: AuthAccount | null
): Promise<string> {
  if (!masterPassword) {
    throw new Error('Master password is required to encrypt backup');
  }
  const payload: FortressBackupPayload = {
    version: 2,
    exported_at: new Date().toISOString(),
    app: 'Fortress Password Manager',
    profile: account ? {
      displayName: account.displayName,
      email: account.email,
      avatarColor: account.avatarColor,
      createdAt: account.createdAt,
    } : undefined,
    settings: account?.settings,
    entries: entries.map(e => ({ ...e })),
  };
  const envelope = await encryptExportPayload(payload, masterPassword);
  payload.entries.length = 0;
  return JSON.stringify(envelope, null, 2);
}

export function exportVault(entries: VaultEntry[], format: Exclude<ExportFormat, 'fortress-encrypted'>): string {
  switch (format) {
    case 'fortress-json':
      return exportFortressJson(entries);
    case 'csv':
      return exportCSV(entries);
    case 'bitwarden-json':
      return exportBitwardenJson(entries);
    default:
      throw new Error(`Unknown export format: ${format}`);
  }
}

function exportFortressJson(entries: VaultEntry[]): string {
  return JSON.stringify(
    {
      version: 2,
      exported_at: new Date().toISOString(),
      app: 'Fortress Password Manager',
      entries: entries.map(e => ({ ...e })),
    },
    null,
    2
  );
}

function exportCSV(entries: VaultEntry[]): string {
  const headers = ['name', 'username', 'email', 'password', 'url', 'notes', 'category', 'tags', 'favorite'];
  const rows = entries.map(e => [
    csvEscape(e.name),
    csvEscape(e.username),
    csvEscape(e.email),
    csvEscape(e.password),
    csvEscape(e.url),
    csvEscape(e.notes),
    csvEscape(e.category),
    csvEscape(e.tags.join(';')),
    e.isFavorite ? 'true' : 'false',
  ]);
  return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}

function csvEscape(value: string): string {
  if (!value) return '""';
  let safe = value;
  if (/^[=+\-@\t\r]/.test(safe)) {
    safe = `'${safe}`;
  }
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

function exportBitwardenJson(entries: VaultEntry[]): string {
  const items = entries.map(e => ({
    id: e.id,
    organizationId: null,
    folderId: null,
    type: 1,
    reprompt: 0,
    name: e.name,
    notes: e.notes,
    favorite: e.isFavorite,
    login: {
      uris: e.url ? [{ match: null, uri: e.url }] : [],
      username: e.username || e.email,
      password: e.password,
      totp: e.twoFactorSecret || null,
    },
  }));

  return JSON.stringify({ encrypted: false, items }, null, 2);
}

// ─── Full Vault Backup Restore (for Existing Vault Login) ─────────────────────

export type BackupKind = 'fortress-encrypted-v2' | 'fortress-json' | 'bitwarden-json';

export interface InspectedBackupInfo {
  kind: BackupKind;
  exportedAt: string;
  algorithm: string;
  kdf: string;
  kdfIterations: number;
  entryCount?: number;
  ownerName?: string;
}

export function inspectEncryptedBackupFile(rawBytes: Uint8Array): InspectedBackupInfo {
  if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_IMPORT_BYTES) {
    throw new Error('Backup file is empty or exceeds 10 MB limit.');
  }
  const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid backup file. Root must be a JSON object.');
  }

  // 1. Fortress v2 Encrypted Backup
  if (
    parsed.format === 'fortress-encrypted-v2' &&
    parsed.version === 2 &&
    parsed.algorithm === 'AES-GCM-256' &&
    parsed.kdf === 'pbkdf2-sha512' &&
    typeof parsed.salt === 'string' &&
    typeof parsed.iv === 'string' &&
    typeof parsed.blob === 'string'
  ) {
    return {
      kind: 'fortress-encrypted-v2',
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '',
      algorithm: parsed.algorithm,
      kdf: parsed.kdf,
      kdfIterations: typeof parsed.kdfIterations === 'number' ? parsed.kdfIterations : 600_000,
    };
  }

  // 2. Older Fortress JSON Backup (v1 or v2 plaintext JSON)
  if (Array.isArray(parsed.entries)) {
    const profileObj = parsed.profile && typeof parsed.profile === 'object'
      ? (parsed.profile as Record<string, unknown>)
      : undefined;
    return {
      kind: 'fortress-json',
      exportedAt: typeof parsed.exported_at === 'string' ? parsed.exported_at : '',
      algorithm: 'Legacy JSON (v1)',
      kdf: 'Will upgrade to PBKDF2-SHA512',
      kdfIterations: 600_000,
      entryCount: parsed.entries.length,
      ownerName: profileObj && typeof profileObj.displayName === 'string' ? profileObj.displayName : undefined,
    };
  }

  // 3. Bitwarden JSON Backup
  if (Array.isArray(parsed.items)) {
    if (parsed.encrypted === true) {
      throw new Error('Encrypted Bitwarden JSON is not supported directly. Export unencrypted JSON or Fortress backup.');
    }
    return {
      kind: 'bitwarden-json',
      exportedAt: '',
      algorithm: 'Bitwarden JSON',
      kdf: 'Will encrypt with PBKDF2-SHA512',
      kdfIterations: 600_000,
      entryCount: parsed.items.length,
    };
  }

  throw new Error('Unrecognized backup format. Please select a valid Fortress (.json) or Bitwarden (.json) backup.');
}

function sanitizeRestoredEntries(rawList: unknown[]): VaultEntry[] {
  if (rawList.length > MAX_IMPORT_ENTRIES) {
    throw new Error(`Backup exceeds maximum of ${MAX_IMPORT_ENTRIES} entries.`);
  }

  const sanitizedEntries: VaultEntry[] = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const obj = raw as Record<string, unknown>;
    const name = sanitizeText(obj.name, false, 256);
    if (!name) continue;
    const pwd = sanitizeSecret(obj.password, MAX_FIELD_LEN);
    const safeUrl = typeof obj.url === 'string' && obj.url.trim()
      ? (sanitizeSafeUrl(obj.url) ?? '')
      : '';

    sanitizedEntries.push({
      id: typeof obj.id === 'string' && obj.id ? sanitizeText(obj.id, false, 128) : crypto.randomUUID(),
      name,
      username: sanitizeText(obj.username, false, 512),
      email: sanitizeText(obj.email, false, 512),
      password: pwd,
      url: safeUrl,
      notes: sanitizeText(obj.notes, true, MAX_FIELD_LEN),
      category: sanitizeCategory(obj.category),
      tags: sanitizeTags(obj.tags),
      isFavorite: Boolean(obj.isFavorite),
      customFields: sanitizeCustomFields(obj.customFields),
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
      updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
      lastAccessedAt: typeof obj.lastAccessedAt === 'number' ? obj.lastAccessedAt : Date.now(),
      passwordChangedAt: typeof obj.passwordChangedAt === 'number' ? obj.passwordChangedAt : Date.now(),
      strength: scorePassword(pwd),
      twoFactorSecret: typeof obj.twoFactorSecret === 'string'
        ? sanitizeText(obj.twoFactorSecret, false, 512) || undefined
        : undefined,
    });
  }
  return sanitizedEntries;
}

export async function decryptAndValidateBackup(
  rawBytes: Uint8Array,
  password: string,
  defaultSettings: UserSettings
): Promise<{
  kind: BackupKind;
  entries: VaultEntry[];
  profile: { displayName: string; email: string; avatarColor?: string; createdAt?: number };
  settings: UserSettings;
}> {
  if (!password) {
    throw new Error('Master password is required to unlock this backup.');
  }
  if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_IMPORT_BYTES) {
    throw new Error('Backup file is empty or exceeds 10 MB limit.');
  }

  let content = new TextDecoder().decode(rawBytes);
  try {
    const info = inspectEncryptedBackupFile(rawBytes);

    if (info.kind === 'fortress-encrypted-v2') {
      const envelope = JSON.parse(content) as EncryptedExportEnvelope;
      const decrypted = await decryptExportPayload<FortressBackupPayload>(envelope, password);
      if (!decrypted || typeof decrypted !== 'object' || !Array.isArray(decrypted.entries)) {
        throw new Error('Corrupted backup payload.');
      }

      const sanitizedEntries = sanitizeRestoredEntries(decrypted.entries);
      const profRaw = decrypted.profile && typeof decrypted.profile === 'object'
        ? decrypted.profile
        : undefined;

      const profile = {
        displayName: sanitizeText(profRaw?.displayName, false, 128) || 'Fortress User',
        email: sanitizeText(profRaw?.email, false, 256),
        avatarColor: typeof profRaw?.avatarColor === 'string' ? sanitizeText(profRaw.avatarColor, false, 64) : undefined,
        createdAt: typeof profRaw?.createdAt === 'number' ? profRaw.createdAt : undefined,
      };

      const settings = sanitizeSettings(decrypted.settings, defaultSettings);
      decrypted.entries.length = 0;
      return { kind: info.kind, entries: sanitizedEntries, profile, settings };
    }

    if (info.kind === 'fortress-json') {
      const parsed = JSON.parse(content) as FortressBackupPayload;
      const sanitizedEntries = sanitizeRestoredEntries(parsed.entries);
      const profRaw = parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : undefined;
      const profile = {
        displayName: sanitizeText(profRaw?.displayName, false, 128) || 'Fortress User',
        email: sanitizeText(profRaw?.email, false, 256),
        avatarColor: typeof profRaw?.avatarColor === 'string' ? sanitizeText(profRaw.avatarColor, false, 64) : undefined,
        createdAt: typeof profRaw?.createdAt === 'number' ? profRaw.createdAt : undefined,
      };
      const settings = sanitizeSettings(parsed.settings, defaultSettings);
      return { kind: info.kind, entries: sanitizedEntries, profile, settings };
    }

    // bitwarden-json
    const bw = importBitwardenJson(content, []);
    return {
      kind: info.kind,
      entries: bw.entries,
      profile: { displayName: 'Fortress User', email: '' },
      settings: defaultSettings,
    };
  } finally {
    content = '';
    wipeBuffer(rawBytes);
  }
}

// ─── Import (Merging entries into active vault) ───────────────────────────────

export async function importVault(
  rawBytes: Uint8Array,
  format: ImportFormat,
  existingEntries: VaultEntry[],
  passphrase?: string
): Promise<ImportResult> {
  if (rawBytes.byteLength === 0) {
    return { imported: 0, skipped: 0, errors: ['Import file is empty'], entries: [] };
  }
  if (rawBytes.byteLength > MAX_IMPORT_BYTES) {
    return { imported: 0, skipped: 0, errors: ['Import file exceeds 10 MB safety limit'], entries: [] };
  }

  let content = new TextDecoder().decode(rawBytes);
  try {
    switch (format) {
      case 'fortress-encrypted': {
        if (!passphrase) {
          throw new Error('Password is required to decrypt Fortress encrypted backup');
        }
        const parsedEnvelope = JSON.parse(content) as EncryptedExportEnvelope;
        const decrypted = await decryptExportPayload<{ entries?: unknown[] }>(parsedEnvelope, passphrase);
        return validateAndMapFortressEntries(decrypted.entries, existingEntries);
      }
      case 'fortress-json':
        return importFortressJson(content, existingEntries);
      case 'bitwarden-json':
        return importBitwardenJson(content, existingEntries);
      case 'csv':
      case 'chrome-csv':
      case 'lastpass-csv':
      case '1password-csv':
        return importCSV(content, existingEntries);
      default:
        throw new Error(`Unsupported import format: ${format}`);
    }
  } catch (err) {
    return { imported: 0, skipped: 0, errors: [(err as Error).message], entries: [] };
  } finally {
    content = '';
    wipeBuffer(rawBytes);
  }
}

function validateAndMapFortressEntries(rawEntries: unknown, existing: VaultEntry[]): ImportResult {
  if (!Array.isArray(rawEntries)) {
    throw new Error('Invalid Fortress JSON format: missing entries array');
  }
  if (rawEntries.length > MAX_IMPORT_ENTRIES) {
    throw new Error(`Import exceeds maximum of ${MAX_IMPORT_ENTRIES} entries`);
  }

  const importedEntries: VaultEntry[] = [];
  const errors: string[] = [];
  let skipped = 0;
  const existingIds = new Set(existing.map(e => e.id));

  for (let i = 0; i < rawEntries.length; i++) {
    const raw = rawEntries[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`Entry ${i + 1}: invalid record structure`);
      continue;
    }
    const obj = raw as Record<string, unknown>;
    if (typeof obj.id === 'string' && existingIds.has(obj.id)) {
      skipped++;
      continue;
    }

    const name = sanitizeText(obj.name, false, 256);
    if (!name) {
      errors.push(`Entry ${i + 1}: missing entry name`);
      continue;
    }

    const safeUrl = typeof obj.url === 'string' && obj.url.trim()
      ? (sanitizeSafeUrl(obj.url) ?? '')
      : '';

    const entry = createEntry({
      name,
      username: sanitizeText(obj.username, false, 512),
      email: sanitizeText(obj.email, false, 512),
      password: sanitizeSecret(obj.password, MAX_FIELD_LEN),
      url: safeUrl,
      notes: sanitizeText(obj.notes, true, MAX_FIELD_LEN),
      category: sanitizeCategory(obj.category),
      tags: sanitizeTags(obj.tags),
      isFavorite: Boolean(obj.isFavorite),
      customFields: sanitizeCustomFields(obj.customFields),
      twoFactorSecret: typeof obj.twoFactorSecret === 'string'
        ? sanitizeText(obj.twoFactorSecret, false, 512) || undefined
        : undefined,
    });
    importedEntries.push(entry);
  }

  return { imported: importedEntries.length, skipped, errors, entries: importedEntries };
}

function importFortressJson(content: string, existing: VaultEntry[]): ImportResult {
  const data = JSON.parse(content) as Record<string, unknown>;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid Fortress JSON format');
  }
  return validateAndMapFortressEntries(data.entries, existing);
}

function importBitwardenJson(content: string, existing: VaultEntry[]): ImportResult {
  const data = JSON.parse(content) as Record<string, unknown>;
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) {
    throw new Error('Invalid Bitwarden JSON format');
  }
  if (data.encrypted === true) {
    throw new Error('Encrypted Bitwarden JSON is not supported directly; export unencrypted JSON or Fortress Encrypted JSON');
  }
  if (data.items.length > MAX_IMPORT_ENTRIES) {
    throw new Error(`Import exceeds maximum of ${MAX_IMPORT_ENTRIES} entries`);
  }

  const importedEntries: VaultEntry[] = [];
  const errors: string[] = [];
  const existingKeys = new Set(existing.map(e => `${e.name}|${e.username}|${e.url}`));
  let skipped = 0;

  for (let i = 0; i < data.items.length; i++) {
    const item = data.items[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Item ${i + 1}: invalid record`);
      continue;
    }
    const obj = item as Record<string, unknown>;
    const login = (obj.login && typeof obj.login === 'object' && !Array.isArray(obj.login)) ? (obj.login as Record<string, unknown>) : {};
    const uris = Array.isArray(login.uris) ? login.uris : [];
    const firstUri = uris[0] && typeof uris[0] === 'object' && !Array.isArray(uris[0]) ? (uris[0] as Record<string, unknown>).uri : '';

    const name = sanitizeText(obj.name, false, 256) || `Imported Entry ${i + 1}`;
    const username = sanitizeText(login.username, false, 512);
    const url = typeof firstUri === 'string' ? (sanitizeSafeUrl(firstUri) ?? '') : '';

    if (existingKeys.has(`${name}|${username}|${url}`)) {
      skipped++;
      continue;
    }

    const entry = createEntry({
      name,
      username,
      email: '',
      password: sanitizeSecret(login.password, MAX_FIELD_LEN),
      url,
      notes: sanitizeText(obj.notes, true, MAX_FIELD_LEN),
      category: 'login',
      isFavorite: Boolean(obj.favorite),
      twoFactorSecret: typeof login.totp === 'string'
        ? sanitizeText(login.totp, false, 512) || undefined
        : undefined,
    });
    importedEntries.push(entry);
  }

  return { imported: importedEntries.length, skipped, errors, entries: importedEntries };
}

function parseCSVRecords(content: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && content[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some(cell => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some(cell => cell.trim() !== '')) {
      records.push(row);
    }
  }

  return records;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function importCSV(content: string, existing: VaultEntry[]): ImportResult {
  const records = parseCSVRecords(content);
  if (records.length < 2) {
    throw new Error('CSV file is empty or has only headers');
  }
  if (records.length - 1 > MAX_IMPORT_ENTRIES) {
    throw new Error(`CSV exceeds maximum of ${MAX_IMPORT_ENTRIES} entries`);
  }

  const headers = records[0].map(h => sanitizeText(h, false, 64).toLowerCase());
  const importedEntries: VaultEntry[] = [];
  const errors: string[] = [];
  const existingKeys = new Set(existing.map(e => `${e.name}|${e.username}|${e.url}`));
  let skipped = 0;

  for (let i = 1; i < records.length; i++) {
    try {
      const values = records[i];
      const row: Record<string, string> = Object.create(null) as Record<string, string>;
      headers.forEach((h, idx) => {
        if (!h || FORBIDDEN_KEYS.has(h)) return;
        row[h] = values[idx] ?? '';
      });

      const name = sanitizeText(row.name || row.title || row.site, false, 256) || `Import ${i}`;
      const username = sanitizeText(row.username || row.user || row.login, false, 512);
      const email = sanitizeText(row.email, false, 512);
      const rawUrl = row.url || row.website || row.site_url || '';
      const url = rawUrl ? (sanitizeSafeUrl(rawUrl) ?? '') : '';

      if (existingKeys.has(`${name}|${username}|${url}`)) {
        skipped++;
        continue;
      }

      const entry = createEntry({
        name,
        username,
        email,
        password: sanitizeSecret(row.password || row.pass, MAX_FIELD_LEN),
        url,
        notes: sanitizeText(row.notes || row.note || row.extra || row.comment, true, MAX_FIELD_LEN),
        category: sanitizeCategory(row.category),
        tags: row.tags ? row.tags.split(';').map(t => sanitizeText(t, false, 64)).filter(Boolean) : [],
        isFavorite: row.favorite === 'true' || row.fav === '1',
      });
      importedEntries.push(entry);
    } catch (e) {
      errors.push(`Row ${i + 1}: ${(e as Error).message}`);
    }
  }

  return { imported: importedEntries.length, skipped, errors, entries: importedEntries };
}

export function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
