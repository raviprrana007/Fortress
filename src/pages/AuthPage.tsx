import React, { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Shield,
  Eye,
  EyeOff,
  ArrowRight,
  Fingerprint,
  Lock,
  Key,
  CheckCircle2,
  FolderPlus,
  KeyRound,
  UploadCloud,
  HardDriveDownload,
  User,
  AlertCircle,
  Info,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { StrengthBadge } from '@/components/ui/Badge'
import { useAuthStore } from '@/store/auth.store'
import { useUIStore } from '@/store/ui.store'
import { scorePassword } from '@/crypto/generator'
import { accountRepository } from '@/db/repository'
import { inspectEncryptedBackupFile, type BackupKind } from '@/services/import-export.service'
import { wipeBuffer } from '@/crypto/vault'
import type { PasswordStrength } from '@/types'
import { isWebAuthnSupported, authenticateBiometric } from '@/crypto/webauthn'
import { cn } from '@/utils'

type AuthTab = 'new' | 'existing'

export function AuthPage() {
  const [activeTab, setActiveTab] = useState<AuthTab>('new')
  const [hasAccount, setHasAccount] = useState<boolean | null>(null)
  const { clearError } = useAuthStore()

  useEffect(() => {
    let cancelled = false
    void accountRepository.exists().then(exists => {
      if (cancelled) return
      setHasAccount(exists)
      setActiveTab(exists ? 'existing' : 'new')
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (hasAccount === null) return <LoadingScreen />

  return (
    <div className="min-h-screen bg-auth-gradient flex items-center justify-center p-4 overflow-y-auto relative">
      {/* Expenso-style Extreme Liquid Glass Ambient Refractive Orbs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10" aria-hidden="true">
        <div
          className="ambient-orb-1 absolute -top-24 -right-24 w-[520px] h-[520px] rounded-full blur-[110px]"
          style={{
            background: 'radial-gradient(circle, var(--primary-soft) 0%, transparent 72%)',
          }}
        />
        <div
          className="ambient-orb-2 absolute -bottom-24 -left-24 w-[480px] h-[480px] rounded-full blur-[105px]"
          style={{
            background: 'radial-gradient(circle, var(--primary-border) 0%, transparent 72%)',
          }}
        />
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[620px] h-[420px] rounded-full blur-[120px]"
          style={{
            background: 'radial-gradient(circle, var(--primary-soft) 0%, transparent 75%)',
          }}
        />
      </div>

      <div className="w-full max-w-xl relative z-10 py-6">
        {/* Header Branding (Expenso-style) */}
        <motion.div
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-6"
        >
          <div
            className="inline-flex items-center justify-center w-16 h-16 rounded-3xl mb-4 border border-white/30 backdrop-blur-2xl glow-primary"
            style={{
              background: 'linear-gradient(135deg, var(--primary-soft) 0%, transparent 100%)',
              borderColor: 'var(--primary-border)',
            }}
          >
            <Shield className="h-8 w-8 text-primary" />
          </div>
          <div className="flex items-center justify-center gap-2 mb-1.5">
            <h1 className="text-3xl font-black gradient-text tracking-tight">
              FORTRESS VAULT
            </h1>
            <span className="text-[10px] uppercase font-bold tracking-widest px-2.5 py-0.5 rounded-full glass-pill text-primary border border-primary/35">
              v2.0
            </span>
          </div>
          <p className="text-muted-foreground text-sm max-w-md mx-auto">
            Your private, zero-knowledge password manager. Choose how you want to unlock your vault.
          </p>
        </motion.div>

        {/* Segmented Control Tabs (matching Expenso) */}
        <div className="grid grid-cols-2 gap-2 mb-5 p-1.5 glass-pill rounded-2xl">
          <button
            type="button"
            onClick={() => {
              setActiveTab('new')
              clearError()
            }}
            style={activeTab === 'new' ? {
              background: 'linear-gradient(135deg, var(--primary-hex) 0%, var(--primary-to) 100%)',
              boxShadow: 'var(--glow-primary)',
            } : undefined}
            className={cn(
              'flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200',
              activeTab === 'new'
                ? 'text-white border border-white/30'
                : 'text-muted-foreground hover:text-foreground hover:bg-white/10'
            )}
          >
            <FolderPlus className="w-4 h-4 shrink-0" />
            <span className="truncate">Create New Vault</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('existing')
              clearError()
            }}
            style={activeTab === 'existing' ? {
              background: 'linear-gradient(135deg, var(--primary-hex) 0%, var(--primary-to) 100%)',
              boxShadow: 'var(--glow-primary)',
            } : undefined}
            className={cn(
              'flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200',
              activeTab === 'existing'
                ? 'text-white border border-white/30'
                : 'text-muted-foreground hover:text-foreground hover:bg-white/10'
            )}
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            <span className="truncate">Access Existing Vault</span>
          </button>
        </div>

        {/* Main Card */}
        <AnimatePresence mode="wait">
          {activeTab === 'new' ? (
            <NewVaultForm key="new" hasExistingLocalVault={hasAccount} />
          ) : (
            <ExistingVaultPanel key="existing" hasLocalAccount={hasAccount} />
          )}
        </AnimatePresence>

        {/* Security Footer */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.25 }}
          className="mt-6 flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground"
        >
          <div className="flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5 text-primary" />
            <span>100% Offline &amp; Zero-Knowledge</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            <span>AES-256-GCM</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            <span>PBKDF2-SHA512 (600k)</span>
          </div>
        </motion.div>
      </div>
    </div>
  )
}

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-auth-gradient flex items-center justify-center">
      <div className="flex flex-col items-center gap-4">
        <div className="w-16 h-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center">
          <Shield className="h-8 w-8 text-primary animate-pulse" />
        </div>
        <p className="text-sm text-muted-foreground">Initializing secure storage…</p>
      </div>
    </div>
  )
}

// ─── Tab 1: Create New Vault (Name + Master Password) ──────────────────────────

function NewVaultForm({ hasExistingLocalVault }: { hasExistingLocalVault: boolean }) {
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [strength, setStrength] = useState<PasswordStrength | null>(null)
  const [localError, setLocalError] = useState('')

  const { signup, isLoading, error, clearError } = useAuthStore()
  const { toast } = useUIStore()

  const handlePasswordChange = (val: string) => {
    setPassword(val)
    setLocalError('')
    clearError()
    if (val) setStrength(scorePassword(val))
    else setStrength(null)
  }

  const requirements = [
    { label: '12+ characters', met: password.length >= 12 },
    { label: 'Uppercase letter', met: /[A-Z]/.test(password) },
    { label: 'Number', met: /[0-9]/.test(password) },
    { label: 'Special character', met: /[^a-zA-Z0-9]/.test(password) },
  ]

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError('')
    clearError()

    if (!displayName.trim()) {
      setLocalError('Please enter your name.')
      return
    }
    if (!password || password.length < 12) {
      setLocalError('Master password must be at least 12 characters.')
      return
    }
    if ((strength?.score ?? 0) < 2) {
      setLocalError('Please choose a stronger master password.')
      return
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.')
      return
    }
    if (hasExistingLocalVault && !confirmReplace) {
      setLocalError('Please confirm replacing the existing local vault on this device.')
      return
    }

    const name = displayName.trim()
    const pwd = password
    setPassword('')
    setConfirmPassword('')
    setStrength(null)

    try {
      await signup(name, pwd, hasExistingLocalVault)
      toast({ type: 'success', title: 'Vault created!', description: 'Your encrypted vault is ready.' })
    } catch {
      // error already in store
    }
  }

  const displayError = localError || error

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="glass-panel rounded-3xl p-6 sm:p-8"
    >
      <div className="flex items-center gap-3 pb-4 mb-5 border-b border-border/50">
        <div className="p-2.5 rounded-2xl bg-primary/10 text-primary border border-primary/20 shrink-0">
          <FolderPlus className="w-4 h-4" />
        </div>
        <div>
          <h2 className="text-base font-bold text-foreground">Setup Your Profile &amp; Vault</h2>
          <p className="text-xs text-muted-foreground">Enter your name and set a strong master password.</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
        {displayError && (
          <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{displayError}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-primary" />
            <span>Your Name <span className="text-destructive">*</span></span>
          </label>
          <input
            type="text"
            value={displayName}
            onChange={e => { setDisplayName(e.target.value); setLocalError('') }}
            autoFocus
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="e.g. Ravi, Alex, Sarah"
            className="flex h-10 w-full rounded-xl border border-input bg-muted/30 px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5">
            <Key className="w-3.5 h-3.5 text-primary" />
            <span>Master Password <span className="text-destructive">*</span></span>
          </label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={e => handlePasswordChange(e.target.value)}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="Create a strong master password (12+ chars)…"
              className="flex h-10 w-full rounded-xl border border-input bg-muted/30 px-3.5 pr-10 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50"
            />
            <button
              type="button"
              onClick={() => setShowPassword(s => !s)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {strength && (
            <div className="flex items-center justify-between pt-1">
              <StrengthBadge score={strength.score} label={strength.label} showBars />
              <span className="text-xs text-muted-foreground">{strength.entropy} bits</span>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-primary" />
            <span>Confirm Master Password <span className="text-destructive">*</span></span>
          </label>
          <input
            type="password"
            value={confirmPassword}
            onChange={e => { setConfirmPassword(e.target.value); setLocalError('') }}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="Re-enter master password…"
            className="flex h-10 w-full rounded-xl border border-input bg-muted/30 px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50"
          />
        </div>

        {password && (
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            {requirements.map(req => (
              <div key={req.label} className={cn('flex items-center gap-1.5 text-xs', req.met ? 'text-emerald-400' : 'text-muted-foreground')}>
                <CheckCircle2 className={cn('h-3.5 w-3.5', req.met ? 'text-emerald-400' : 'text-muted-foreground/40')} />
                {req.label}
              </div>
            ))}
          </div>
        )}

        {hasExistingLocalVault && (
          <label className="p-3 rounded-xl bg-yellow-500/5 border border-yellow-500/25 flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmReplace}
              onChange={e => { setConfirmReplace(e.target.checked); setLocalError('') }}
              className="mt-0.5 accent-primary"
            />
            <span className="text-xs text-yellow-300">
              A vault already exists on this device. Replace it with a brand-new vault (irreversible without a backup).
            </span>
          </label>
        )}

        <Button type="submit" className="w-full" loading={isLoading} size="lg">
          <span>Initialize &amp; Enter Vault</span>
          <ArrowRight className="h-4 w-4 ml-auto" />
        </Button>
      </form>
    </motion.div>
  )
}

// ─── Tab 2: Access Existing Vault (Backup Restore + Local Vault Unlock) ───────

interface ParsedBackupPreview {
  kind: BackupKind
  fileName: string
  fileSize: string
  exportedAt: string
  algorithm: string
  kdf: string
  kdfIterations: number
  entryCount?: number
  ownerName?: string
  file: File
}

function ExistingVaultPanel({ hasLocalAccount }: { hasLocalAccount: boolean }) {
  const [subMode, setSubMode] = useState<'local' | 'backup'>(hasLocalAccount ? 'local' : 'backup')

  // Local unlock state
  const [localPassword, setLocalPassword] = useState('')
  const [showLocalPassword, setShowLocalPassword] = useState(false)

  // Backup restore state
  const [dragActive, setDragActive] = useState(false)
  const [parsedBackup, setParsedBackup] = useState<ParsedBackupPreview | null>(null)
  const [backupOwnerName, setBackupOwnerName] = useState('')
  const [backupPassword, setBackupPassword] = useState('')
  const [showBackupPassword, setShowBackupPassword] = useState(false)
  const [backupError, setBackupError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const { login, loginWithWebAuthn, restoreFromBackup, isLoading, error, clearError, account } = useAuthStore()
  const { toast } = useUIStore()

  const webAuthnAvailable = Boolean(
    isWebAuthnSupported() &&
    account?.hasWebAuthn &&
    account?.webAuthnCredentialId &&
    account?.webAuthnPrfSalt &&
    account?.webAuthnWrappedDek
  )

  const handleLocalUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    clearError()
    const pwd = localPassword
    setLocalPassword('')
    try {
      await login(pwd)
    } catch {
      // error set in store
    }
  }

  const handleBiometric = async () => {
    if (!account?.webAuthnCredentialId || !account?.webAuthnPrfSalt) return
    clearError()
    try {
      const result = await authenticateBiometric(account.webAuthnCredentialId, account.webAuthnPrfSalt)
      if (result.verified) {
        await loginWithWebAuthn(result.wrappingKey)
      } else {
        toast({ type: 'error', title: 'Biometric failed', description: 'Please use your master password' })
      }
    } catch (err) {
      toast({ type: 'error', title: 'Biometric error', description: (err as Error).message })
    }
  }

  const processBackupFile = async (file: File) => {
    setBackupError('')
    clearError()
    setParsedBackup(null)
    setBackupPassword('')

    if (!file.name.toLowerCase().endsWith('.json')) {
      setBackupError('Please select a valid Fortress backup .json file.')
      return
    }

    let rawBytes: Uint8Array | null = null
    try {
      rawBytes = new Uint8Array(await file.arrayBuffer())
      const meta = inspectEncryptedBackupFile(rawBytes)
      setParsedBackup({
        kind: meta.kind,
        fileName: file.name,
        fileSize: `${(file.size / 1024).toFixed(1)} KB`,
        exportedAt: meta.exportedAt ? new Date(meta.exportedAt).toLocaleString() : 'Unknown',
        algorithm: meta.algorithm,
        kdf: meta.kdf,
        kdfIterations: meta.kdfIterations,
        entryCount: meta.entryCount,
        ownerName: meta.ownerName,
        file,
      })
      setBackupOwnerName(meta.ownerName || account?.displayName || '')
    } catch (err) {
      setBackupError((err as Error).message)
    } finally {
      wipeBuffer(rawBytes)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)
    const dropped = e.dataTransfer.files?.[0]
    if (dropped) void processBackupFile(dropped)
  }

  const handleUnlockBackup = async (e: React.FormEvent) => {
    e.preventDefault()
    setBackupError('')
    clearError()

    if (!parsedBackup) {
      setBackupError('Please select a Fortress backup file first.')
      return
    }
    if (!backupPassword) {
      setBackupError('Master password is required. You cannot enter without verifying your password.')
      return
    }

    const pwd = backupPassword
    const ownerName = backupOwnerName
    setBackupPassword('')
    let rawBytes: Uint8Array | null = null

    try {
      rawBytes = new Uint8Array(await parsedBackup.file.arrayBuffer())
      await restoreFromBackup(rawBytes, pwd, ownerName)
      toast({ type: 'success', title: 'Vault restored!', description: 'All entries and settings loaded securely.' })
    } catch (err) {
      setBackupError((err as Error).message)
    } finally {
      wipeBuffer(rawBytes)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5"
    >
      {/* Header + Mode Switcher if local vault exists */}
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-border/50">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-primary/10 text-primary border border-primary/20 shrink-0">
            <HardDriveDownload className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-foreground">
              {subMode === 'backup' ? 'Import Fortress Backup File' : account ? `Welcome back, ${account.displayName}` : 'Unlock Local Vault'}
            </h2>
            <p className="text-xs text-muted-foreground">
              {subMode === 'backup'
                ? 'Upload your encrypted backup .json and verify your master password.'
                : 'Enter your master password to unlock your local vault.'}
            </p>
          </div>
        </div>

        {hasLocalAccount && (
          <button
            type="button"
            onClick={() => {
              setSubMode(m => (m === 'local' ? 'backup' : 'local'))
              setBackupError('')
              clearError()
            }}
            className="text-xs font-semibold text-primary hover:underline shrink-0"
          >
            {subMode === 'local' ? 'Restore Backup' : 'Use Local Vault'}
          </button>
        )}
      </div>

      {/* Mode A: Unlock existing local vault */}
      {subMode === 'local' && hasLocalAccount && (
        <form onSubmit={handleLocalUnlock} autoComplete="off" className="space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground uppercase tracking-wider">Master Password</label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <input
                type={showLocalPassword ? 'text' : 'password'}
                value={localPassword}
                onChange={e => { setLocalPassword(e.target.value); clearError() }}
                autoFocus
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="Enter master password…"
                className="flex h-10 w-full rounded-xl border border-input bg-muted/30 pl-10 pr-10 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50"
              />
              <button
                type="button"
                onClick={() => setShowLocalPassword(s => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              >
                {showLocalPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <Button type="submit" className="w-full" loading={isLoading} disabled={!localPassword} size="lg">
            <Lock className="h-4 w-4" />
            <span>Unlock Vault</span>
            <ArrowRight className="h-4 w-4 ml-auto" />
          </Button>

          {webAuthnAvailable && (
            <Button type="button" variant="outline" className="w-full" onClick={handleBiometric} size="lg">
              <Fingerprint className="h-4 w-4" />
              Use Biometric
            </Button>
          )}
        </form>
      )}

      {/* Mode B: Restore from Encrypted Backup File (requires password strictly) */}
      {subMode === 'backup' && (
        <div className="space-y-4">
          {(backupError || error) && (
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{backupError || error}</span>
            </div>
          )}

          {!parsedBackup ? (
            <div
              onDragEnter={e => { e.preventDefault(); setDragActive(true) }}
              onDragOver={e => { e.preventDefault(); setDragActive(true) }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-3',
                dragActive
                  ? 'border-primary bg-primary/10 scale-[1.01]'
                  : 'border-border/60 hover:border-primary/50 bg-muted/20'
              )}
            >
              <div className="p-3.5 rounded-2xl bg-primary/10 border border-primary/20 text-primary">
                <UploadCloud className="w-7 h-7" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground mb-1">
                  Drag &amp; Drop your <span className="text-primary font-mono">Fortress_Backup_*.json</span> here
                </p>
                <p className="text-xs text-muted-foreground">or click to browse backup files on your device</p>
              </div>
              <span className="text-[11px] font-semibold text-primary px-3 py-1 rounded-full bg-primary/10 border border-primary/20">
                Requires Master Password After Selection
              </span>
            </div>
          ) : (
            <form onSubmit={handleUnlockBackup} autoComplete="off" className="space-y-4">
              {/* Parsed Backup Preview Card */}
              <div className="p-4 rounded-2xl bg-muted/30 border border-primary/30 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20 shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-sm font-bold text-foreground block truncate">{parsedBackup.fileName}</span>
                      <span className="text-xs text-muted-foreground block truncate">
                        {parsedBackup.fileSize} • Exported {parsedBackup.exportedAt}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setParsedBackup(null)
                      setBackupPassword('')
                      setBackupError('')
                      if (fileInputRef.current) fileInputRef.current.value = ''
                    }}
                    className="text-xs text-muted-foreground hover:text-destructive underline font-medium shrink-0"
                  >
                    Change
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border/50 text-center">
                  <div className="p-2 rounded-xl bg-background/40 border border-border/40">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground block">Format</span>
                    <span className="text-xs font-bold text-primary truncate block">{parsedBackup.algorithm}</span>
                  </div>
                  <div className="p-2 rounded-xl bg-background/40 border border-border/40">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                      {parsedBackup.entryCount !== undefined ? 'Entries' : 'KDF'}
                    </span>
                    <span className="text-xs font-bold text-foreground">
                      {parsedBackup.entryCount !== undefined ? parsedBackup.entryCount : 'PBKDF2-SHA512'}
                    </span>
                  </div>
                  <div className="p-2 rounded-xl bg-background/40 border border-border/40">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground block">Iterations</span>
                    <span className="text-xs font-bold text-foreground">{parsedBackup.kdfIterations.toLocaleString()}</span>
                  </div>
                </div>
              </div>

              {parsedBackup.kind !== 'fortress-encrypted-v2' && !hasLocalAccount && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-primary" />
                    <span>Your Name</span>
                  </label>
                  <input
                    type="text"
                    value={backupOwnerName}
                    onChange={e => setBackupOwnerName(e.target.value)}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder="Enter your name (optional)"
                    className="flex h-10 w-full rounded-xl border border-input bg-muted/30 px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50"
                  />
                </div>
              )}

              {/* Mandatory Master Password Gate */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-primary" />
                  <span>
                    {parsedBackup.kind !== 'fortress-encrypted-v2' && !hasLocalAccount
                      ? 'Set Master Password to Protect Restored Vault (12+ chars)'
                      : 'Master Password Required to Unlock'}{' '}
                    <span className="text-destructive">*</span>
                  </span>
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                  <input
                    type={showBackupPassword ? 'text' : 'password'}
                    value={backupPassword}
                    onChange={e => { setBackupPassword(e.target.value); setBackupError(''); clearError() }}
                    autoFocus
                    required
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder="Enter master password for this backup…"
                    className="flex h-10 w-full rounded-xl border border-input bg-muted/30 pl-10 pr-10 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowBackupPassword(s => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showBackupPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="w-full"
                loading={isLoading}
                disabled={!backupPassword}
                size="lg"
              >
                <Lock className="h-4 w-4" />
                <span>Verify Password &amp; Unlock Vault</span>
                <ArrowRight className="h-4 w-4 ml-auto" />
              </Button>
            </form>
          )}

          <input
            type="file"
            ref={fileInputRef}
            accept=".json"
            onChange={e => {
              const f = e.target.files?.[0]
              if (f) void processBackupFile(f)
            }}
            className="hidden"
          />
        </div>
      )}
    </motion.div>
  )
}
