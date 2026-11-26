/**
 * Vault Store — in-memory only, never persisted.
 * Stores scrubbed entry metadata with sensitive secrets sealed under an ephemeral session key.
 * Never retains raw master passwords.
 */

import { create } from 'zustand';
import Fuse from 'fuse.js';
import type { VaultEntry, VaultFilter, SortField, SortDirection } from '@/types';
import {
  createEntry,
  updateSealedEntry,
  deleteEntryFromList,
  persistVault,
  revealEntrySecrets,
} from '@/services/vault.service';
import {
  sealEntryForMemory,
  deleteSealedEntry,
  recordEncryptedActivity,
  type SealedEntrySecrets,
} from '@/crypto/session';

interface VaultState {
  entries: VaultEntry[];
  isLoaded: boolean;
  isSaving: boolean;
  selectedEntryId: string | null;
  filter: VaultFilter;
  filteredEntries: VaultEntry[];
  searchIndex: Fuse<VaultEntry> | null;
}

interface VaultActions {
  loadEntries: (entries: VaultEntry[]) => void;
  clearVault: () => void;
  addEntry: (partial: Partial<VaultEntry>) => Promise<VaultEntry>;
  importEntries: (newEntries: VaultEntry[]) => Promise<void>;
  updateEntry: (id: string, updates: Partial<VaultEntry>) => Promise<void>;
  deleteEntry: (id: string) => Promise<void>;
  toggleFavorite: (id: string) => Promise<void>;
  setSelectedEntry: (id: string | null) => void;
  setFilter: (updates: Partial<VaultFilter>) => void;
  resetFilter: () => void;
  getEntry: (id: string) => VaultEntry | undefined;
  revealSecrets: (id: string) => Promise<SealedEntrySecrets>;
  touchEntry: (id: string) => void;
}

const DEFAULT_FILTER: VaultFilter = {
  search: '',
  category: 'all',
  tag: null,
  showFavoritesOnly: false,
  sortField: 'name',
  sortDirection: 'asc',
};

function buildSearchIndex(entries: VaultEntry[]): Fuse<VaultEntry> {
  return new Fuse(entries, {
    keys: [
      { name: 'name', weight: 0.45 },
      { name: 'username', weight: 0.2 },
      { name: 'email', weight: 0.2 },
      { name: 'url', weight: 0.1 },
      { name: 'tags', weight: 0.05 },
    ],
    threshold: 0.3,
    includeScore: true,
    minMatchCharLength: 1,
  });
}

function applyFilter(entries: VaultEntry[], filter: VaultFilter, index: Fuse<VaultEntry> | null): VaultEntry[] {
  let result = [...entries];

  if (filter.search && index) {
    result = index.search(filter.search).map(r => r.item);
  }

  if (filter.category !== 'all') {
    result = result.filter(e => e.category === filter.category);
  }

  if (filter.tag) {
    result = result.filter(e => e.tags.includes(filter.tag!));
  }

  if (filter.showFavoritesOnly) {
    result = result.filter(e => e.isFavorite);
  }

  if (!filter.search) {
    result = sortEntries(result, filter.sortField, filter.sortDirection);
  }

  return result;
}

function sortEntries(entries: VaultEntry[], field: SortField, direction: SortDirection): VaultEntry[] {
  return [...entries].sort((a, b) => {
    let comparison = 0;
    switch (field) {
      case 'name':
        comparison = a.name.localeCompare(b.name);
        break;
      case 'updatedAt':
        comparison = a.updatedAt - b.updatedAt;
        break;
      case 'createdAt':
        comparison = a.createdAt - b.createdAt;
        break;
      case 'lastAccessedAt':
        comparison = a.lastAccessedAt - b.lastAccessedAt;
        break;
      case 'strength':
        comparison = a.strength.score - b.strength.score;
        break;
    }
    return direction === 'asc' ? comparison : -comparison;
  });
}

export const useVaultStore = create<VaultState & VaultActions>()((set, get) => ({
  entries: [],
  isLoaded: false,
  isSaving: false,
  selectedEntryId: null,
  filter: DEFAULT_FILTER,
  filteredEntries: [],
  searchIndex: null,

  loadEntries: (entries) => {
    const index = buildSearchIndex(entries);
    const filter = get().filter;
    set({
      entries,
      isLoaded: true,
      searchIndex: index,
      filteredEntries: applyFilter(entries, filter, index),
    });
  },

  clearVault: () => {
    set({
      entries: [],
      isLoaded: false,
      isSaving: false,
      selectedEntryId: null,
      filteredEntries: [],
      searchIndex: null,
      filter: DEFAULT_FILTER,
    });
  },

  addEntry: async (partial) => {
    const entry = createEntry(partial);
    const sealedEntry = await sealEntryForMemory(entry);
    const newEntries = [...get().entries, sealedEntry];
    const index = buildSearchIndex(newEntries);

    set(state => ({
      entries: newEntries,
      searchIndex: index,
      filteredEntries: applyFilter(newEntries, state.filter, index),
    }));

    set({ isSaving: true });
    try {
      await persistVault(newEntries);
    } finally {
      set({ isSaving: false });
    }

    await recordEncryptedActivity('entry_created', {
      entryId: sealedEntry.id,
      entryName: sealedEntry.name,
    });

    return sealedEntry;
  },

  importEntries: async (entriesToImport) => {
    const sealedImported = await Promise.all(entriesToImport.map(sealEntryForMemory));
    const merged = [...get().entries, ...sealedImported];
    const index = buildSearchIndex(merged);

    set(state => ({
      entries: merged,
      searchIndex: index,
      filteredEntries: applyFilter(merged, state.filter, index),
    }));

    set({ isSaving: true });
    try {
      await persistVault(merged);
    } finally {
      set({ isSaving: false });
    }
  },

  updateEntry: async (id, updates) => {
    const newEntries = await updateSealedEntry(get().entries, id, updates);
    const index = buildSearchIndex(newEntries);

    set(state => ({
      entries: newEntries,
      searchIndex: index,
      filteredEntries: applyFilter(newEntries, state.filter, index),
    }));

    set({ isSaving: true });
    try {
      await persistVault(newEntries);
    } finally {
      set({ isSaving: false });
    }

    const entry = newEntries.find(e => e.id === id);
    await recordEncryptedActivity('entry_updated', {
      entryId: id,
      entryName: entry?.name,
    });
  },

  deleteEntry: async (id) => {
    const entry = get().entries.find(e => e.id === id);
    const newEntries = deleteEntryFromList(get().entries, id);
    deleteSealedEntry(id);
    const index = buildSearchIndex(newEntries);

    set(state => ({
      entries: newEntries,
      searchIndex: index,
      filteredEntries: applyFilter(newEntries, state.filter, index),
      selectedEntryId: state.selectedEntryId === id ? null : state.selectedEntryId,
    }));

    set({ isSaving: true });
    try {
      await persistVault(newEntries);
    } finally {
      set({ isSaving: false });
    }

    await recordEncryptedActivity('entry_deleted', {
      entryId: id,
      entryName: entry?.name,
    });
  },

  toggleFavorite: async (id) => {
    const entry = get().entries.find(e => e.id === id);
    if (!entry) return;
    await get().updateEntry(id, { isFavorite: !entry.isFavorite });
  },

  setSelectedEntry: (id) => {
    set({ selectedEntryId: id });
    if (id) {
      get().touchEntry(id);
    }
  },

  setFilter: (updates) => {
    const filter = { ...get().filter, ...updates };
    const { entries, searchIndex } = get();
    set({ filter, filteredEntries: applyFilter(entries, filter, searchIndex) });
  },

  resetFilter: () => {
    const { entries, searchIndex } = get();
    set({ filter: DEFAULT_FILTER, filteredEntries: applyFilter(entries, DEFAULT_FILTER, searchIndex) });
  },

  getEntry: (id) => get().entries.find(e => e.id === id),

  revealSecrets: (id) => revealEntrySecrets(id),

  touchEntry: (id) => {
    const newEntries = get().entries.map(e =>
      e.id === id ? { ...e, lastAccessedAt: Date.now() } : e
    );
    set(state => ({
      entries: newEntries,
      filteredEntries: applyFilter(newEntries, state.filter, state.searchIndex),
    }));
  },
}));
