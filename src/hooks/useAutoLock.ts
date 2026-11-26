/**
 * Hardened Auto-Lock Hook — locks the vault immediately on:
 *  - Idle timeout
 *  - Tab/window hidden (visibilitychange)
 *  - Page unload / navigation (pagehide, beforeunload)
 *  - System sleep/wake detection (wall-clock gap heartbeat)
 */

import { useEffect, useRef, useCallback } from 'react'
import { useAuthStore } from '@/store/auth.store'

const ACTIVITY_EVENTS = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'pointerdown'] as const
const HEARTBEAT_INTERVAL_MS = 5_000
const SLEEP_WAKE_GAP_MS = 20_000

export function useAutoLock() {
  const { account, isAuthenticated, lockVault } = useAuthStore()
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastActivityRef = useRef<number>(Date.now())
  const lastTickRef = useRef<number>(Date.now())

  const resetTimer = useCallback(() => {
    lastActivityRef.current = Date.now()
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }

    const timeout = account?.settings.autoLockTimeout ?? 15
    if (timeout === 0 || !isAuthenticated) return

    timerRef.current = setTimeout(() => {
      lockVault()
    }, timeout * 60 * 1000)
  }, [account?.settings.autoLockTimeout, isAuthenticated, lockVault])

  useEffect(() => {
    if (!isAuthenticated) return

    lastActivityRef.current = Date.now()
    lastTickRef.current = Date.now()

    ACTIVITY_EVENTS.forEach(event => {
      window.addEventListener(event, resetTimer, { passive: true })
    })
    resetTimer()

    const handleVisibilityChange = () => {
      if (document.hidden) {
        lockVault()
      }
    }

    const handlePageExit = () => {
      lockVault()
    }

    // Detect system sleep/suspend or throttled background timers
    const heartbeat = setInterval(() => {
      const now = Date.now()
      const tickDelta = now - lastTickRef.current
      lastTickRef.current = now

      if (tickDelta > SLEEP_WAKE_GAP_MS) {
        lockVault()
        return
      }

      const timeout = account?.settings.autoLockTimeout ?? 15
      if (timeout > 0 && now - lastActivityRef.current >= timeout * 60 * 1000) {
        lockVault()
      }
    }, HEARTBEAT_INTERVAL_MS)

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pagehide', handlePageExit)
    window.addEventListener('beforeunload', handlePageExit)

    return () => {
      ACTIVITY_EVENTS.forEach(event => window.removeEventListener(event, resetTimer))
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('pagehide', handlePageExit)
      window.removeEventListener('beforeunload', handlePageExit)
      clearInterval(heartbeat)
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [isAuthenticated, resetTimer, lockVault, account?.settings.autoLockTimeout])
}
