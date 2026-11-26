import React, { useState, useEffect } from 'react'
import { Trash2, AlertTriangle, Eye, EyeOff, Lock } from 'lucide-react'
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { useAuthStore } from '@/store/auth.store'
import { useVaultStore } from '@/store/vault.store'
import { useUIStore } from '@/store/ui.store'
import { cn } from '@/utils'

export function DeleteAccountModal() {
  const { account, deleteAccount, isLoading } = useAuthStore()
  const { entries } = useVaultStore()
  const { closeModal, toast } = useUIStore()

  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    return () => {
      setPassword('')
      setConfirmed(false)
    }
  }, [])

  const handleClose = () => {
    setPassword('')
    setConfirmed(false)
    setError('')
    closeModal()
  }

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!confirmed) {
      setError('Please confirm that you understand this action is permanent.')
      return
    }
    if (!password) {
      setError('Master password is required to delete your account.')
      return
    }

    const pwd = password
    setPassword('')
    try {
      await deleteAccount(pwd)
      toast({
        type: 'success',
        title: 'Account deleted',
        description: 'Your Fortress account and all local data have been permanently erased.',
      })
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Modal open onOpenChange={open => !open && handleClose()}>
      <ModalContent size="md" showClose={false}>
        <form onSubmit={handleDelete} autoComplete="off">
          <ModalHeader>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-destructive/15 border border-destructive/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5 text-destructive" />
              </div>
              <div>
                <ModalTitle className="text-destructive">Delete Fortress Account &amp; Data</ModalTitle>
                <ModalDescription>
                  Confirm permanent erasure of your vault ({entries.length} {entries.length === 1 ? 'entry' : 'entries'})
                </ModalDescription>
              </div>
            </div>
          </ModalHeader>

          <ModalBody className="space-y-4">
            {/* Visual Confirmation Image */}
            <div className="rounded-xl overflow-hidden border border-destructive/30 bg-muted/20">
              <img
                src="/delete-vault-confirm.svg"
                alt="Confirmation warning: permanent vault erasure cannot be undone"
                className="w-full h-auto block select-none"
                draggable={false}
              />
            </div>

            <div className="p-3.5 rounded-xl bg-destructive/10 border border-destructive/25 text-xs text-red-200 space-y-1.5">
              <p className="font-semibold text-destructive">
                This will permanently destroy all data for {account?.displayName || 'this vault'}:
              </p>
              <ul className="list-disc list-inside space-y-0.5 text-muted-foreground">
                <li>All {entries.length} stored passwords, notes, TOTP secrets, and custom fields</li>
                <li>Your account profile, preferences, and security settings</li>
                <li>Encrypted activity logs, WebAuthn bindings, and wrapped vault keys</li>
              </ul>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-border/50 bg-muted/20 cursor-pointer hover:border-destructive/40 transition-colors">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={e => { setConfirmed(e.target.checked); setError('') }}
                className="mt-0.5 accent-destructive cursor-pointer"
              />
              <span className="text-xs text-foreground leading-relaxed">
                I acknowledge the confirmation warning above and understand all Fortress account data on this device will be permanently erased.
              </span>
            </label>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold uppercase tracking-wider text-foreground">
                Enter Master Password to Confirm <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => { setPassword(e.target.value); setError('') }}
                  autoFocus
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="Enter master password…"
                  className={cn(
                    'flex h-10 w-full rounded-lg border border-input bg-muted/30 pl-10 pr-10 py-2 text-sm text-foreground',
                    'placeholder:text-muted-foreground/60 transition-colors',
                    'focus:outline-none focus:ring-2 focus:ring-destructive/50 focus:border-destructive/60',
                    error && 'border-destructive'
                  )}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(s => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {error && <p className="text-xs text-destructive">⚠ {error}</p>}
            </div>
          </ModalBody>

          <ModalFooter>
            <Button type="button" variant="outline" onClick={handleClose} disabled={isLoading}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              loading={isLoading}
              disabled={!confirmed || !password}
            >
              <Trash2 className="h-4 w-4" />
              Delete Account &amp; Data
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  )
}

