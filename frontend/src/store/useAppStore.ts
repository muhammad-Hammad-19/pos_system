import { create } from 'zustand';
import type {
  AuthSession,
  CompanyProfileInput,
  LanguageSettingsInput,
  LoginInput,
  NavGroupId,
  OwnerSetupInput,
  UnitSettings,
  UnitSettingsInput,
  WorkspaceSettings,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import i18n, { applyDocumentLanguage } from '@/lib/i18n';
import { checkLocalFontAvailability, type FontAvailabilityReport } from '@/lib/fonts';
import { createRequestId } from '@/lib/utils';
import { onSessionExpired } from '@/services/apiClient';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface AppState {
  initialized: boolean;
  initializing: boolean;
  storageBackend: 'sqlite' | 'indexeddb' | 'memory-fallback';
  /** Set when the local backend could not be reached or failed to start; the app shows a blocking notice. */
  bootstrapError: string | null;
  requiresOwnerSetup: boolean;
  settings: WorkspaceSettings | null;
  unitSettings: UnitSettings | null;
  session: AuthSession | null;
  fontReport: FontAvailabilityReport | null;
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  expandedGroup: NavGroupId | null;
  hasUnsavedDraft: boolean;
  toast: ToastMessage | null;
  bootstrap: () => Promise<void>;
  refreshFonts: () => Promise<void>;
  setupOwner: (
    input: OwnerSetupInput,
  ) => Promise<{ ok: true } | { ok: false; message: string; fieldErrors?: Record<string, string> }>;
  login: (input: LoginInput) => Promise<{ ok: true } | { ok: false; message: string }>;
  /** Drops the local session after the backend revoked or expired it. */
  endSession: (messageKey?: string) => void;
  logout: () => Promise<void>;
  saveLanguageSettings: (
    input: LanguageSettingsInput,
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
  saveCompanyProfile: (
    input: CompanyProfileInput,
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
  saveUnitSettings: (
    input: UnitSettingsInput,
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebarCollapsed: () => void;
  setMobileNavOpen: (open: boolean) => void;
  toggleNavGroup: (groupId: NavGroupId) => void;
  setExpandedGroup: (groupId: NavGroupId | null) => void;
  setUnsavedDraft: (dirty: boolean) => void;
  showToast: (text: string, tone?: ToastMessage['tone']) => void;
  clearToast: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  initializing: false,
  storageBackend: 'sqlite',
  bootstrapError: null,
  requiresOwnerSetup: false,
  settings: null,
  unitSettings: null,
  session: null,
  fontReport: null,
  sidebarCollapsed: false,
  mobileNavOpen: false,
  expandedGroup: null,
  hasUnsavedDraft: false,
  toast: null,

  bootstrap: async () => {
    if (get().initializing) return;
    set({ initializing: true });
    const result = await erpService.getBootstrapState();
    if (result.ok) {
      applyDocumentLanguage(result.data.settings.language);
      set({
        initialized: true,
        initializing: false,
        settings: result.data.settings,
        unitSettings: result.data.unitSettings,
        session: result.data.session,
        storageBackend: result.data.storageBackend,
        requiresOwnerSetup: result.data.requiresOwnerSetup,
        bootstrapError: null,
        hasUnsavedDraft: false,
      });
    } else {
      // No fallback data source exists: surface the failure instead of rendering an empty workspace.
      set({
        initialized: true,
        initializing: false,
        session: null,
        bootstrapError: result.error.message,
      });
    }
    const fontReport = await checkLocalFontAvailability();
    set({ fontReport });
  },

  refreshFonts: async () => {
    const fontReport = await checkLocalFontAvailability();
    set({ fontReport });
  },

  setupOwner: async (input) => {
    const result = await erpService.setupOwner(input, { requestId: createRequestId() });
    if (!result.ok) {
      return {
        ok: false,
        message: result.error.message,
        fieldErrors: result.error.fieldErrors,
      };
    }
    set({ requiresOwnerSetup: false });
    return { ok: true };
  },

  login: async (input) => {
    const result = await erpService.login(input, { requestId: createRequestId() });
    if (!result.ok) {
      return { ok: false, message: result.error.message };
    }
    // Settings and unit configuration are read again now that the session can see them.
    const refreshed = await erpService.getBootstrapState();
    if (refreshed.ok) {
      applyDocumentLanguage(refreshed.data.settings.language);
      set({
        settings: refreshed.data.settings,
        unitSettings: refreshed.data.unitSettings,
        requiresOwnerSetup: refreshed.data.requiresOwnerSetup,
      });
    }
    set({ session: result.data, mobileNavOpen: false, hasUnsavedDraft: false });
    if (result.data.isProtectedOwner) {
      // The backend keeps at most one automatic backup per business date and honours the preference.
      void erpService.createBackupSnapshot('Automatic');
    }
    return { ok: true };
  },

  endSession: (messageKey) => {
    if (!get().session) return;
    set({ session: null, mobileNavOpen: false, expandedGroup: null, hasUnsavedDraft: false });
    get().showToast(i18n.t(messageKey ?? 'auth.sessionExpired'), 'error');
  },

  logout: async () => {
    await erpService.logout({ requestId: createRequestId() });
    set({ session: null, mobileNavOpen: false, expandedGroup: null, hasUnsavedDraft: false });
  },

  saveLanguageSettings: async (input) => {
    const result = await erpService.updateLanguageSettings(input, {
      requestId: createRequestId(),
    });
    if (!result.ok) {
      return { ok: false, message: result.error.message };
    }
    applyDocumentLanguage(result.data.language);
    set({ settings: result.data });
    const fontReport = await checkLocalFontAvailability();
    set({ fontReport });
    return { ok: true };
  },

  saveCompanyProfile: async (input) => {
    const result = await erpService.updateCompanyProfile(input, {
      requestId: createRequestId(),
    });
    if (!result.ok) {
      return { ok: false, message: result.error.message };
    }
    set({ settings: result.data });
    return { ok: true };
  },

  saveUnitSettings: async (input) => {
    const result = await erpService.updateUnitSettings(input, {
      requestId: createRequestId(),
    });
    if (!result.ok) {
      return { ok: false, message: result.error.message };
    }
    set({ unitSettings: result.data });
    return { ok: true };
  },

  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  toggleSidebarCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
  toggleNavGroup: (groupId) =>
    set((s) => ({ expandedGroup: s.expandedGroup === groupId ? null : groupId })),
  setExpandedGroup: (groupId) => set({ expandedGroup: groupId }),
  setUnsavedDraft: (dirty) => set({ hasUnsavedDraft: dirty }),

  showToast: (text, tone = 'info') => {
    if (toastTimer) clearTimeout(toastTimer);
    const id = createRequestId();
    set({ toast: { id, text, tone } });
    toastTimer = setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, 3400);
  },

  clearToast: () => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: null });
  },
}));

// The backend is the authority on session validity: when it rejects the token the UI signs out.
onSessionExpired((messageKey) => {
  useAppStore.getState().endSession(messageKey);
});
