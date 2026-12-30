import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface WorkspaceItem {
  id: string;
  name: string;
  description?: string | null;
  isDefault?: boolean;
}

export interface EnvVarItem {
  id?: string;
  key: string;
  value: string;
  isSecret?: boolean;
  enabled?: boolean;
}

export interface EnvironmentItem {
  id: string;
  workspaceId: string;
  name: string;
  isProduction: boolean;
  isDefault: boolean;
  variables: EnvVarItem[];
}

export interface AppSettings {
  prodProtection: boolean;
  requireConfirmation: boolean;
  blockDestructive: boolean;
  allowSelfSignedSsl: boolean;
  defaultTimeoutMs: number;
  maskSecretsInReports: boolean;
  theme: 'dark' | 'light';
}

interface AppStoreState {
  activeWorkspaceId: string;
  workspaces: WorkspaceItem[];
  activeEnvironmentId: string | null;
  environments: EnvironmentItem[];
  settings: AppSettings;

  // Global Modals & Refresh Tickers
  commandPaletteOpen: boolean;
  importModalOpen: boolean;
  importModalTargetCollectionId: string | null;
  collectionsRefreshTick: number;
  mobileSidebarOpen: boolean;

  // Actions
  setActiveWorkspaceId: (id: string) => void;
  setActiveEnvironmentId: (id: string | null) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  toggleMobileSidebar: () => void;
  openImportModal: (targetCollectionId?: string | null) => void;
  closeImportModal: () => void;
  triggerCollectionsRefresh: () => void;

  // Async Syncers
  fetchWorkspaces: () => Promise<void>;
  createWorkspace: (name: string, description?: string) => Promise<WorkspaceItem | null>;
  fetchEnvironments: (workspaceIdOverride?: string) => Promise<void>;
  getActiveEnvironment: () => EnvironmentItem | null;
  getActiveVariablesMap: () => Record<string, string>;
}

const DEFAULT_SETTINGS: AppSettings = {
  prodProtection: true,
  requireConfirmation: true,
  blockDestructive: false,
  allowSelfSignedSsl: false,
  defaultTimeoutMs: 30000,
  maskSecretsInReports: true,
  theme: 'dark',
};

export const useAppStore = create<AppStoreState>()(
  persist(
    (set, get) => ({
      activeWorkspaceId: 'default-workspace-id',
      workspaces: [{ id: 'default-workspace-id', name: 'Main Workspace', isDefault: true }],
      activeEnvironmentId: null,
      environments: [],
      settings: DEFAULT_SETTINGS,

      commandPaletteOpen: false,
      importModalOpen: false,
      importModalTargetCollectionId: null,
      collectionsRefreshTick: 0,
      mobileSidebarOpen: false,

      setActiveWorkspaceId: (id) => {
        set({ activeWorkspaceId: id, activeEnvironmentId: null });
        get().fetchEnvironments(id);
      },

      // '' records a deliberate "no environment", so a reload does not pick one.
      setActiveEnvironmentId: (id) => set({ activeEnvironmentId: id || '' }),

      updateSettings: (partial) =>
        set((state) => ({
          settings: { ...state.settings, ...partial },
        })),

      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      setMobileSidebarOpen: (open) => set({ mobileSidebarOpen: open }),
      toggleMobileSidebar: () => set((state) => ({ mobileSidebarOpen: !state.mobileSidebarOpen })),

      openImportModal: (targetCollectionId = null) =>
        set({
          importModalOpen: true,
          importModalTargetCollectionId: targetCollectionId ?? null,
        }),

      closeImportModal: () =>
        set({
          importModalOpen: false,
          importModalTargetCollectionId: null,
        }),

      triggerCollectionsRefresh: () =>
        set((state) => ({ collectionsRefreshTick: state.collectionsRefreshTick + 1 })),

      fetchWorkspaces: async () => {
        try {
          const res = await fetch('/api/workspaces');
          if (!res.ok) return;
          const data = await res.json();
          if (Array.isArray(data) && data.length > 0) {
            const currentId = get().activeWorkspaceId;
            const validId = data.some((w: WorkspaceItem) => w.id === currentId)
              ? currentId
              : data[0].id;
            set({ workspaces: data, activeWorkspaceId: validId });
          }
        } catch {
          // Ignore transient offline error
        }
      },

      createWorkspace: async (name: string, description?: string) => {
        try {
          const res = await fetch('/api/workspaces', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, description }),
          });
          if (!res.ok) return null;
          const created = await res.json();
          await get().fetchWorkspaces();
          set({ activeWorkspaceId: created.id, activeEnvironmentId: null });
          await get().fetchEnvironments(created.id);
          return created;
        } catch {
          return null;
        }
      },

      fetchEnvironments: async (workspaceIdOverride?: string) => {
        const wsId = workspaceIdOverride || get().activeWorkspaceId || 'default-workspace-id';
        try {
          const res = await fetch(`/api/environments?workspaceId=${encodeURIComponent(wsId)}`);
          if (!res.ok) return;
          const data = await res.json();
          if (Array.isArray(data)) {
            const currentEnvId = get().activeEnvironmentId;
            let resolvedEnvId = currentEnvId;
            if (resolvedEnvId !== '' && !data.some((e: EnvironmentItem) => e.id === resolvedEnvId)) {
              // Production is only ever activated by the user or as the workspace default.
              const def = data.find((e: EnvironmentItem) => e.isDefault) || data.find((e: EnvironmentItem) => !e.isProduction);
              resolvedEnvId = def ? def.id : null;
            }
            set({ environments: data, activeEnvironmentId: resolvedEnvId });
          }
        } catch {
          // Ignore transient offline error
        }
      },

      getActiveEnvironment: () => {
        const { environments, activeEnvironmentId } = get();
        if (!activeEnvironmentId) return null;
        return environments.find((e) => e.id === activeEnvironmentId) || null;
      },

      getActiveVariablesMap: () => {
        const env = get().getActiveEnvironment();
        if (!env || !Array.isArray(env.variables)) return {};
        const map: Record<string, string> = {};
        env.variables.forEach((v) => {
          if (v.enabled !== false && v.key) {
            map[v.key] = v.value ?? '';
          }
        });
        return map;
      },
    }),
    {
      name: 'apiforge-app-store-v2',
      partialize: (state) => ({
        activeWorkspaceId: state.activeWorkspaceId,
        activeEnvironmentId: state.activeEnvironmentId,
        settings: state.settings,
      }),
    }
  )
);

