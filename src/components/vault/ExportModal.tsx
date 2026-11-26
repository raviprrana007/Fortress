import React, { useState, useEffect } from 'react'
import { Download, AlertTriangle, ShieldCheck } from 'lucide-react'
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useVaultStore } from '@/store/vault.store'
import { useUIStore } from '@/store/ui.store'
import { useAuthStore } from '@/store/auth.store'
import { exportVault, exportVaultEncrypted, downloadFile } from '@/services/import-export.service'
import { getPlaintextEntriesForExport } from '@/services/vault.service'
import { recordEncryptedActivity } from '@/crypto/session'
import type { ExportFormat } from '@/types'
import { cn } from '@/utils'

const EXPORT_FORMATS: { value: ExportFormat; label: string; description: string; recommended?: boolean }[] = [
  {
    value: 'fortress-encrypted',
    label: 'Fortress Full Backup (.json)',
    description: 'AES-256-GCM encrypted backup with all passwords, profile, and settings. Protected by your master password.',
    recommended: true,
  },
  {
    value: 'fortress-json',
    label: 'Fortress Plaintext JSON',
    description: 'Unencrypted JSON with full metadata. Handle with extreme caution.',
  },
  {
    value: 'csv',
    label: 'CSV (Universal Plaintext)',
    description: 'Compatible with spreadsheets and other managers (formula-injection hardened).',
  },
  {
    value: 'bitwarden-json',
    label: 'Bitwarden Plaintext JSON',
    description: 'Unencrypted JSON compatible with Bitwarden imports.',
  },
]

export function ExportModal() {
  const { entries } = useVaultStore()
  const { closeModal, toast, requestReauth } = useUIStore()
  const { account, verifyReauth } = useAuthStore()
  const [format, setFormat] = useState<ExportFormat>('fortress-encrypted')
  const [masterPassword, setMasterPassword] = useState('')
  const [isExporting, setIsExporting] = useState(false)

  useEffect(() => {
    return () => {
      setMasterPassword('')
    }
  }, [])

  const isEncryptedFormat = format === 'fortress-encrypted'

  const doPlaintextExport = async () => {
    setIsExporting(true)
    try {
      const plaintextEntries = await getPlaintextEntriesForExport(entries)
      const content = exportVault(plaintextEntries, format as Exclude<ExportFormat, 'fortress-encrypted'>)
      plaintextEntries.length = 0

      const ext = format === 'csv' ? 'csv' : 'json'
      const mimeType = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json'
      const safeName = (account?.displayName || 'Vault').replace(/[^a-zA-Z0-9_-]/g, '_')
      const filename = `Fortress_Plaintext_${safeName}_${new Date().toISOString().split('T')[0]}.${ext}`

      downloadFile(content, filename, mimeType)
      await recordEncryptedActivity('vault_exported', { metadata: { format } })
      toast({ type: 'success', title: 'Export complete', description: `${entries.length} entries exported` })
      closeModal()
    } catch (err) {
      toast({ type: 'error', title: 'Export failed', description: (err as Error).message })
    } finally {
      setIsExporting(false)
    }
  }

  const doEncryptedExport = async () => {
    if (!masterPassword) {
      toast({ type: 'error', title: 'Master password required', description: 'Enter your master password to create the encrypted backup.' })
      return
    }

    setIsExporting(true)
    const pwd = masterPassword
    setMasterPassword('')
    try {
      const valid = await verifyReauth(pwd)
      if (!valid) {
        toast({ type: 'error', title: 'Incorrect master password' })
        return
      }

      const plaintextEntries = await getPlaintextEntriesForExport(entries)
      const content = await exportVaultEncrypted(plaintextEntries, pwd, account)
      plaintextEntries.length = 0

      const safeName = (account?.displayName || 'Vault').replace(/[^a-zA-Z0-9_-]/g, '_')
      const filename = `Fortress_Backup_${safeName}_${new Date().toISOString().split('T')[0]}.json`

      downloadFile(content, filename, 'application/json')
      await recordEncryptedActivity('vault_exported', { metadata: { format: 'fortress-encrypted' } })
      toast({
        type: 'success',
        title: 'Encrypted backup downloaded',
        description: `${entries.length} entries + all settings & password protection included`,
      })
      closeModal()
    } catch (err) {
      toast({ type: 'error', title: 'Export failed', description: (err as Error).message })
    } finally {
      setIsExporting(false)
    }
  }

  const handleExport = () => {
    if (isEncryptedFormat) {
      void doEncryptedExport()
      return
    }
    if (account?.settings.requireReauthForExport ?? true) {
      requestReauth(() => { void doPlaintextExport() })
    } else {
      void doPlaintextExport()
    }
  }

  return (
    <Modal open onOpenChange={open => !open && closeModal()}>
      <ModalContent size="md">
        <ModalHeader>
          <ModalTitle className="flex items-center gap-2">
            <Download className="h-5 w-5 text-primary" />
            Export Vault
          </ModalTitle>
          <ModalDescription>
            Export {entries.length} entries{isEncryptedFormat ? ' and all vault settings' : ''}
          </ModalDescription>
        </ModalHeader>

        <ModalBody className="space-y-4">
          {isEncryptedFormat ? (
            <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 flex items-start gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-xs text-emerald-300">
                Includes all vault passwords, profile, and settings encrypted with your Master Password (AES-256-GCM + PBKDF2-SHA512).
              </p>
            </div>
          ) : (
            <div className="p-3 rounded-xl border border-yellow-500/20 bg-yellow-500/5 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-yellow-400 shrink-0 mt-0.5" />
              <p className="text-xs text-yellow-300">
                Warning: Exported file will contain plaintext passwords. Store securely and delete after use.
              </p>
            </div>
          )}

          <div className="space-y-2">
            {EXPORT_FORMATS.map(f => (
              <button
                key={f.value}
                type="button"
                onClick={() => setFormat(f.value)}
                className={cn(
                  'w-full flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all',
                  format === f.value
                    ? 'border-primary/50 bg-primary/5'
                    : 'border-border/50 hover:border-border'
                )}
              >
                <div className={cn(
                  'w-4 h-4 rounded-full border-2 shrink-0 mt-0.5 transition-all',
                  format === f.value ? 'border-primary bg-primary' : 'border-border'
                )} />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{f.label}</span>
                    {f.recommended && <span className="text-xs bg-primary/10 text-primary px-1.5 py-0.5 rounded">Recommended</span>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">{f.description}</p>
                </div>
              </button>
            ))}
          </div>

          {isEncryptedFormat && (
            <Input
              label="Confirm Master Password to Encrypt Backup"
              type="password"
              value={masterPassword}
              onChange={e => setMasterPassword(e.target.value)}
              placeholder="Enter your master password…"
            />
          )}
        </ModalBody>

        <ModalFooter>
          <Button variant="outline" onClick={closeModal}>Cancel</Button>
          <Button
            onClick={handleExport}
            loading={isExporting}
            disabled={isEncryptedFormat && !masterPassword}
          >
            <Download className="h-4 w-4" />
            {isEncryptedFormat ? 'Download Encrypted Backup' : `Export ${entries.length} entries`}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}
