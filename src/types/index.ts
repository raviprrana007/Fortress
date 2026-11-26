// Core vault entry type
export interface VaultEntry {
  id: string;
  name: string;
  username: string;
  email: string;
  password: string;
  url: string;
  notes: string;
  category: EntryCategory;
  tags: string[];
  isFavorite: boolean;
  customFields: CustomField[];
  createdAt: number;
  updatedAt: number;
  lastAccessedAt: number;
  passwordChangedAt: number;
  strength: PasswordStrength;
  twoFactorSecret?: string;
  // In-memory metadata flags when sensitive fields are sealed for lazy decryption
  hasPassword?: boolean;
  hasNotes?: boolean;
  hasTwoFactor?: boolean;
  passwordReuseToken?: string;
}

export type EntryCategory =
  | 'login'
  | 'card'
  | 'identity'
  | 'note'
  | 'ssh-key'
  | 'api-key'
  | 'bank'
  | 'crypto'
  | 'other';

export interface CustomField {
  id: string;
  label: string;
  value: string;
  type: 'text' | 'password' | 'url' | 'email' | 'phone';
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  entropy: number;
  crackTime: string;
  suggestions: string[];
}

// Encrypted vault blob stored in IndexedDB (zero plaintext metadata)
export interface EncryptedVault {
  id: string; // always 'primary'
  blob: string; // base64(ciphertext)
  iv: string; // base64(12-byte GCM IV)
  salt: string; // base64(32-byte KDF salt)
  wrapIv: string; // base64(12-byte GCM IV for DEK wrapping)
  wrappedDek: string; // base64(KEK-wrapped 256-bit DEK)
  macWrapIv: string; // base64(12-byte GCM IV for MAC key wrapping)
  wrappedMacKey: string; // base64(KEK-wrapped 256-bit HMAC-SHA256 key)
  integrityHmac: string; // base64(HMAC-SHA256 over canonical header + iv + ciphertext)
  algorithm: 'AES-GCM-256';
  kdf: 'pbkdf2-sha512';
  kdfIterations: number;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface AuthVerifier {
  hash: string;
  salt: string;
  iterations: number;
  kdf: 'pbkdf2-sha512';
}

// Auth types
export interface AuthAccount {
  id: string;
  email: string;
  displayName: string;
  avatarColor: string;
  createdAt: number;
  hasWebAuthn: boolean;
  webAuthnCredentialId?: string;
  webAuthnPrfSalt?: string;
  webAuthnWrapIv?: string;
  webAuthnWrappedDek?: string;
  webAuthnMacWrapIv?: string;
  webAuthnWrappedMacKey?: string;
  authVerifier?: AuthVerifier;
  failedAttempts: number;
  lockedUntil?: number;
  settings: UserSettings;
}

export interface UserSettings {
  theme: 'dark' | 'light' | 'system';
  themeColor?: string;
  viewMode?: 'list' | 'grid';
  autoLockTimeout: number; // minutes, 0 = never
  clipboardClearTimeout: number; // seconds
  defaultGeneratorLength: number;
  defaultGeneratorOptions: GeneratorOptions;
  requireReauthForReveal: boolean;
  requireReauthForCopy: boolean;
  requireReauthForExport: boolean;
  language: string;
  twoFactorEnabled: boolean;
}

export interface GeneratorOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
  customSymbols: string;
  mode: 'password' | 'passphrase' | 'pin';
  passphraseWords: number;
  passphraseSeparator: string;
  passphraseCapitalize: boolean;
}

// Activity log (decrypted in memory)
export interface ActivityLog {
  id: string;
  action: ActivityAction;
  entryId?: string;
  entryName?: string;
  timestamp: number;
  metadata?: Record<string, string>;
}

// Encrypted activity log stored in IndexedDB
export interface EncryptedActivityLog {
  id: string;
  iv: string;
  blob: string;
  order: number;
  version: number;
}

export type ActivityAction =
  | 'vault_unlocked'
  | 'vault_locked'
  | 'entry_created'
  | 'entry_updated'
  | 'entry_deleted'
  | 'entry_viewed'
  | 'password_copied'
  | 'password_revealed'
  | 'password_generated'
  | 'vault_exported'
  | 'vault_imported'
  | 'settings_changed'
  | 'master_password_changed'
  | 'biometric_enrolled'
  | 'biometric_authenticated';

// Security analysis
export interface SecurityReport {
  score: number; // 0-100
  weakPasswords: VaultEntry[];
  reusedPasswords: ReusedPassword[];
  oldPasswords: VaultEntry[];
  compromisedPasswords: string[]; // entry IDs
  totalEntries: number;
  strongCount: number;
  fairCount: number;
  weakCount: number;
  veryWeakCount: number;
  lastAnalyzedAt: number;
}

export interface ReusedPassword {
  password: string;
  entries: VaultEntry[];
}

// Import/Export
export type ExportFormat = 'fortress-encrypted' | 'fortress-json' | 'csv' | 'bitwarden-json';
export type ImportFormat = 'fortress-encrypted' | 'fortress-json' | 'csv' | 'bitwarden-json' | 'lastpass-csv' | '1password-csv' | 'chrome-csv';

export interface ImportResult {
  imported: number;
  skipped: number;
  errors: string[];
  entries: VaultEntry[];
}

// UI types
export type ModalType =
  | 'add-entry'
  | 'edit-entry'
  | 'delete-entry'
  | 'delete-account'
  | 'view-entry'
  | 'generator'
  | 'import'
  | 'export'
  | 'settings'
  | 'reauth'
  | 'change-master-password'
  | 'bulk-delete'
  | 'onboarding';

export interface ModalState {
  type: ModalType;
  props?: Record<string, unknown>;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  description?: string;
  duration?: number;
}

export type SortField = 'name' | 'updatedAt' | 'createdAt' | 'strength' | 'lastAccessedAt';
export type SortDirection = 'asc' | 'desc';

export interface VaultFilter {
  search: string;
  category: EntryCategory | 'all';
  tag: string | null;
  showFavoritesOnly: boolean;
  sortField: SortField;
  sortDirection: SortDirection;
}
