/**
 * Auth Service — manages account creation, restoration from backup,
 * authentication, session handling, and brute-force protection.
 * All password verifiers use PBKDF2-SHA512 (600,000 iterations) stored in IndexedDB.
 */

import { deriveAuthVerifier, verifyAuthVerifier, generateSecureToken } from '@/crypto/vault';
import { secureChoice, DEFAULT_GENERATOR_OPTIONS } from '@/crypto/generator';
import { accountRepository, vaultRepository, activityLogRepository, purgeAllDatabaseData } from '@/db/repository';
import type { AuthAccount, UserSettings } from '@/types';

const SESSION_KEY = 'fortress_session';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_BASE_MS = 30_000;

export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'dark',
  themeColor: 'sunset_coral',
  viewMode: 'list',
  autoLockTimeout: 15,
  clipboardClearTimeout: 30,
  defaultGeneratorLength: 20,
  defaultGeneratorOptions: DEFAULT_GENERATOR_OPTIONS,
  requireReauthForReveal: true,
  requireReauthForCopy: false,
  requireReauthForExport: true,
  language: 'en',
  twoFactorEnabled: false,
};

const AVATAR_COLORS = [
  'hsl(220, 75%, 52%)', 'hsl(270, 75%, 52%)', 'hsl(340, 75%, 52%)',
  'hsl(10, 75%, 52%)', 'hsl(160, 75%, 42%)', 'hsl(195, 75%, 42%)',
];

// ─── Account Management ───────────────────────────────────────────────────────

export async function createAccount(
  displayName: string,
  masterPassword: string,
  email = '',
  replaceExisting = false
): Promise<AuthAccount> {
  const existing = await accountRepository.exists();
  if (existing) {
    if (!replaceExisting) {
      throw new Error('A vault already exists on this device. Unlock it or confirm replacement.');
    }
    await accountRepository.delete();
    await vaultRepository.delete();
    await activityLogRepository.clear();
  }

  const authVerifier = await deriveAuthVerifier(masterPassword);

  const account: AuthAccount = {
    id: crypto.randomUUID(),
    email: email.trim(),
    displayName: displayName.trim(),
    avatarColor: secureChoice(AVATAR_COLORS),
    createdAt: Date.now(),
    hasWebAuthn: false,
    authVerifier,
    failedAttempts: 0,
    settings: DEFAULT_SETTINGS,
  };

  await accountRepository.save(account);
  return account;
}

export async function restoreAccountFromBackup(
  profile: { displayName: string; email: string; avatarColor?: string; createdAt?: number },
  settings: UserSettings,
  masterPassword: string
): Promise<AuthAccount> {
  await accountRepository.delete();
  await vaultRepository.delete();
  await activityLogRepository.clear();

  const authVerifier = await deriveAuthVerifier(masterPassword);

  const account: AuthAccount = {
    id: crypto.randomUUID(),
    email: profile.email || '',
    displayName: profile.displayName || 'Fortress User',
    avatarColor: profile.avatarColor || secureChoice(AVATAR_COLORS),
    createdAt: profile.createdAt || Date.now(),
    hasWebAuthn: false,
    authVerifier,
    failedAttempts: 0,
    settings: { ...DEFAULT_SETTINGS, ...settings },
  };

  await accountRepository.save(account);
  return account;
}

export async function getAccount(): Promise<AuthAccount | null> {
  return (await accountRepository.get()) ?? null;
}

export async function updateAccount(updates: Partial<AuthAccount>): Promise<AuthAccount> {
  const account = await accountRepository.get();
  if (!account) throw new Error('No account found');
  const updated = { ...account, ...updates };
  await accountRepository.save(updated);
  return updated;
}

// ─── Brute-force Protection ───────────────────────────────────────────────────

export async function recordFailedAttempt(): Promise<{ attemptsLeft: number; lockedUntil?: number }> {
  const account = await accountRepository.get();
  if (!account) return { attemptsLeft: MAX_FAILED_ATTEMPTS };

  const attempts = account.failedAttempts + 1;
  let lockedUntil: number | undefined;

  if (attempts >= MAX_FAILED_ATTEMPTS) {
    const lockoutMs = LOCKOUT_BASE_MS * Math.pow(2, attempts - MAX_FAILED_ATTEMPTS);
    lockedUntil = Date.now() + Math.min(lockoutMs, 3_600_000);
  }

  await accountRepository.save({ ...account, failedAttempts: attempts, lockedUntil });
  return { attemptsLeft: Math.max(0, MAX_FAILED_ATTEMPTS - attempts), lockedUntil };
}

export async function clearFailedAttempts(): Promise<void> {
  const account = await accountRepository.get();
  if (!account) return;
  await accountRepository.save({ ...account, failedAttempts: 0, lockedUntil: undefined });
}

export async function isAccountLocked(): Promise<boolean> {
  const account = await accountRepository.get();
  if (!account?.lockedUntil) return false;
  if (Date.now() > account.lockedUntil) {
    await accountRepository.save({ ...account, lockedUntil: undefined, failedAttempts: 0 });
    return false;
  }
  return true;
}

// ─── Session Management ───────────────────────────────────────────────────────

export function createSession(): string {
  const token = generateSecureToken();
  sessionStorage.setItem(SESSION_KEY, token);
  return token;
}

export function getSession(): string | null {
  return sessionStorage.getItem(SESSION_KEY);
}

export function destroySession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

export function hasActiveSession(): boolean {
  return !!getSession();
}

// ─── Password Verification Wrapper ───────────────────────────────────────────

export async function verifyAccountPassword(password: string): Promise<boolean> {
  const account = await accountRepository.get();
  if (!account?.authVerifier) return false;
  return verifyAuthVerifier(password, account.authVerifier);
}

export async function deleteAccountAndAllData(): Promise<void> {
  await purgeAllDatabaseData();
  // Remove any Fortress browser storage keys
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key && key.startsWith('fortress')) {
      localStorage.removeItem(key);
    }
  }
  for (let i = sessionStorage.length - 1; i >= 0; i--) {
    const key = sessionStorage.key(i);
    if (key && key.startsWith('fortress')) {
      sessionStorage.removeItem(key);
    }
  }
}
