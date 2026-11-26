import React from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sidebar } from '@/components/layout/Sidebar'
import { EntryList } from '@/components/vault/EntryList'
import { EntryDetail } from '@/components/vault/EntryDetail'
import { SecurityDashboard } from '@/components/security/SecurityDashboard'
import { ActivityLogPanel } from '@/components/security/ActivityLog'
import { SettingsPanel } from '@/components/settings/SettingsPanel'
import { useUIStore } from '@/store/ui.store'
import { useAutoLock } from '@/hooks/useAutoLock'
import { cn } from '@/utils'

export function VaultPage() {
  const { activePanel, sidebarCollapsed, setSidebarCollapsed } = useUIStore()

  useAutoLock()

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg)] relative p-0 md:p-3 md:gap-3 transition-colors duration-200">
      {/* Expenso ColorOS 17 Extreme Liquid Glass Ambient Refractive Orbs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10" aria-hidden="true">
        <div
          className="ambient-orb-1 absolute -top-28 -right-24 w-[520px] h-[520px] rounded-full blur-[115px] opacity-85"
          style={{
            background: 'radial-gradient(circle, var(--primary-border) 0%, var(--primary-soft) 45%, transparent 72%)',
          }}
        />
        <div
          className="ambient-orb-2 absolute top-1/3 -left-32 w-[460px] h-[460px] rounded-full blur-[110px] opacity-80"
          style={{
            background: 'radial-gradient(circle, var(--primary-soft) 0%, transparent 72%)',
          }}
        />
        <div
          className="ambient-orb-1 absolute -bottom-28 right-10 w-[520px] h-[520px] rounded-full blur-[120px] opacity-80"
          style={{
            background: 'radial-gradient(circle, var(--primary-border) 0%, transparent 72%)',
          }}
        />
      </div>

      {/* Floating Glass Sidebar */}
      <div className={cn(
        'absolute inset-y-0 left-0 z-50 md:relative md:flex shrink-0 transition-transform duration-300',
        sidebarCollapsed ? '-translate-x-full md:translate-x-0' : 'translate-x-0'
      )}>
        <Sidebar />
      </div>

      {/* Mobile backdrop for sidebar */}
      {!sidebarCollapsed && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-md z-40 md:hidden"
          onClick={() => setSidebarCollapsed(true)}
        />
      )}

      {/* Floating Glass Workspace */}
      <div className="flex flex-1 overflow-hidden min-w-0 md:gap-3">
        {/* Entry list */}
        <AnimatePresence>
          {(activePanel === 'list' || activePanel === 'detail') && (
            <motion.div
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
              transition={{ duration: 0.15 }}
              className={cn(
                'w-full md:w-[300px] shrink-0 overflow-hidden glass-panel md:rounded-3xl',
                activePanel === 'detail' ? 'hidden md:block' : 'block'
              )}
            >
              <EntryList />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main content area */}
        <div className={cn(
          'flex-1 overflow-hidden min-w-0 glass-panel md:rounded-3xl',
          activePanel === 'list' ? 'hidden md:block' : 'block'
        )}>
          <AnimatePresence mode="wait">
            {activePanel === 'detail' && (
              <motion.div key="detail" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="h-full overflow-auto">
                <EntryDetail />
              </motion.div>
            )}
            {activePanel === 'list' && (
              <motion.div key="list-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="h-full">
                <EntryDetailPlaceholder />
              </motion.div>
            )}
            {activePanel === 'security' && (
              <motion.div key="security" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="h-full overflow-auto">
                <SecurityDashboard />
              </motion.div>
            )}
            {activePanel === 'activity' && (
              <motion.div key="activity" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="h-full overflow-auto">
                <ActivityLogPanel />
              </motion.div>
            )}
            {activePanel === 'settings' && (
              <motion.div key="settings" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="h-full overflow-auto">
                <SettingsPanel />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  )
}

function EntryDetailPlaceholder() {
  return (
    <div className="h-full flex items-center justify-center p-6">
      <div className="text-center glass-pill rounded-3xl px-10 py-10 max-w-sm">
        <div
          className="w-20 h-20 rounded-3xl flex items-center justify-center mx-auto mb-4 border border-white/25"
          style={{
            background: 'linear-gradient(135deg, var(--primary-soft) 0%, transparent 100%)',
            borderColor: 'var(--primary-border)',
            boxShadow: 'var(--glow-primary)',
          }}
        >
          <span className="text-4xl">🔐</span>
        </div>
        <p className="text-foreground font-semibold text-sm">Select an entry to view details</p>
        <p className="text-xs text-muted-foreground mt-1.5">Press Ctrl+K to search or Ctrl+N to add</p>
      </div>
    </div>
  )
}
