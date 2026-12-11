import { create } from 'zustand';
import type { QueueCounts } from '@/lib/offline/queue';

interface OfflineUiState {
  isOnline: boolean;
  isSyncing: boolean;
  lastSyncAt: number | null;
  lastError: string | null;
  counts: QueueCounts;
  setOnline: (online: boolean) => void;
  setSyncing: (syncing: boolean) => void;
  setLastSyncAt: (ts: number) => void;
  setLastError: (err: string | null) => void;
  setCounts: (counts: QueueCounts) => void;
}

export const useOfflineStore = create<OfflineUiState>((set) => ({
  isOnline: true,
  isSyncing: false,
  lastSyncAt: null,
  lastError: null,
  counts: {
    pending: 0,
    syncing: 0,
    failed: 0,
    conflict: 0,
    totalActive: 0,
  },
  setOnline: (isOnline) => set({ isOnline }),
  setSyncing: (isSyncing) => set({ isSyncing }),
  setLastSyncAt: (lastSyncAt) => set({ lastSyncAt }),
  setLastError: (lastError) => set({ lastError }),
  setCounts: (counts) => set({ counts }),
}));
