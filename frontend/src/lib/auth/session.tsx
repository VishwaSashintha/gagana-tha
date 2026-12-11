'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../api/client';
import { setCsrfToken } from '../api/csrf';
import { ApiError, subscribeApiEvents } from '../api/errors';

export interface SessionUser {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  roleId: string;
  role: { id: string; name: string };
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt?: string;
  locale: string;
  createdAt?: string;
}

export interface ClientAuthSettings {
  idleTimeoutMinutes: number;
  offlineMaxHours: number;
}

export interface AuthPayload {
  user: SessionUser;
  permissions: string[];
  csrfToken?: string;
  settings?: Partial<ClientAuthSettings>;
}

interface OfflineAuthSnapshot {
  user: SessionUser;
  permissions: string[];
  settings: ClientAuthSettings;
  lastAuthAt: number;
}

export interface SessionContextValue {
  user: SessionUser | null;
  permissions: string[];
  settings: ClientAuthSettings;
  lastAuthAt: number | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isOfflineExpired: boolean;
  login: (email: string, password: string) => Promise<AuthPayload>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  updateUser: (patch: Partial<SessionUser>) => void;
}

const OFFLINE_AUTH_STORAGE_KEY = 'gt_offline_auth_v1';

const DEFAULT_SETTINGS: ClientAuthSettings = {
  idleTimeoutMinutes:
    Number(process.env.NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES) || 30,
  offlineMaxHours:
    Number(process.env.NEXT_PUBLIC_OFFLINE_MAX_HOURS) || 72,
};

const SessionContext = createContext<SessionContextValue | null>(null);

function readOfflineSnapshot(): OfflineAuthSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineAuthSnapshot;
    if (!parsed?.user?.id || !Array.isArray(parsed.permissions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeOfflineSnapshot(snapshot: OfflineAuthSnapshot | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!snapshot) {
      window.localStorage.removeItem(OFFLINE_AUTH_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        OFFLINE_AUTH_STORAGE_KEY,
        JSON.stringify(snapshot),
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

export interface SessionProviderProps {
  children: React.ReactNode;
  initialSession?: AuthPayload | null;
}

export function SessionProvider({
  children,
  initialSession,
}: SessionProviderProps) {
  const [user, setUser] = useState<SessionUser | null>(
    initialSession?.user ?? null,
  );
  const [permissions, setPermissions] = useState<string[]>(
    initialSession?.permissions ?? [],
  );
  const [settings, setSettings] = useState<ClientAuthSettings>({
    idleTimeoutMinutes:
      initialSession?.settings?.idleTimeoutMinutes ??
      DEFAULT_SETTINGS.idleTimeoutMinutes,
    offlineMaxHours:
      initialSession?.settings?.offlineMaxHours ??
      DEFAULT_SETTINGS.offlineMaxHours,
  });
  const [lastAuthAt, setLastAuthAt] = useState<number | null>(
    initialSession ? Date.now() : null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(!initialSession);
  const [isOfflineExpired, setIsOfflineExpired] = useState(false);

  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityResetRef = useRef<number>(0);

  const applyAuthenticatedState = useCallback((payload: AuthPayload) => {
    const mergedSettings: ClientAuthSettings = {
      idleTimeoutMinutes:
        payload.settings?.idleTimeoutMinutes ??
        DEFAULT_SETTINGS.idleTimeoutMinutes,
      offlineMaxHours:
        payload.settings?.offlineMaxHours ?? DEFAULT_SETTINGS.offlineMaxHours,
    };
    const now = Date.now();
    if (payload.csrfToken) {
      setCsrfToken(payload.csrfToken);
    }
    setUser(payload.user);
    setPermissions(payload.permissions);
    setSettings(mergedSettings);
    setLastAuthAt(now);
    setIsOfflineExpired(false);
    writeOfflineSnapshot({
      user: payload.user,
      permissions: payload.permissions,
      settings: mergedSettings,
      lastAuthAt: now,
    });
  }, []);

  const clearAuthenticatedState = useCallback(() => {
    setCsrfToken(null);
    setUser(null);
    setPermissions([]);
    setLastAuthAt(null);
    writeOfflineSnapshot(null);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const me = await api.get<AuthPayload>('/auth/me', undefined, {
        skipGlobalEvents: true,
      });
      applyAuthenticatedState(me);
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        const snapshot = readOfflineSnapshot();
        if (snapshot) {
          const ageHours = (Date.now() - snapshot.lastAuthAt) / 3_600_000;
          setUser(snapshot.user);
          setPermissions(snapshot.permissions);
          setSettings(snapshot.settings);
          setLastAuthAt(snapshot.lastAuthAt);
          setIsOfflineExpired(ageHours > snapshot.settings.offlineMaxHours);
          return;
        }
      }
      clearAuthenticatedState();
    } finally {
      setIsLoading(false);
    }
  }, [applyAuthenticatedState, clearAuthenticatedState]);

  useEffect(() => {
    if (initialSession) {
      if (initialSession.csrfToken) {
        setCsrfToken(initialSession.csrfToken);
      }
      setIsLoading(false);
      return;
    }
    void refreshSession();
  }, [initialSession, refreshSession]);

  const login = useCallback(
    async (email: string, password: string): Promise<AuthPayload> => {
      const payload = await api.post<AuthPayload>(
        '/auth/login',
        { email, password },
        { skipRefresh: true, skipGlobalEvents: true },
      );
      applyAuthenticatedState(payload);
      setIsLoading(false);
      return payload;
    },
    [applyAuthenticatedState],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', undefined, {
        skipRefresh: true,
        skipGlobalEvents: true,
      });
    } catch {
      // Clear client state even if offline or cookie already expired
    } finally {
      clearAuthenticatedState();
    }
  }, [clearAuthenticatedState]);

  const updateUser = useCallback((patch: Partial<SessionUser>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...patch };
      const snapshot = readOfflineSnapshot();
      if (snapshot) {
        writeOfflineSnapshot({ ...snapshot, user: updated });
      }
      return updated;
    });
  }, []);

  // Global unauthenticated redirect handling
  useEffect(() => {
    return subscribeApiEvents(({ type }) => {
      if (type !== 'unauthenticated') return;
      clearAuthenticatedState();
      if (
        typeof window !== 'undefined' &&
        !window.location.pathname.startsWith('/login')
      ) {
        const nextPath = `${window.location.pathname}${window.location.search}`;
        window.location.assign(`/login?next=${encodeURIComponent(nextPath)}`);
      }
    });
  }, [clearAuthenticatedState]);

  // Idle-timeout auto-logout timer (paused when offline)
  useEffect(() => {
    if (!user) {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    const timeoutMs = Math.max(1, settings.idleTimeoutMinutes) * 60_000;

    const scheduleLogout = () => {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = setTimeout(() => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          scheduleLogout();
          return;
        }
        void logout();
      }, timeoutMs);
    };

    const handleActivity = () => {
      const now = Date.now();
      if (now - lastActivityResetRef.current < 5_000) return;
      lastActivityResetRef.current = now;
      scheduleLogout();
    };

    scheduleLogout();

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'mousedown',
      'touchstart',
      'scroll',
    ];
    for (const evt of events) {
      window.addEventListener(evt, handleActivity, { passive: true });
    }

    return () => {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      for (const evt of events) {
        window.removeEventListener(evt, handleActivity);
      }
    };
  }, [user, settings.idleTimeoutMinutes, logout]);

  const value = useMemo<SessionContextValue>(
    () => ({
      user,
      permissions,
      settings,
      lastAuthAt,
      isLoading,
      isAuthenticated: Boolean(user),
      isOfflineExpired,
      login,
      logout,
      refreshSession,
      updateUser,
    }),
    [
      user,
      permissions,
      settings,
      lastAuthAt,
      isLoading,
      isOfflineExpired,
      login,
      logout,
      refreshSession,
      updateUser,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used inside a SessionProvider');
  }
  return ctx;
}
