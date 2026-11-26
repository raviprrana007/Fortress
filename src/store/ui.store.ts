/**
 * UI Store — modal system, toast notifications, command palette,
 * dynamic ColorOS Liquid Glass theme & color engine.
 */

import { create } from 'zustand';
import type { ModalState, ModalType, ToastMessage } from '@/types';
import { getColorThemeById } from '@/constants/themes';

interface UIState {
  modal: ModalState | null;
  toasts: ToastMessage[];
  commandPaletteOpen: boolean;
  sidebarCollapsed: boolean;
  isReauthPending: boolean;
  reauthCallback: (() => void) | null;
  theme: 'dark' | 'light' | 'system';
  themeColor: string;
  viewMode: 'list' | 'grid';
  activePanel: 'list' | 'detail' | 'generator' | 'security' | 'settings' | 'activity';
}

interface UIActions {
  openModal: (type: ModalType, props?: Record<string, unknown>) => void;
  closeModal: () => void;
  toast: (msg: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  openCommandPalette: () => void;
  closeCommandPalette: () => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (v: boolean) => void;
  requestReauth: (callback: () => void) => void;
  resolveReauth: () => void;
  cancelReauth: () => void;
  setTheme: (theme: 'dark' | 'light' | 'system') => void;
  setThemeColor: (colorId: string) => void;
  setViewMode: (viewMode: 'list' | 'grid') => void;
  setActivePanel: (panel: UIState['activePanel']) => void;
  resetUI: () => void;
}

function applyThemeColorVars(colorId: string): string {
  const cfg = getColorThemeById(colorId);
  const root = document.documentElement;
  root.style.setProperty('--primary-hex', cfg.primary);
  root.style.setProperty('--primary-to', cfg.secondary);
  root.style.setProperty('--accent-hex', cfg.accent);
  root.style.setProperty('--primary-soft', cfg.soft);
  root.style.setProperty('--primary-border', cfg.border);
  root.style.setProperty('--glow-primary', `0 8px 24px -2px ${cfg.glow}`);
  root.style.setProperty('--selection', cfg.glow);
  root.style.setProperty('--primary', cfg.hsl);
  root.style.setProperty('--ring', cfg.hsl);
  return cfg.id;
}

export const useUIStore = create<UIState & UIActions>()((set, get) => ({
  modal: null,
  toasts: [],
  commandPaletteOpen: false,
  sidebarCollapsed: false,
  isReauthPending: false,
  reauthCallback: null,
  theme: 'dark',
  themeColor: 'sunset_coral',
  viewMode: 'list',
  activePanel: 'list',

  openModal: (type, props) => set({ modal: { type, props } }),
  closeModal: () => set({ modal: null }),

  toast: (msg) => {
    const id = crypto.randomUUID();
    const toast: ToastMessage = { id, duration: 4000, ...msg };
    set(state => ({ toasts: [...state.toasts, toast] }));
    setTimeout(() => get().dismissToast(id), toast.duration || 4000);
  },

  dismissToast: (id) => set(state => ({
    toasts: state.toasts.filter(t => t.id !== id),
  })),

  openCommandPalette: () => set({ commandPaletteOpen: true }),
  closeCommandPalette: () => set({ commandPaletteOpen: false }),

  toggleSidebar: () => set(state => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),

  requestReauth: (callback) => set({
    isReauthPending: true,
    reauthCallback: callback,
    modal: { type: 'reauth' },
  }),

  resolveReauth: () => {
    const { reauthCallback } = get();
    set({ isReauthPending: false, reauthCallback: null, modal: null });
    reauthCallback?.();
  },

  cancelReauth: () => set({
    isReauthPending: false,
    reauthCallback: null,
    modal: null,
  }),

  setTheme: (theme) => {
    set({ theme });
    const root = document.documentElement;
    let isDark = theme === 'dark';
    if (theme === 'system') {
      isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    root.classList.toggle('dark', isDark);
    root.classList.toggle('light', !isDark);
    localStorage.setItem('fortress-theme', theme);
  },

  setThemeColor: (colorId) => {
    const appliedId = applyThemeColorVars(colorId);
    set({ themeColor: appliedId });
    localStorage.setItem('fortress-theme-color', appliedId);
  },

  setViewMode: (viewMode) => {
    const valid = viewMode === 'grid' ? 'grid' : 'list';
    set({ viewMode: valid });
    localStorage.setItem('fortress-view-mode', valid);
  },

  setActivePanel: (panel) => set({ activePanel: panel }),

  resetUI: () => set({
    modal: null,
    toasts: [],
    commandPaletteOpen: false,
    isReauthPending: false,
    reauthCallback: null,
    activePanel: 'list',
  }),
}));
