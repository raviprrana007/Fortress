import React, { useState, useEffect } from 'react'
import { Settings, Moon, Sun, Monitor, Lock, Timer, Clipboard, Eye, Download, Fingerprint, ChevronLeft, KeyRound, Copy, Trash2, AlertTriangle, Palette, ChevronDown, Check } from 'lucide-react'
import { useAuthStore } from '@/store/auth.store'
import { useUIStore } from '@/store/ui.store'
import { COLOR_THEMES, getColorThemeById } from '@/constants/themes'
import { isWebAuthnSupported, registerBiometric } from '@/crypto/webauthn'
import { recordEncryptedActivity } from '@/crypto/session'
import { scorePassword } from '@/crypto/generator'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import type { UserSettings } from '@/types'
import { cn } from '@/utils'

export function SettingsPanel() {
  const { account, updateAccount, enrollWebAuthnWithPassword, changeMasterPassword } = useAuthStore()
  const { toast, setTheme, theme, themeColor, setThemeColor, setActivePanel, requestReauth, openModal } = useUIStore()
  const [isEnrollingBiometric, setIsEnrollingBiometric] = useState(false)
  const [biometricPassword, setBiometricPassword] = useState('')
  const [showBiometricPrompt, setShowBiometricPrompt] = useState(false)

  const [currentPwd, setCurrentPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmNewPwd, setConfirmNewPwd] = useState('')
  const [isChangingPwd, setIsChangingPwd] = useState(false)
  const [generatorLengthDraft, setGeneratorLengthDraft] = useState(
    String(account?.settings.defaultGeneratorLength ?? 20)
  )

  useEffect(() => {
    if (account) {
      setGeneratorLengthDraft(String(account.settings.defaultGeneratorLength))
    }
  }, [account?.settings.defaultGeneratorLength])

  if (!account) return null

  const settings = account.settings

  const applySettingsUpdate = async (updates: Partial<UserSettings>) => {
    try {
      await updateAccount({ settings: { ...settings, ...updates } })
      await recordEncryptedActivity('settings_changed')
      toast({ type: 'success', title: 'Settings saved' })
    } catch {
      toast({ type: 'error', title: 'Failed to save settings' })
    }
  }

  const updateSecuritySetting = (updates: Partial<UserSettings>) => {
    requestReauth(() => {
      void applySettingsUpdate(updates)
    })
  }

  const handleBiometricEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isWebAuthnSupported()) {
      toast({ type: 'error', title: 'Biometric not supported', description: 'Your device does not support biometric auth' })
      return
    }
    const masterPwd = biometricPassword
    setBiometricPassword('')
    setIsEnrollingBiometric(true)
    try {
      const { credentialId, prfSalt, wrappingKey } = await registerBiometric(account.id, account.displayName)
      await enrollWebAuthnWithPassword(masterPwd, credentialId, prfSalt, wrappingKey)
      setShowBiometricPrompt(false)
      toast({ type: 'success', title: 'Biometric enrolled', description: 'Zero-knowledge biometric unlock is ready' })
    } catch (err) {
      toast({ type: 'error', title: 'Enrollment failed', description: (err as Error).message })
    } finally {
      setIsEnrollingBiometric(false)
    }
  }

  const handleChangeMasterPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newPwd.length < 12) {
      toast({ type: 'error', title: 'Password too short', description: 'Use at least 12 characters' })
      return
    }
    if (scorePassword(newPwd).score < 2) {
      toast({ type: 'error', title: 'Weak password', description: 'Choose a stronger master password' })
      return
    }
    if (newPwd !== confirmNewPwd) {
      toast({ type: 'error', title: 'Passwords do not match' })
      return
    }

    const oldP = currentPwd
    const nextP = newPwd
    setCurrentPwd('')
    setNewPwd('')
    setConfirmNewPwd('')
    setIsChangingPwd(true)
    try {
      await changeMasterPassword(oldP, nextP)
      toast({ type: 'success', title: 'Master password updated', description: 'Vault encryption keys re-wrapped securely' })
    } catch (err) {
      toast({ type: 'error', title: 'Update failed', description: (err as Error).message })
    } finally {
      setIsChangingPwd(false)
    }
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-6 py-4 border-b border-border/50 flex items-center gap-3">
        <button
          onClick={() => setActivePanel('list')}
          className="md:hidden p-2 -ml-3 mr-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-all"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div>
          <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Settings className="h-5 w-5 text-primary" />
            Settings
          </h2>
          <p className="text-sm text-muted-foreground">Customize your Fortress experience</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-8">
        {/* Profile */}
        <Section title="Profile">
          <div className="flex items-center gap-4 p-4 rounded-2xl glass-panel">
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center text-white text-xl font-bold border border-white/30"
              style={{
                background: 'linear-gradient(135deg, var(--primary-hex) 0%, var(--primary-to) 100%)',
                boxShadow: 'var(--glow-primary)',
              }}
            >
              {account.displayName.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <p className="font-semibold text-foreground">{account.displayName}</p>
              <p className="text-sm text-muted-foreground">{account.email || 'Zero-Knowledge Local Vault'}</p>
              <p className="text-xs text-muted-foreground mt-1">
                Member since {new Date(account.createdAt).toLocaleDateString()}
              </p>
            </div>
          </div>
        </Section>

        {/* Appearance */}
        <Section title="Appearance">
          <div className="p-4 rounded-2xl glass-panel space-y-5">
            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">Mode</label>
              <div className="flex gap-2">
                {[
                  { value: 'dark', label: 'Dark', icon: Moon },
                  { value: 'light', label: 'Light', icon: Sun },
                  { value: 'system', label: 'System', icon: Monitor },
                ].map(({ value, label, icon: Icon }) => (
                  <button
                    key={value}
                    onClick={() => {
                      const nextTheme = value as 'dark' | 'light' | 'system'
                      setTheme(nextTheme)
                      void applySettingsUpdate({ theme: nextTheme })
                    }}
                    className={cn(
                      'flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium transition-all flex-1',
                      theme === value
                        ? 'border-primary/60 bg-primary/15 text-foreground shadow-sm'
                        : 'border-white/15 bg-white/[0.04] text-muted-foreground hover:border-white/30 hover:text-foreground'
                    )}
                  >
                    <Icon className="h-4 w-4" /> {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Expenso-style ColorOS Liquid Glass Palette Selector (18 palettes) */}
            <div className="space-y-3 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-foreground flex items-center gap-2">
                  <Palette className="h-4 w-4 text-primary" />
                  Liquid Glass Color Palette
                </label>
                <span className="text-xs text-muted-foreground">
                  {getColorThemeById(themeColor).name}
                </span>
              </div>

              <div className="relative">
                <div
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full border border-white/50 shadow-sm pointer-events-none"
                  style={{ backgroundColor: getColorThemeById(themeColor).preview }}
                />
                <select
                  value={themeColor}
                  onChange={e => {
                    const nextColor = e.target.value
                    setThemeColor(nextColor)
                    void applySettingsUpdate({ themeColor: nextColor })
                  }}
                  className="w-full h-10 pl-10 pr-9 rounded-xl bg-white/[0.06] border border-white/20 text-foreground text-xs sm:text-sm font-semibold focus:outline-none focus:border-primary transition-all cursor-pointer appearance-none backdrop-blur-xl"
                >
                  {COLOR_THEMES.map(themeOpt => (
                    <option key={themeOpt.id} value={themeOpt.id} className="bg-[#0d131f] text-white">
                      {themeOpt.name} — {themeOpt.subtitle}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-muted-foreground absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 pt-1">
                {COLOR_THEMES.map(themeOpt => {
                  const isSelected = themeColor === themeOpt.id
                  return (
                    <button
                      type="button"
                      key={themeOpt.id}
                      onClick={() => {
                        setThemeColor(themeOpt.id)
                        void applySettingsUpdate({ themeColor: themeOpt.id })
                      }}
                      className={cn(
                        'group p-2 rounded-xl border flex flex-col items-center gap-1.5 transition-all cursor-pointer',
                        isSelected
                          ? 'border-white/70 bg-white/15 shadow-md scale-[1.03]'
                          : 'border-white/10 bg-white/[0.04] hover:border-white/35'
                      )}
                      title={`${themeOpt.name}: ${themeOpt.subtitle}`}
                    >
                      <div
                        className="w-6 h-6 rounded-full shadow-sm flex items-center justify-center border border-white/40 transition-transform group-hover:scale-110"
                        style={{ background: `linear-gradient(135deg, ${themeOpt.primary}, ${themeOpt.secondary})` }}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5 text-white stroke-[3]" />}
                      </div>
                      <span className="text-[10px] font-semibold text-foreground/90 truncate w-full text-center leading-tight">
                        {themeOpt.name.split(' ')[0]}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </Section>

        {/* Security */}
        <Section title="Security (Re-authentication Required)">
          <SettingRow
            icon={<Lock className="h-4 w-4" />}
            label="Auto-lock Timeout"
            description="Lock vault after inactivity (also locks on tab hide/sleep)"
          >
            <select
              value={settings.autoLockTimeout}
              onChange={e => updateSecuritySetting({ autoLockTimeout: parseInt(e.target.value, 10) })}
              className="h-8 px-2 rounded-lg border border-border/50 bg-muted/30 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary/50"
            >
              <option value={0}>Never (idle only)</option>
              <option value={1}>1 minute</option>
              <option value={5}>5 minutes</option>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>1 hour</option>
            </select>
          </SettingRow>

          <SettingRow
            icon={<Clipboard className="h-4 w-4" />}
            label="Clipboard Clear"
            description="Clear clipboard after copying if unchanged"
          >
            <select
              value={settings.clipboardClearTimeout}
              onChange={e => updateSecuritySetting({ clipboardClearTimeout: parseInt(e.target.value, 10) })}
              className="h-8 px-2 rounded-lg border border-border/50 bg-muted/30 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary/50"
            >
              <option value={15}>15 seconds</option>
              <option value={20}>20 seconds</option>
              <option value={30}>30 seconds</option>
              <option value={60}>1 minute</option>
              <option value={0}>Never</option>
            </select>
          </SettingRow>

          <SettingToggle
            icon={<Eye className="h-4 w-4" />}
            label="Re-auth to Reveal"
            description="Require password before showing passwords"
            checked={settings.requireReauthForReveal}
            onChange={v => updateSecuritySetting({ requireReauthForReveal: v })}
          />

          <SettingToggle
            icon={<Copy className="h-4 w-4" />}
            label="Re-auth to Copy"
            description="Require password before copying sensitive secrets"
            checked={settings.requireReauthForCopy}
            onChange={v => updateSecuritySetting({ requireReauthForCopy: v })}
          />

          <SettingToggle
            icon={<Download className="h-4 w-4" />}
            label="Re-auth to Export"
            description="Require password before exporting vault"
            checked={settings.requireReauthForExport}
            onChange={v => updateSecuritySetting({ requireReauthForExport: v })}
          />
        </Section>

        {/* Change Master Password */}
        <Section title="Change Master Password">
          <form onSubmit={handleChangeMasterPassword} autoComplete="off" className="p-4 rounded-2xl glass-panel space-y-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <KeyRound className="h-4 w-4 text-primary shrink-0" />
              <span>Re-wraps your vault DEK with a new master key without exposing raw keys.</span>
            </div>
            <Input
              label="Current Master Password"
              type="password"
              value={currentPwd}
              onChange={e => setCurrentPwd(e.target.value)}
              placeholder="Enter current master password…"
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Input
                label="New Master Password"
                type="password"
                value={newPwd}
                onChange={e => setNewPwd(e.target.value)}
                placeholder="12+ characters…"
              />
              <Input
                label="Confirm New Password"
                type="password"
                value={confirmNewPwd}
                onChange={e => setConfirmNewPwd(e.target.value)}
                placeholder="Confirm new password…"
              />
            </div>
            <Button
              type="submit"
              loading={isChangingPwd}
              disabled={!currentPwd || !newPwd || !confirmNewPwd}
              size="sm"
            >
              Update Master Password
            </Button>
          </form>
        </Section>

        {/* Biometrics */}
        <Section title="Biometric Unlock">
          <div className="p-4 rounded-2xl glass-panel space-y-3">
            <div className="flex items-center gap-3">
              <Fingerprint className={cn('h-8 w-8', account.hasWebAuthn ? 'text-emerald-400' : 'text-muted-foreground')} />
              <div>
                <p className="text-sm font-medium text-foreground">
                  {account.hasWebAuthn ? 'Biometric enrolled (WebAuthn PRF)' : 'Biometric not set up'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {account.hasWebAuthn ? 'Hardware-bound key wrapping enabled' : 'Requires authenticator supporting WebAuthn PRF'}
                </p>
              </div>
            </div>

            {showBiometricPrompt ? (
              <form onSubmit={handleBiometricEnrollSubmit} autoComplete="off" className="space-y-3 pt-1">
                <Input
                  label="Confirm Master Password to Wrap Vault Key"
                  type="password"
                  value={biometricPassword}
                  onChange={e => setBiometricPassword(e.target.value)}
                  placeholder="Enter master password…"
                />
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => { setShowBiometricPrompt(false); setBiometricPassword('') }}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" loading={isEnrollingBiometric} disabled={!biometricPassword}>
                    Verify & Enroll Biometric
                  </Button>
                </div>
              </form>
            ) : (
              <button
                onClick={() => setShowBiometricPrompt(true)}
                disabled={isEnrollingBiometric || !isWebAuthnSupported()}
                className={cn(
                  'w-full flex items-center justify-center gap-2 h-9 rounded-lg text-sm font-medium transition-all',
                  account.hasWebAuthn
                    ? 'border border-destructive/50 text-destructive hover:bg-destructive/10'
                    : 'bg-primary text-primary-foreground hover:bg-primary/90',
                  'disabled:opacity-50 disabled:cursor-not-allowed'
                )}
              >
                <Fingerprint className="h-4 w-4" />
                {account.hasWebAuthn ? 'Re-enroll Biometric' : 'Set Up Biometric'}
              </button>
            )}

            {!isWebAuthnSupported() && (
              <p className="text-xs text-muted-foreground text-center">Biometric auth not available on this device</p>
            )}
          </div>
        </Section>

        {/* Generator Defaults */}
        <Section title="Password Generator Defaults">
          <div className="space-y-3">
            <SettingRow label="Default Length" icon={<Timer className="h-4 w-4" />}>
              <input
                type="number"
                min={8}
                max={128}
                value={generatorLengthDraft}
                onChange={e => setGeneratorLengthDraft(e.target.value)}
                onBlur={() => {
                  const parsed = parseInt(generatorLengthDraft, 10)
                  const clamped = Number.isFinite(parsed)
                    ? Math.min(128, Math.max(8, parsed))
                    : 20
                  setGeneratorLengthDraft(String(clamped))
                  if (clamped !== settings.defaultGeneratorLength) {
                    void applySettingsUpdate({ defaultGeneratorLength: clamped })
                  }
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur()
                  }
                }}
                className="h-8 w-20 px-2 rounded-lg border border-border/50 bg-muted/30 text-sm text-foreground text-center focus:outline-none focus:ring-1 focus:ring-primary/50"
              />
            </SettingRow>
          </div>
        </Section>

        {/* Danger Zone */}
        <Section title="Danger Zone">
          <div className="p-4 rounded-xl bg-destructive/5 border border-destructive/30 space-y-3">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-destructive/10 text-destructive shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-semibold text-foreground">Delete Account &amp; Complete Data</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Permanently wipe your Fortress account, all vault entries, settings, and encrypted logs from this device. Requires your master password and visual confirmation.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => openModal('delete-account')}
              className="w-full"
            >
              <Trash2 className="h-4 w-4" />
              Delete Fortress Account &amp; All Data
            </Button>
          </div>
        </Section>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function SettingRow({ icon, label, description, children }: {
  icon?: React.ReactNode; label: string; description?: string; children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-3 rounded-xl hover:bg-muted/20 transition-colors">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        {icon && <span className="text-muted-foreground shrink-0">{icon}</span>}
        <div>
          <p className="text-sm font-medium text-foreground">{label}</p>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function SettingToggle({ icon, label, description, checked, onChange }: {
  icon?: React.ReactNode; label: string; description?: string; checked: boolean; onChange: (v: boolean) => void
}) {
  return (
    <SettingRow icon={icon} label={label} description={description}>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 items-center rounded-full border transition-colors',
          checked ? 'bg-primary border-primary/50' : 'bg-muted border-border/50'
        )}
      >
        <span className={cn('inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform', checked ? 'translate-x-6' : 'translate-x-1')} />
      </button>
    </SettingRow>
  )
}
