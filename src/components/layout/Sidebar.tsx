import React, { useEffect } from 'react'
import { motion } from 'framer-motion'
import {
  Shield, Key, CreditCard, User, FileText, Star,
  Plus, Lock, ChevronLeft, ChevronRight,
  BarChart3, Activity, Download, Upload, Sun, Moon
} from 'lucide-react'
import { useAuthStore } from '@/store/auth.store'
import { useUIStore } from '@/store/ui.store'
import { useVaultStore } from '@/store/vault.store'
import { cn, getInitials } from '@/utils'
import type { EntryCategory } from '@/types'

const CATEGORY_ITEMS: { category: EntryCategory | 'all'; icon: React.ReactNode; label: string }[] = [
  { category: 'all', icon: <Key className="h-4 w-4" />, label: 'All Items' },
  { category: 'login', icon: <Key className="h-4 w-4" />, label: 'Logins' },
  { category: 'card', icon: <CreditCard className="h-4 w-4" />, label: 'Cards' },
  { category: 'identity', icon: <User className="h-4 w-4" />, label: 'Identities' },
  { category: 'note', icon: <FileText className="h-4 w-4" />, label: 'Secure Notes' },
]

export function Sidebar() {
  const { account, lockVault, updateAccount } = useAuthStore()
  const { sidebarCollapsed, toggleSidebar, openModal, setActivePanel, activePanel, theme, setTheme } = useUIStore()
  const { setFilter, filter, entries } = useVaultStore()

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        openModal('add-entry')
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        lockVault()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [openModal, lockVault])

  const favoritesCount = entries.filter(e => e.isFavorite).length

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light'
    setTheme(nextTheme)
    if (account) {
      void updateAccount({ settings: { ...account.settings, theme: nextTheme } }).catch(() => {})
    }
  }

  return (
    <motion.div
      initial={false}
      animate={{ width: sidebarCollapsed ? 68 : 252 }}
      transition={{ type: 'spring', damping: 30, stiffness: 300 }}
      className="h-full glass-panel md:rounded-3xl flex flex-col shrink-0 overflow-hidden"
    >
      {/* Header */}
      <div className={cn(
        'flex items-center h-14 border-b border-white/15 px-3 shrink-0',
        sidebarCollapsed ? 'justify-center' : 'justify-between'
      )}>
        {!sidebarCollapsed && (
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-xl flex items-center justify-center border"
              style={{
                background: 'linear-gradient(135deg, var(--primary-soft) 0%, transparent 100%)',
                borderColor: 'var(--primary-border)',
                boxShadow: 'var(--glow-primary)',
              }}
            >
              <Shield className="h-4 w-4 text-primary" />
            </div>
            <span className="font-black text-foreground text-sm tracking-wider uppercase">Fortress</span>
          </div>
        )}
        <button
          onClick={toggleSidebar}
          className="p-1.5 rounded-xl text-muted-foreground hover:text-foreground hover:bg-white/10 transition-all"
        >
          {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* New Entry Button */}
      <div className={cn('p-3', sidebarCollapsed ? 'flex justify-center' : '')}>
        <button
          onClick={() => openModal('add-entry')}
          style={{
            background: 'linear-gradient(135deg, var(--primary-hex) 0%, var(--primary-to) 100%)',
            boxShadow: 'var(--glow-primary)',
          }}
          className={cn(
            'btn-shimmer flex items-center gap-2 h-9 rounded-xl text-white text-sm font-semibold border border-white/25',
            'hover:brightness-110 transition-all active:scale-[0.97]',
            sidebarCollapsed ? 'w-9 justify-center' : 'w-full px-3'
          )}
          title="New entry (Ctrl+N)"
        >
          <Plus className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && 'New Entry'}
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2 space-y-0.5 py-1">
        {!sidebarCollapsed && (
          <p className="section-header">Vault</p>
        )}

        {CATEGORY_ITEMS.map(({ category, icon, label }) => (
          <SidebarItem
            key={category}
            icon={icon}
            label={label}
            collapsed={sidebarCollapsed}
            active={activePanel === 'list' && filter.category === category && !filter.showFavoritesOnly}
            onClick={() => {
              setFilter({ category, showFavoritesOnly: false })
              setActivePanel('list')
            }}
            count={category === 'all' ? entries.length : entries.filter(e => e.category === category).length}
          />
        ))}

        <SidebarItem
          icon={<Star className="h-4 w-4" />}
          label="Favorites"
          collapsed={sidebarCollapsed}
          active={activePanel === 'list' && filter.showFavoritesOnly}
          onClick={() => {
            setFilter({ showFavoritesOnly: true, category: 'all' })
            setActivePanel('list')
          }}
          count={favoritesCount}
        />

        {!sidebarCollapsed && (
          <p className="section-header mt-4">Security</p>
        )}

        <SidebarItem
          icon={<BarChart3 className="h-4 w-4" />}
          label="Security Score"
          collapsed={sidebarCollapsed}
          active={activePanel === 'security'}
          onClick={() => setActivePanel('security')}
        />

        <SidebarItem
          icon={<Activity className="h-4 w-4" />}
          label="Activity Log"
          collapsed={sidebarCollapsed}
          active={activePanel === 'activity'}
          onClick={() => setActivePanel('activity')}
        />

        {!sidebarCollapsed && (
          <p className="section-header mt-4">Tools</p>
        )}

        <SidebarItem
          icon={<Download className="h-4 w-4" />}
          label="Export Vault"
          collapsed={sidebarCollapsed}
          onClick={() => openModal('export')}
        />

        <SidebarItem
          icon={<Upload className="h-4 w-4" />}
          label="Import Data"
          collapsed={sidebarCollapsed}
          onClick={() => openModal('import')}
        />
      </nav>

      {/* Footer — Account & Quick Controls */}
      <div className="border-t border-white/15 p-3 space-y-1.5">
        <div className={cn('flex items-center gap-2', sidebarCollapsed && 'flex-col')}>
          <button
            onClick={() => setActivePanel('settings')}
            className={cn(
              'flex items-center gap-2.5 rounded-xl p-2 flex-1 text-left min-w-0',
              'hover:bg-white/10 transition-all group',
              sidebarCollapsed && 'justify-center w-full'
            )}
          >
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 border border-white/30"
              style={{
                background: 'linear-gradient(135deg, var(--primary-hex) 0%, var(--primary-to) 100%)',
                boxShadow: 'var(--glow-primary)',
              }}
            >
              {account ? getInitials(account.displayName) : '?'}
            </div>
            {!sidebarCollapsed && (
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-foreground truncate">{account?.displayName}</div>
                <div className="text-xs text-muted-foreground truncate">{account?.email || 'Encrypted Local Vault'}</div>
              </div>
            )}
          </button>

          <button
            onClick={toggleTheme}
            className="w-8 h-8 rounded-full glass-pill flex items-center justify-center text-foreground hover:scale-105 transition-transform shrink-0"
            title={`Switch to ${theme === 'light' ? 'Dark' : 'Light'} Mode`}
          >
            {theme === 'light' ? <Sun className="h-3.5 w-3.5 text-primary" /> : <Moon className="h-3.5 w-3.5 text-slate-200" />}
          </button>
        </div>

        <button
          onClick={lockVault}
          className={cn(
            'flex items-center gap-2 px-2.5 py-2 rounded-xl w-full text-sm font-medium',
            'text-muted-foreground hover:text-foreground hover:bg-white/10 transition-all',
            sidebarCollapsed && 'justify-center'
          )}
          title="Lock vault (Ctrl+Shift+L)"
        >
          <Lock className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && 'Lock Vault'}
        </button>
      </div>
    </motion.div>
  )
}

interface SidebarItemProps {
  icon: React.ReactNode
  label: string
  collapsed: boolean
  active?: boolean
  onClick: () => void
  count?: number
}

function SidebarItem({ icon, label, collapsed, active, onClick, count }: SidebarItemProps) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'nav-item w-full',
        active && 'active',
        collapsed && 'justify-center px-2'
      )}
      title={collapsed ? label : undefined}
    >
      <span className="shrink-0">{icon}</span>
      {!collapsed && (
        <>
          <span className="flex-1 text-left">{label}</span>
          {count !== undefined && count > 0 && (
            <span className={cn(
              'text-xs px-1.5 py-0.5 rounded-full',
              active ? 'bg-white/25 text-white' : 'bg-white/10 text-muted-foreground'
            )}>
              {count}
            </span>
          )}
        </>
      )}
    </button>
  )
}
