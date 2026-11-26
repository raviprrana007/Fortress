import React, { useEffect } from 'react'
import { AnimatePresence } from 'framer-motion'
import { AuthPage } from '@/pages/AuthPage'
import { VaultPage } from '@/pages/VaultPage'
import { ToastProvider } from '@/components/ui/Toast'
import { CommandPalette } from '@/components/ui/CommandPalette'
import { EntryFormModal } from '@/components/vault/EntryFormModal'
import { DeleteEntryModal } from '@/components/vault/DeleteEntryModal'
import { DeleteAccountModal } from '@/components/settings/DeleteAccountModal'
import { GeneratorModal } from '@/components/generator/GeneratorModal'
import { ExportModal } from '@/components/vault/ExportModal'
import { ImportModal } from '@/components/vault/ImportModal'
import { ReauthModal } from '@/components/auth/ReauthModal'
import { useAuthStore } from '@/store/auth.store'
import { useUIStore } from '@/store/ui.store'

export default function App() {
  const { isAuthenticated, loadAccount } = useAuthStore()
  const { modal } = useUIStore()

  // Load account on mount
  useEffect(() => {
    void loadAccount()
  }, [loadAccount])

  // Apply saved theme & color palette
  useEffect(() => {
    const saved = localStorage.getItem('fortress-theme')
    if (saved === 'dark' || saved === 'light' || saved === 'system') {
      useUIStore.getState().setTheme(saved)
    } else {
      useUIStore.getState().setTheme('dark')
    }
    const savedColor = localStorage.getItem('fortress-theme-color')
    useUIStore.getState().setThemeColor(savedColor || 'sunset_coral')
    const savedViewMode = localStorage.getItem('fortress-view-mode')
    if (savedViewMode === 'list' || savedViewMode === 'grid') {
      useUIStore.getState().setViewMode(savedViewMode)
    }
  }, [])

  return (
    <>
      {/* Main App */}
      <AnimatePresence mode="wait">
        {isAuthenticated ? (
          <VaultPage key="vault" />
        ) : (
          <AuthPage key="auth" />
        )}
      </AnimatePresence>

      {/* Authenticated Vault Modals & Command Palette */}
      {isAuthenticated && (
        <>
          {modal?.type === 'add-entry' && <EntryFormModal mode="add" />}
          {modal?.type === 'edit-entry' && (
            <EntryFormModal mode="edit" entryId={modal.props?.entryId as string} />
          )}
          {modal?.type === 'delete-entry' && (
            <DeleteEntryModal entryId={modal.props?.entryId as string} />
          )}
          {modal?.type === 'delete-account' && <DeleteAccountModal />}
          {modal?.type === 'generator' && <GeneratorModal />}
          {modal?.type === 'export' && <ExportModal />}
          {modal?.type === 'import' && <ImportModal />}
          {modal?.type === 'reauth' && <ReauthModal />}
          <CommandPalette />
        </>
      )}

      {/* Toast System */}
      <ToastProvider />
    </>
  )
}
