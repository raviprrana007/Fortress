import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { constantTimeEqual, wipeBuffer } from '@/crypto/vault'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDate(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '—'
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(timestamp))
}

export function formatRelativeTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '—'
  const diff = Date.now() - timestamp
  const seconds = Math.floor(diff / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (days > 30) return formatDate(timestamp)
  if (days > 0) return `${days}d ago`
  if (hours > 0) return `${hours}h ago`
  if (minutes > 0) return `${minutes}m ago`
  return 'just now'
}

/**
 * Strictly validate external URLs to allow only http: and https: protocols.
 * Neutralizes javascript:, data:, vbscript:, file:, and other injection vectors.
 */
export function sanitizeSafeUrl(url: string): string | null {
  const trimmed = url.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    return parsed.href
  } catch {
    return null
  }
}

export function getDomainFromUrl(url: string): string {
  const safe = sanitizeSafeUrl(url)
  if (!safe) return ''
  try {
    return new URL(safe).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * Zero-knowledge privacy: do not leak vault hostnames to third-party favicon APIs.
 */
export function getFaviconUrl(_url: string): string {
  return ''
}

// ─── Clipboard Hygiene ────────────────────────────────────────────────────────

let clipboardTimer: ReturnType<typeof setTimeout> | null = null
let copiedDigest: Uint8Array | null = null
let copyGeneration = 0

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(value)
  try {
    const digest = await crypto.subtle.digest('SHA-256', encoded)
    return new Uint8Array(digest)
  } finally {
    wipeBuffer(encoded)
  }
}

export async function clearClipboardIfOwned(): Promise<void> {
  copyGeneration++
  if (clipboardTimer) {
    clearTimeout(clipboardTimer)
    clipboardTimer = null
  }
  const expectedDigest = copiedDigest
  if (!expectedDigest) return

  let currentDigest: Uint8Array | null = null
  try {
    if (typeof navigator.clipboard?.readText === 'function') {
      const current = await navigator.clipboard.readText()
      currentDigest = await sha256Bytes(current)
      if (constantTimeEqual(currentDigest, expectedDigest)) {
        await navigator.clipboard.writeText('')
      }
    }
  } catch {
    // Clipboard read may be denied when window lacks focus; do not clobber unknown content
  } finally {
    wipeBuffer(currentDigest, expectedDigest)
    if (copiedDigest === expectedDigest) {
      copiedDigest = null
    }
  }
}

export function copyToClipboard(text: string, clearAfterMs = 30000): void {
  const gen = ++copyGeneration
  if (clipboardTimer) {
    clearTimeout(clipboardTimer)
    clipboardTimer = null
  }
  if (copiedDigest) {
    wipeBuffer(copiedDigest)
    copiedDigest = null
  }

  navigator.clipboard.writeText(text).then(async () => {
    if (clearAfterMs > 0 && gen === copyGeneration) {
      const digest = await sha256Bytes(text)
      if (gen !== copyGeneration) {
        wipeBuffer(digest)
        return
      }
      copiedDigest = digest
      clipboardTimer = setTimeout(() => {
        void clearClipboardIfOwned()
      }, clearAfterMs)
    }
  }).catch(() => {})
}

export function truncate(str: string, maxLength: number): string {
  if (str.length <= maxLength) return str
  return str.slice(0, maxLength) + '…'
}

export function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(n => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

export function getCategoryIcon(category: string): string {
  const icons: Record<string, string> = {
    login: '🔑',
    card: '💳',
    identity: '🪪',
    note: '📝',
    'ssh-key': '🔐',
    'api-key': '⚙️',
    bank: '🏦',
    crypto: '₿',
    other: '📦',
  }
  return icons[category] || '📦'
}

export function getStrengthColor(score: number): string {
  const colors = [
    'bg-red-500',
    'bg-orange-500',
    'bg-yellow-500',
    'bg-green-500',
    'bg-emerald-500',
  ]
  return colors[score] || colors[0]
}

export function getStrengthTextColor(score: number): string {
  const colors = [
    'text-red-400',
    'text-orange-400',
    'text-yellow-400',
    'text-green-400',
    'text-emerald-400',
  ]
  return colors[score] || colors[0]
}
