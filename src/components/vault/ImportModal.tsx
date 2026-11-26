import React, { useState, useRef, useEffect } from 'react'
import { Upload, FileUp, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useVaultStore } from '@/store/vault.store'
import { useUIStore } from '@/store/ui.store'
import { importVault } from '@/services/import-export.service'
import { recordEncryptedActivity } from '@/crypto/session'
import { wipeBuffer } from '@/crypto/vault'
import type { ImportFormat } from '@/types'
import { cn } from '@/utils'

const IMPORT_FORMATS: { value: ImportFormat; label: string; ext: string }[] = [
  { value: 'fortress-encrypted', label: 'Fortress Encrypted', ext: '.json' },
  { value: 'fortress-json', label: 'Fortress JSON', ext: '.json' },
  { value: 'bitwarden-json', label: 'Bitwarden JSON', ext: '.json' },
  { value: 'lastpass-csv', label: 'LastPass CSV', ext: '.csv' },
  { value: '1password-csv', label: '1Password CSV', ext: '.csv' },
  { value: 'chrome-csv', label: 'Chrome CSV', ext: '.csv' },
  { value: 'csv', label: 'Generic CSV', ext: '.csv' },
]

export function ImportModal() {
  const { entries, importEntries } = useVaultStore()
  const { closeModal, toast } = useUIStore()
  const [format, setFormat] = useState<ImportFormat>('fortress-encrypted')
  const [file, setFile] = useState<File | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [isDragging, setIsDragging] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return () => {
      setPassphrase('')
      setFile(null)
    }
  }, [])

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const dropped = e.dataTransfer.files[0]
    if (dropped) setFile(dropped)
  }

  const handleImport = async () => {
    if (!file) return
    setIsImporting(true)
    const importPass = passphrase
    setPassphrase('')
    let rawBytes: Uint8Array | null = null

    try {
      const arrayBuf = await file.arrayBuffer()
      rawBytes = new Uint8Array(arrayBuf)
      const result = await importVault(rawBytes, format, entries, importPass)

      if (result.imported === 0 && result.errors.length > 0) {
        toast({ type: 'error', title: 'Import failed', description: result.errors[0] })
        return
      }

      if (result.entries.length > 0) {
        await importEntries(result.entries)
        result.entries.length = 0
      }

      await recordEncryptedActivity('vault_imported', {
        metadata: { format, count: String(result.imported) },
      })

      toast({
        type: 'success',
        title: `Imported ${result.imported} entries`,
        description: result.skipped > 0 ? `${result.skipped} duplicates skipped` : undefined,
      })

      setFile(null)
      if (fileRef.current) fileRef.current.value = ''
      closeModal()
    } catch (err) {
      toast({ type: 'error', title: 'Import error', description: (err as Error).message })
    } finally {
      wipeBuffer(rawBytes)
      setIsImporting(false)
    }
  }

  return (
    <Modal open onOpenChange={open => !open && closeModal()}>
      <ModalContent size="md">
        <ModalHeader>
          <ModalTitle className="flex items-center gap-2">
            <Upload className="h-5 w-5 text-primary" />
            Import Vault
          </ModalTitle>
          <ModalDescription>Import passwords with strict schema validation and sanitization</ModalDescription>
        </ModalHeader>

        <ModalBody className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">Source Format</label>
            <div className="grid grid-cols-2 gap-2">
              {IMPORT_FORMATS.map(f => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setFormat(f.value)}
                  className={cn(
                    'flex items-center gap-2 px-3 py-2 rounded-lg border text-sm text-left transition-all',
                    format === f.value
                      ? 'border-primary/50 bg-primary/5 text-foreground'
                      : 'border-border/50 text-muted-foreground hover:border-border'
                  )}
                >
                  <div className={cn('w-3 h-3 rounded-full border-2 shrink-0', format === f.value ? 'border-primary bg-primary' : 'border-muted-foreground')} />
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {format === 'fortress-encrypted' && (
            <Input
              label="Backup Passphrase"
              type="password"
              value={passphrase}
              onChange={e => setPassphrase(e.target.value)}
              placeholder="Enter passphrase used to encrypt this backup…"
            />
          )}

          <div
            onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileRef.current?.click()}
            className={cn(
              'flex flex-col items-center justify-center gap-3 p-8 rounded-xl border-2 border-dashed cursor-pointer transition-all',
              isDragging ? 'border-primary/50 bg-primary/5' : 'border-border/50 hover:border-border',
              file && 'border-emerald-500/50 bg-emerald-500/5'
            )}
          >
            <input ref={fileRef} type="file" accept=".json,.csv" className="hidden" onChange={e => setFile(e.target.files?.[0] || null)} />
            {file ? (
              <>
                <CheckCircle2 className="h-8 w-8 text-emerald-400" />
                <div className="text-center">
                  <p className="text-sm font-medium text-foreground">{file.name}</p>
                  <p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB</p>
                </div>
              </>
            ) : (
              <>
                <FileUp className="h-8 w-8 text-muted-foreground" />
                <div className="text-center">
                  <p className="text-sm font-medium text-foreground">Drop file here or click to browse</p>
                  <p className="text-xs text-muted-foreground mt-1">JSON or CSV files supported (max 10 MB)</p>
                </div>
              </>
            )}
          </div>

          <div className="p-3 rounded-xl border border-blue-500/20 bg-blue-500/5 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
            <p className="text-xs text-blue-300">
              Imported entries are validated, sanitized, encrypted into your vault, and temporary plaintext buffers are wiped immediately.
            </p>
          </div>
        </ModalBody>

        <ModalFooter>
          <Button variant="outline" onClick={closeModal}>Cancel</Button>
          <Button
            onClick={handleImport}
            loading={isImporting}
            disabled={!file || (format === 'fortress-encrypted' && !passphrase)}
          >
            <Upload className="h-4 w-4" />
            Import
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}
