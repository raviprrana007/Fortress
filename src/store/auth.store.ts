/**
 * Auth Store — manages authentication state, session, backup restoration, and account.
 * Zero sensitive data or auth hashes persisted in localStorage.
 */

import { create } from 'zustand';
import type { AuthAccount } from '@/types';
import {
  DEFAULT_SETTINGS,
  createAccount as createAccountService,
  restoreAccountFromBackup,
  getAccount,
  updateAccount,
  createSession,
  destroySession,
  isAccountLocked,
  recordFailedAttempt,
  clearFailedAttempts,
  verifyAccountPassword,
  deleteAccountAndAllData,
} from '@/services/auth.service';
import {
  initializeVaultWithEntries,
  unlockVault,
  unlockVaultWithWebAuthn,
  lockVaultSession,
  rotateMasterPasswordKeys,
} from '@/services/vault.service';
import { decryptAndValidateBackup, inspectEncryptedBackupFile } from '@/services/import-export.service';
import { deriveAuthVerifier, wrapKeysForWebAuthn } from '@/crypto/vault';
import { recordEncryptedActivity } from '@/crypto/session';
import { vaultRepository } from '@/db/repository';
import { clearClipboardIfOwned } from '@/utils';
import { useVaultStore } from './vault.store';
import { useUIStore } from './ui.store';

interface AuthState {
  account: AuthAccount | null;
  isAuthenticated: boolean;
  isLocked: boolean;
  isLoading: boolean;
  error: string | null;
}

interface AuthActions {
  signup: (displayName: string, masterPassword: string, replaceExisting?: boolean) => Promise<void>;
  login: (masterPassword: string) => Promise<void>;
  loginWithWebAuthn: (wrappingKey: CryptoKey) => Promise<void>;
  restoreFromBackup: (rawBytes: Uint8Array, masterPassword: string, displayNameOverride?: string) => Promise<void>;
  logout: () => void;
  lockVault: () => void;
  verifyReauth: (masterPassword: string) => Promise<boolean>;
  enrollWebAuthnWithPassword: (
    masterPassword: string,
    credentialId: string,
    prfSalt: string,
    wrappingKey: CryptoKey
  ) => Promise<void>;
  changeMasterPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  deleteAccount: (masterPassword: string) => Promise<void>;
  loadAccount: () => Promise<void>;
  updateAccount: (updates: Partial<AuthAccount>) => Promise<void>;
  clearError: () => void;
}

export const useAuthStore = create<AuthState & AuthActions>()((set, get) => ({
  account: null,
  isAuthenticated: false,
  isLocked: false,
  isLoading: false,
  error: null,

  signup: async (displayName, masterPassword, replaceExisting = false) => {
    set({ isLoading: true, error: null });
    try {
      const account = await createAccountService(displayName, masterPassword, '', replaceExisting);
      const sealedEntries = await initializeVaultWithEntries(masterPassword, []);
      useVaultStore.getState().loadEntries(sealedEntries);
      createSession();
      set({ account, isAuthenticated: true, isLocked: false, error: null });
      await recordEncryptedActivity('vault_unlocked');
    } catch (err) {
      set({ error: (err as Error).message });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  login: async (masterPassword) => {
    set({ isLoading: true, error: null });
    try {
      const locked = await isAccountLocked();
      if (locked) {
        const account = await getAccount();
        const lockedUntil = account?.lockedUntil;
        const waitMs = lockedUntil ? lockedUntil - Date.now() : 30000;
        const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
        throw new Error(`Account locked. Try again in ${waitSec} seconds.`);
      }

      const account = await getAccount();
      if (!account?.authVerifier) {
        throw new Error('No local vault found. Create a new vault or restore from a backup file.');
      }

      const valid = await verifyAccountPassword(masterPassword);
      if (!valid) {
        const { attemptsLeft } = await recordFailedAttempt();
        throw new Error(
          attemptsLeft > 0
            ? `Incorrect password. ${attemptsLeft} attempts remaining.`
            : 'Account locked due to too many failed attempts.'
        );
      }

      await clearFailedAttempts();

      const sealedEntries = await unlockVault(masterPassword);
      useVaultStore.getState().loadEntries(sealedEntries);

      createSession();

      const freshAccount = await getAccount();
      if (freshAccount?.settings.theme) {
        useUIStore.getState().setTheme(freshAccount.settings.theme);
      }
      if (freshAccount?.settings.themeColor) {
        useUIStore.getState().setThemeColor(freshAccount.settings.themeColor);
      }
      if (freshAccount?.settings.viewMode) {
        useUIStore.getState().setViewMode(freshAccount.settings.viewMode);
      }
      set({ account: freshAccount, isAuthenticated: true, isLocked: false, error: null });

      await recordEncryptedActivity('vault_unlocked');
    } catch (err) {
      set({ error: (err as Error).message });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  loginWithWebAuthn: async (wrappingKey) => {
    set({ isLoading: true, error: null });
    try {
      const locked = await isAccountLocked();
      if (locked) {
        const account = await getAccount();
        const waitMs = account?.lockedUntil ? account.lockedUntil - Date.now() : 30000;
        throw new Error(`Account locked. Try again in ${Math.max(1, Math.ceil(waitMs / 1000))} seconds.`);
      }

      const account = await getAccount();
      if (!account) throw new Error('No account found.');

      const sealedEntries = await unlockVaultWithWebAuthn(wrappingKey, account);
      await clearFailedAttempts();
      useVaultStore.getState().loadEntries(sealedEntries);

      createSession();
      const freshAccount = await getAccount();
      if (freshAccount?.settings.theme) {
        useUIStore.getState().setTheme(freshAccount.settings.theme);
      }
      if (freshAccount?.settings.themeColor) {
        useUIStore.getState().setThemeColor(freshAccount.settings.themeColor);
      }
      if (freshAccount?.settings.viewMode) {
        useUIStore.getState().setViewMode(freshAccount.settings.viewMode);
      }
      set({ account: freshAccount, isAuthenticated: true, isLocked: false, error: null });

      await recordEncryptedActivity('biometric_authenticated');
    } catch (err) {
      await recordFailedAttempt();
      set({ error: (err as Error).message });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  restoreFromBackup: async (rawBytes, masterPassword, displayNameOverride) => {
    set({ isLoading: true, error: null });
    try {
      if (!masterPassword) {
        throw new Error('Master password is required to unlock this backup.');
      }

      const info = inspectEncryptedBackupFile(rawBytes);

      // If restoring an unencrypted legacy backup on a device that already has a vault,
      // verify the existing master password before permitting restoration.
      if (info.kind !== 'fortress-encrypted-v2') {
        const existingAccount = await getAccount();
        if (existingAccount?.authVerifier) {
          const locked = await isAccountLocked();
          if (locked) {
            const waitMs = existingAccount.lockedUntil ? existingAccount.lockedUntil - Date.now() : 30000;
            throw new Error(`Account locked. Try again in ${Math.max(1, Math.ceil(waitMs / 1000))} seconds.`);
          }
          const valid = await verifyAccountPassword(masterPassword);
          if (!valid) {
            const { attemptsLeft } = await recordFailedAttempt();
            throw new Error(
              attemptsLeft > 0
                ? `Incorrect master password. ${attemptsLeft} attempts remaining.`
                : 'Account locked due to too many failed attempts.'
            );
          }
          await clearFailedAttempts();
        } else if (masterPassword.length < 12) {
          throw new Error('Please set a Master Password of at least 12 characters to protect this restored vault.');
        }
      }

      // Decrypt & validate backup strictly BEFORE touching local storage or authentication state
      const backup = await decryptAndValidateBackup(rawBytes, masterPassword, DEFAULT_SETTINGS);

      if (displayNameOverride?.trim()) {
        backup.profile.displayName = displayNameOverride.trim();
      }

      const restoredAccount = await restoreAccountFromBackup(
        backup.profile,
        backup.settings,
        masterPassword
      );
      const sealedEntries = await initializeVaultWithEntries(masterPassword, backup.entries);
      backup.entries.length = 0;

      useVaultStore.getState().loadEntries(sealedEntries);
      useUIStore.getState().setTheme(restoredAccount.settings.theme);
      if (restoredAccount.settings.themeColor) {
        useUIStore.getState().setThemeColor(restoredAccount.settings.themeColor);
      }
      useUIStore.getState().setViewMode(restoredAccount.settings.viewMode || 'list');
      createSession();

      set({
        account: restoredAccount,
        isAuthenticated: true,
        isLocked: false,
        error: null,
      });

      await recordEncryptedActivity('vault_unlocked');
    } catch (err) {
      set({ error: (err as Error).message, isAuthenticated: false });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  verifyReauth: async (masterPassword) => {
    set({ isLoading: true });
    try {
      const locked = await isAccountLocked();
      if (locked) {
        const account = await getAccount();
        const waitMs = account?.lockedUntil ? account.lockedUntil - Date.now() : 30000;
        throw new Error(`Account locked. Try again in ${Math.max(1, Math.ceil(waitMs / 1000))} seconds.`);
      }

      const valid = await verifyAccountPassword(masterPassword);
      if (!valid) {
        const { attemptsLeft } = await recordFailedAttempt();
        if (attemptsLeft <= 0) {
          get().lockVault();
          throw new Error('Account locked due to too many failed attempts.');
        }
        return false;
      }

      await clearFailedAttempts();
      return true;
    } finally {
      set({ isLoading: false });
    }
  },

  enrollWebAuthnWithPassword: async (masterPassword, credentialId, prfSalt, wrappingKey) => {
    const valid = await get().verifyReauth(masterPassword);
    if (!valid) {
      throw new Error('Incorrect master password');
    }
    const vaultRecord = await vaultRepository.get();
    if (!vaultRecord) throw new Error('No vault found');

    const wrapped = await wrapKeysForWebAuthn(masterPassword, vaultRecord, wrappingKey);
    const updated = await updateAccount({
      hasWebAuthn: true,
      webAuthnCredentialId: credentialId,
      webAuthnPrfSalt: prfSalt,
      ...wrapped,
    });
    set({ account: updated });
    await recordEncryptedActivity('biometric_enrolled');
  },

  changeMasterPassword: async (currentPassword, newPassword) => {
    set({ isLoading: true, error: null });
    try {
      const valid = await get().verifyReauth(currentPassword);
      if (!valid) throw new Error('Current master password is incorrect');

      await rotateMasterPasswordKeys(currentPassword, newPassword);
      const newVerifier = await deriveAuthVerifier(newPassword);
      const updated = await updateAccount({
        authVerifier: newVerifier,
        hasWebAuthn: false,
        webAuthnCredentialId: undefined,
        webAuthnPrfSalt: undefined,
        webAuthnWrapIv: undefined,
        webAuthnWrappedDek: undefined,
        webAuthnMacWrapIv: undefined,
        webAuthnWrappedMacKey: undefined,
      });
      set({ account: updated });
      await recordEncryptedActivity('master_password_changed');
    } finally {
      set({ isLoading: false });
    }
  },

  deleteAccount: async (masterPassword) => {
    set({ isLoading: true, error: null });
    try {
      if (!masterPassword) {
        throw new Error('Master password is required to delete your account.');
      }

      const valid = await get().verifyReauth(masterPassword);
      if (!valid) {
        throw new Error('Incorrect master password.');
      }

      await clearClipboardIfOwned();
      destroySession();
      lockVaultSession();
      await deleteAccountAndAllData();

      useVaultStore.getState().clearVault();
      useUIStore.getState().resetUI();
      useUIStore.getState().setTheme('dark');
      useUIStore.getState().setThemeColor('sunset_coral');
      useUIStore.getState().setViewMode('list');
      set({ account: null, isAuthenticated: false, isLocked: false, error: null });
    } finally {
      set({ isLoading: false });
    }
  },

  logout: () => {
    void recordEncryptedActivity('vault_locked');
    void clearClipboardIfOwned();
    destroySession();
    lockVaultSession();
    useVaultStore.getState().clearVault();
    useUIStore.getState().resetUI();
    localStorage.removeItem('fortress-auth');
    set({ isAuthenticated: false, isLocked: false, account: null, error: null });
  },

  lockVault: () => {
    if (!get().isAuthenticated && get().isLocked) return;
    void recordEncryptedActivity('vault_locked');
    void clearClipboardIfOwned();
    destroySession();
    lockVaultSession();
    useVaultStore.getState().clearVault();
    useUIStore.getState().resetUI();
    localStorage.removeItem('fortress-auth');
    set({ isAuthenticated: false, isLocked: true, error: null });
  },

  loadAccount: async () => {
    localStorage.removeItem('fortress-auth');
    const account = await getAccount();
    set({ account });
  },

  updateAccount: async (updates) => {
    const updated = await updateAccount(updates);
    set({ account: updated });
  },

  clearError: () => set({ error: null }),
}));
