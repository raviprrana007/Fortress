import React, { useState, useCallback, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Edit2, Trash2, Star, Copy, ExternalLink, Globe, User, Mail,
  Tag, Check, Eye, EyeOff, Key, Hash, ChevronLeft
} from 'lucide-react'
import { useVaultStore } from '@/store/vault.store'
import { useUIStore } from '@/store/ui.store'
import { useAuthStore } from '@/store/auth.store'
import {
  cn,
  getCategoryIcon,
  formatDate,
  formatRelativeTime,
  getDomainFromUrl,
  getStrengthTextColor,
  copyToClipboard,
  sanitizeSafeUrl,
} from '@/utils'
import { StrengthBadge, CategoryBadge } from '@/components/ui/Badge'
import { recordEncryptedActivity } from '@/crypto/session'

export function EntryDetail() {
  const { selectedEntryId, getEntry, toggleFavorite, revealSecrets } = useVaultStore()
  const { openModal, setActivePanel } = useUIStore()
  const { account } = useAuthStore()

  const entry = selectedEntryId ? getEntry(selectedEntryId) : null
  const [lazyNotes, setLazyNotes] = useState<string>('')

  useEffect(() => {
    let active = true
    setLazyNotes('')
    if (entry?.id && entry.hasNotes) {
      void revealSecrets(entry.id).then(secrets => {
        if (active) setLazyNotes(secrets.notes)
      }).catch(() => {})
    }
    return () => {
      active = false
      setLazyNotes('')
    }
  }, [entry?.id, entry?.hasNotes, revealSecrets])

  if (!entry) {
    return (
      <div className="flex-1 flex items-center justify-center bg-background/30">
        <div className="text-center">
          <div className="w-16 h-16 rounded-2xl bg-muted/30 border border-border/30 flex items-center justify-center mx-auto mb-4">
            <Key className="h-8 w-8 text-muted-foreground/30" />
          </div>
          <p className="text-sm text-muted-foreground">Select an entry to view details</p>
        </div>
      </div>
    )
  }

  const handleEdit = () => openModal('edit-entry', { entryId: entry.id })
  const handleDelete = () => openModal('delete-entry', { entryId: entry.id })
  const handleFavorite = () => toggleFavorite(entry.id)

  const safeUrl = entry.url ? sanitizeSafeUrl(entry.url) : null
  const clipboardClearMs = (account?.settings.clipboardClearTimeout ?? 30) * 1000
  const requireReauthForReveal = account?.settings.requireReauthForReveal ?? true
  const requireReauthForCopy = account?.settings.requireReauthForCopy ?? false

  return (
    <motion.div
      key={entry.id}
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.2 }}
      className="flex flex-col h-full bg-background/30"
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-border/50 flex items-start gap-3">
        <button
          onClick={() => setActivePanel('list')}
          className="md:hidden p-2 -ml-3 mr-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-all"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="w-12 h-12 rounded-xl bg-muted border border-border/50 flex items-center justify-center text-2xl shrink-0">
          {getCategoryIcon(entry.category)}
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-semibold text-foreground truncate">{entry.name}</h2>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <CategoryBadge category={entry.category} />
            <StrengthBadge score={entry.strength.score} label={entry.strength.label} showBars />
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={handleFavorite}
            className={cn('p-2 rounded-lg transition-all', entry.isFavorite ? 'text-yellow-400 bg-yellow-400/10' : 'text-muted-foreground hover:text-foreground hover:bg-secondary')}
            title={entry.isFavorite ? 'Remove favorite' : 'Add to favorites'}
          >
            <Star className={cn('h-4 w-4', entry.isFavorite && 'fill-current')} />
          </button>
          <button onClick={handleEdit} className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-all">
            <Edit2 className="h-4 w-4" />
          </button>
          <button onClick={handleDelete} className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
        {(entry.username || entry.email) && (
          <Section label="Credentials">
            {entry.username && (
              <CopyField
                icon={<User className="h-3.5 w-3.5" />}
                label="Username"
                value={entry.username}
                entryId={entry.id}
                action="username"
                clipboardClearMs={clipboardClearMs}
              />
            )}
            {entry.email && entry.email !== entry.username && (
              <CopyField
                icon={<Mail className="h-3.5 w-3.5" />}
                label="Email"
                value={entry.email}
                entryId={entry.id}
                action="email"
                clipboardClearMs={clipboardClearMs}
              />
            )}
          </Section>
        )}

        {(entry.hasPassword || entry.password) && (
          <Section label="Password">
            <PasswordField
              entryId={entry.id}
              requireReauthForReveal={requireReauthForReveal}
              requireReauthForCopy={requireReauthForCopy}
              clipboardClearMs={clipboardClearMs}
            />
          </Section>
        )}

        {entry.url && (
          <Section label="Website">
            <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/30 border border-border/30">
              <Globe className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              {safeUrl ? (
                <>
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 text-sm text-primary hover:underline truncate"
                  >
                    {getDomainFromUrl(safeUrl)}
                  </a>
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                </>
              ) : (
                <span className="flex-1 text-sm text-destructive truncate">
                  Blocked unsafe URL protocol
                </span>
              )}
            </div>
          </Section>
        )}

        {(entry.hasNotes || lazyNotes) && (
          <Section label="Notes">
            <div className="p-3 rounded-lg bg-muted/30 border border-border/30">
              <p className="text-sm text-foreground whitespace-pre-wrap">{lazyNotes}</p>
            </div>
          </Section>
        )}

        {entry.tags.length > 0 && (
          <Section label="Tags">
            <div className="flex flex-wrap gap-1.5">
              {entry.tags.map(tag => (
                <span key={tag} className="tag-pill">
                  <Tag className="h-3 w-3" /> {tag}
                </span>
              ))}
            </div>
          </Section>
        )}

        {entry.customFields.length > 0 && (
          <Section label="Custom Fields">
            {entry.customFields.map(field => (
              <CopyField
                key={field.id}
                icon={<Hash className="h-3.5 w-3.5" />}
                label={field.label}
                value={field.value}
                entryId={entry.id}
                fieldId={field.id}
                action="custom"
                isPassword={field.type === 'password'}
                requireReauthForCopy={field.type === 'password' ? requireReauthForCopy : false}
                clipboardClearMs={clipboardClearMs}
              />
            ))}
          </Section>
        )}

        <Section label="Security Analysis">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Entropy</span>
              <span className="text-foreground font-mono">{entry.strength.entropy} bits</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Crack Time</span>
              <span className={cn('font-medium', getStrengthTextColor(entry.strength.score))}>
                {entry.strength.crackTime}
              </span>
            </div>
            {entry.strength.suggestions.length > 0 && (
              <div className="mt-2 pt-2 border-t border-border/30">
                <p className="text-xs text-muted-foreground mb-1">Suggestions:</p>
                {entry.strength.suggestions.map((s, i) => (
                  <p key={i} className="text-xs text-yellow-400 flex items-center gap-1">
                    <span>•</span> {s}
                  </p>
                ))}
              </div>
            )}
          </div>
        </Section>

        <Section label="Details">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <p className="text-muted-foreground">Created</p>
              <p className="text-foreground">{formatDate(entry.createdAt)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Modified</p>
              <p className="text-foreground">{formatRelativeTime(entry.updatedAt)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Password Changed</p>
              <p className="text-foreground">{formatRelativeTime(entry.passwordChangedAt)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Last Accessed</p>
              <p className="text-foreground">{formatRelativeTime(entry.lastAccessedAt)}</p>
            </div>
          </div>
        </Section>
      </div>
    </motion.div>
  )
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">{label}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

interface CopyFieldProps {
  icon: React.ReactNode
  label: string
  value: string
  entryId: string
  fieldId?: string
  action: string
  isPassword?: boolean
  requireReauthForCopy?: boolean
  clipboardClearMs: number
}

function CopyField({
  icon,
  label,
  value,
  entryId,
  fieldId,
  action,
  isPassword,
  requireReauthForCopy = false,
  clipboardClearMs,
}: CopyFieldProps) {
  const [copied, setCopied] = useState(false)
  const { toast, requestReauth } = useUIStore()
  const { revealSecrets } = useVaultStore()

  const performCopy = useCallback(async () => {
    let textToCopy = value
    if (isPassword && fieldId) {
      const secrets = await revealSecrets(entryId)
      textToCopy = secrets.passwordCustomFields[fieldId] ?? ''
    }
    copyToClipboard(textToCopy, clipboardClearMs)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
    const clearSec = Math.round(clipboardClearMs / 1000)
    toast({
      type: 'success',
      title: `${label} copied`,
      description: clearSec > 0 ? `Clipboard will clear in ${clearSec}s` : undefined,
    })
    void recordEncryptedActivity('password_copied', {
      entryId,
      metadata: { field: action },
    })
  }, [value, isPassword, fieldId, entryId, revealSecrets, clipboardClearMs, label, toast, action])

  const handleCopy = useCallback(() => {
    if (requireReauthForCopy) {
      requestReauth(() => { void performCopy() })
    } else {
      void performCopy()
    }
  }, [requireReauthForCopy, requestReauth, performCopy])

  return (
    <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/30 border border-border/30 group">
      <span className="text-muted-foreground shrink-0">{icon}</span>
      <div className="flex-1 min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={cn('text-sm text-foreground truncate', isPassword && 'font-mono tracking-wider')}>
          {isPassword ? '••••••••••••' : value}
        </p>
      </div>
      <button
        onClick={handleCopy}
        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-all"
        title="Copy"
      >
        <AnimatePresence mode="wait">
          {copied ? (
            <motion.div key="check" initial={{ scale: 0.8 }} animate={{ scale: 1 }}>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            </motion.div>
          ) : (
            <motion.div key="copy" initial={{ scale: 0.8 }} animate={{ scale: 1 }}>
              <Copy className="h-3.5 w-3.5" />
            </motion.div>
          )}
        </AnimatePresence>
      </button>
    </div>
  )
}

function PasswordField({
  entryId,
  requireReauthForReveal,
  requireReauthForCopy,
  clipboardClearMs,
}: {
  entryId: string
  requireReauthForReveal: boolean
  requireReauthForCopy: boolean
  clipboardClearMs: number
}) {
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const { requestReauth, toast } = useUIStore()
  const { revealSecrets } = useVaultStore()

  useEffect(() => {
    setRevealedPassword(null)
    return () => setRevealedPassword(null)
  }, [entryId])

  const revealed = revealedPassword !== null

  const doReveal = async () => {
    const secrets = await revealSecrets(entryId)
    setRevealedPassword(secrets.password)
    void recordEncryptedActivity('password_revealed', { entryId })
  }

  const handleReveal = () => {
    if (revealed) {
      setRevealedPassword(null)
      return
    }
    if (requireReauthForReveal) {
      requestReauth(() => { void doReveal() })
    } else {
      void doReveal()
    }
  }

  const doCopy = async () => {
    const secrets = await revealSecrets(entryId)
    copyToClipboard(secrets.password, clipboardClearMs)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
    const clearSec = Math.round(clipboardClearMs / 1000)
    toast({
      type: 'success',
      title: 'Password copied',
      description: clearSec > 0 ? `Clipboard will clear in ${clearSec}s` : undefined,
    })
    void recordEncryptedActivity('password_copied', { entryId })
  }

  const handleCopy = () => {
    if (requireReauthForCopy) {
      requestReauth(() => { void doCopy() })
    } else {
      void doCopy()
    }
  }

  return (
    <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/30 border border-border/30 group">
      <Key className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-xs text-muted-foreground">Password</p>
        <p className={cn('text-sm font-mono tracking-wider text-foreground truncate')}>
          {revealed ? revealedPassword : '••••••••••••'}
        </p>
      </div>
      <div className="flex items-center gap-0.5">
        <button onClick={handleReveal} className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-all" title={revealed ? 'Hide' : 'Reveal'}>
          {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
        <button onClick={handleCopy} className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-all" title="Copy password">
          <AnimatePresence mode="wait">
            {copied
              ? <motion.div key="c" initial={{ scale: 0.8 }} animate={{ scale: 1 }}><Check className="h-3.5 w-3.5 text-emerald-400" /></motion.div>
              : <motion.div key="cc" initial={{ scale: 0.8 }} animate={{ scale: 1 }}><Copy className="h-3.5 w-3.5" /></motion.div>
            }
          </AnimatePresence>
        </button>
      </div>
    </div>
  )
}
