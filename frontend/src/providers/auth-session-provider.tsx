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
import { useRouter } from 'next/navigation';
import { io, type Socket } from 'socket.io-client';
import {
  hasModulePermission,
  type AccountPolicyDTO,
  type AuthUserDTO,
  type BrandTheme,
  type PermissionAccess,
  type PermissionModule,
  type ThemeMode,
} from '@meadowkart/shared';
import { apiFetch, getStoredToken, setStoredToken } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import {
  playNotificationTone,
  setupAudioUnlock,
  type CustomToneItem,
} from '@/lib/notification-sound';
import { Wifi, WifiOff, RefreshCw, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';

interface SessionMeta {
  id: string;
  loginAt: string;
  lastActivityAt: string;
  fixedLogoutAt: string | null;
  browser: string;
  os: string;
  deviceType: string;
  ipAddress: string;
}

interface AuthSessionContextValue {
  user: AuthUserDTO | null;
  session: SessionMeta | null;
  policy: AccountPolicyDTO | null;
  loading: boolean;
  socket: Socket | null;
  socketConnected: boolean;
  countdownSeconds: number | null;
  can: (module: PermissionModule, access?: PermissionAccess) => boolean;
  refreshMe: () => Promise<void>;
  switchToUserPortal: (targetUserId: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthSessionContext = createContext<AuthSessionContextValue | null>(null);

const TAB_STORAGE_KEY = 'mk.active_tabs';

export function AuthSessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { syncUserAppearance, applyRemoteAppearance } = useTheme();
  const [user, setUser] = useState<AuthUserDTO | null>(null);
  const [session, setSession] = useState<SessionMeta | null>(null);
  const [policy, setPolicy] = useState<AccountPolicyDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  // Activity & Auto-Logout timers
  const lastActivityRef = useRef<number>(Date.now());
  const lastHeartbeatSentRef = useRef<number>(0);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);

  // 10-second Internet Disconnect Popup + Green "Now Online" Recovery Flash
  const [offlineModalState, setOfflineModalState] = useState<'hidden' | 'offline' | 'recovered'>('hidden');
  const offlineStartRef = useRef<number | null>(null);
  const checkingConnRef = useRef(false);

  const tabIdRef = useRef<string>('');
  const isReloadingRef = useRef(false);
  const customTonesRef = useRef<CustomToneItem[]>([]);
  const toneKeyRef = useRef<string>('builtin:chime');
  const recentBeepRef = useRef<Map<string, number>>(new Map());

  const performLocalSignOut = useCallback(
    (redirectReason?: string) => {
      syncUserAppearance(null);
      setStoredToken(null);
      setUser(null);
      setSession(null);
      if (redirectReason) {
        router.replace(`/login?reason=${encodeURIComponent(redirectReason)}`);
      } else {
        router.replace('/login');
      }
    },
    [router, syncUserAppearance],
  );

  const refreshMe = useCallback(async () => {
    try {
      const data = await apiFetch<{
        user: AuthUserDTO;
        session: SessionMeta;
        policy: AccountPolicyDTO;
      }>('/api/auth/me');
      setUser(data.user);
      setSession(data.session);
      setPolicy(data.policy);
      syncUserAppearance(data.user.id, data.user.appearanceMode, data.user.appearanceTheme);
      lastActivityRef.current = Date.now();
    } catch {
      performLocalSignOut();
    } finally {
      setLoading(false);
    }
  }, [performLocalSignOut, syncUserAppearance]);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    return setupAudioUnlock();
  }, []);

  useEffect(() => {
    toneKeyRef.current = user?.notificationToneKey || 'builtin:chime';
  }, [user?.notificationToneKey]);

  const loadTones = useCallback(async () => {
    try {
      const res = await apiFetch<{ selectedToneKey: string; customTones: CustomToneItem[] }>(
        '/api/notification-tones',
      );
      customTonesRef.current = res.customTones ?? [];
      if (res.selectedToneKey) {
        toneKeyRef.current = res.selectedToneKey;
      }
    } catch {
      // ignore if unauthenticated
    }
  }, []);

  useEffect(() => {
    if (user?.id) {
      void loadTones();
    }
  }, [user?.id, loadTones]);

  // Socket.IO connection
  useEffect(() => {
    if (!user || !session) return;

    const triggerTone = (convId: string) => {
      const now = Date.now();
      const prev = recentBeepRef.current.get(convId) ?? 0;
      if (now - prev < 1500) return;
      recentBeepRef.current.set(convId, now);
      playNotificationTone(toneKeyRef.current, customTonesRef.current);
    };

    const token = getStoredToken();
    const socketUrl =
      process.env.NEXT_PUBLIC_SOCKET_URL ||
      (typeof window !== 'undefined' && window.location.port === '3000'
        ? `${window.location.protocol}//${window.location.hostname}:4000`
        : undefined);
    const s = io(socketUrl, {
      path: '/socket.io',
      withCredentials: true,
      auth: token ? { token } : undefined,
      transports: ['websocket', 'polling'],
    });

    s.on('connect', () => {
      setSocketConnected(true);
    });
    s.on('disconnect', () => {
      setSocketConnected(false);
    });
    s.on('tones:updated', () => {
      void loadTones();
    });
    s.on('tone:preference_updated', (payload: { toneKey?: string }) => {
      if (payload?.toneKey) {
        toneKeyRef.current = payload.toneKey;
        setUser((prev) => (prev ? { ...prev, notificationToneKey: payload.toneKey } : prev));
      }
    });
    s.on('appearance:updated', (payload: { mode?: ThemeMode; theme?: BrandTheme }) => {
      if (payload?.mode || payload?.theme) {
        applyRemoteAppearance(payload.mode, payload.theme);
        setUser((prev) =>
          prev
            ? {
                ...prev,
                ...(payload.mode ? { appearanceMode: payload.mode } : {}),
                ...(payload.theme ? { appearanceTheme: payload.theme } : {}),
              }
            : prev,
        );
      }
    });
    s.on(
      'message:new',
      (payload: {
        conversationId?: string;
        assignedAgentId?: string | null;
        message?: { senderType?: string };
      }) => {
        if (user.pendingAdminApproval) return;
        if (payload?.message?.senderType !== 'customer' || !payload.conversationId) return;
        if (user.role === 'AGENT' && payload.assignedAgentId !== user.id) return;
        triggerTone(payload.conversationId);
      },
    );
    s.on('conversation:assigned', (payload: { conversationId?: string }) => {
      if (user.pendingAdminApproval) return;
      if (user.role === 'AGENT' && payload?.conversationId) {
        triggerTone(payload.conversationId);
      }
    });
    s.on(
      'permissions:updated',
      (payload: {
        role?: AuthUserDTO['role'];
        permissions?: AuthUserDTO['permissions'];
        maxDevices?: number;
        pendingAdminApproval?: boolean;
      }) => {
        let unlockedNow = false;
        setUser((prev) => {
          if (!prev) return prev;
          if (prev.pendingAdminApproval && payload.pendingAdminApproval === false) {
            unlockedNow = true;
          }
          return {
            ...prev,
            ...(payload.role ? { role: payload.role } : {}),
            ...(payload.permissions ? { permissions: payload.permissions } : {}),
            ...(payload.maxDevices ? { maxDevices: payload.maxDevices } : {}),
            ...(payload.pendingAdminApproval !== undefined
              ? { pendingAdminApproval: payload.pendingAdminApproval }
              : {}),
          };
        });
        if (unlockedNow || payload.pendingAdminApproval === false) {
          toast.success('Admin approved your account! Full features are now active.');
          void refreshMe();
        }
      },
    );
    s.on('policy:updated', (nextPolicy: AccountPolicyDTO) => {
      setPolicy(nextPolicy);
      void refreshMe();
    });
    s.on('session:terminated', (payload: { reason?: string; silent?: boolean }) => {
      // Auto-logout is strictly silent (no popup/toast); Force Logout / Second Login redirects cleanly
      if (payload.silent) {
        performLocalSignOut();
      } else {
        performLocalSignOut(payload.reason);
      }
    });

    setSocket(s);
    return () => {
      s.disconnect();
      setSocket(null);
    };
  }, [user?.id, user?.role, session?.id, performLocalSignOut, refreshMe, loadTones]);

  // Human Activity Tracking + 1-Second Live Countdown + Silent Auto-Logout
  useEffect(() => {
    if (!user || !session || !policy) return;

    const markActive = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now - lastHeartbeatSentRef.current >= 25_000) {
        lastHeartbeatSentRef.current = now;
        socket?.emit('heartbeat', { active: true });
        void apiFetch('/api/sessions/activity', { method: 'POST' }).catch(() => undefined);
      }
    };

    const events = ['mousemove', 'keydown', 'mousedown', 'scroll', 'touchstart'] as const;
    events.forEach((evt) => window.addEventListener(evt, markActive, { passive: true }));

    const timer = window.setInterval(() => {
      const now = Date.now();
      const idleLimitMs = (policy.idleTimeoutMinutes || 60) * 60_000;
      const idleRemSec = Math.max(0, Math.ceil((lastActivityRef.current + idleLimitMs - now) / 1000));

      let fixedRemSec = Number.POSITIVE_INFINITY;
      if (session.fixedLogoutAt) {
        fixedRemSec = Math.max(
          0,
          Math.ceil((new Date(session.fixedLogoutAt).getTime() - now) / 1000),
        );
      }

      const nextRem = Math.min(idleRemSec, fixedRemSec);
      setCountdownSeconds(Number.isFinite(nextRem) ? nextRem : idleRemSec);

      if (nextRem <= 0) {
        // Silent auto-logout (no popup notification)
        void apiFetch('/api/sessions/activity', { method: 'POST' }).catch(() => undefined);
        performLocalSignOut();
      }
    }, 1000);

    return () => {
      window.clearInterval(timer);
      events.forEach((evt) => window.removeEventListener(evt, markActive));
    };
  }, [user, session, policy, socket, performLocalSignOut]);

  // Multi-tab tracking + F5 reload protection + Instant Browser Close logout
  useEffect(() => {
    if (!session?.id) return;

    const existingTabId = sessionStorage.getItem('mk.tab_id');
    const tabId = existingTabId || `tab_${Math.random().toString(36).slice(2)}_${Date.now()}`;
    sessionStorage.setItem('mk.tab_id', tabId);
    tabIdRef.current = tabId;

    const registerTab = () => {
      try {
        const raw = localStorage.getItem(TAB_STORAGE_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        const now = Date.now();
        // Prune stale entries older than 12s
        for (const [k, ts] of Object.entries(map)) {
          if (now - ts > 12_000) delete map[k];
        }
        map[tabId] = now;
        localStorage.setItem(TAB_STORAGE_KEY, JSON.stringify(map));
      } catch {
        // ignore
      }
    };

    registerTab();
    const beat = window.setInterval(registerTab, 3000);

    // Detect F5 / Ctrl+R / Cmd+R so page reload NEVER logs out
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) {
        isReloadingRef.current = true;
        window.setTimeout(() => {
          isReloadingRef.current = false;
        }, 2000);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    const onPageHide = (e: PageTransitionEvent) => {
      if (e.persisted || isReloadingRef.current) return;
      try {
        const raw = localStorage.getItem(TAB_STORAGE_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        delete map[tabId];
        localStorage.setItem(TAB_STORAGE_KEY, JSON.stringify(map));

        // Browser reload re-registers within ~1s and cancels Socket.IO's 4s
        // close grace window; closing all MeadowKart tabs or the browser
        // lets the grace window expire and records BROWSER_CLOSED.
      } catch {
        // ignore
      }
    };

    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(beat);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [session?.id]);

  // 10-Second Internet Disconnection Detector + Green "Now Online" Recovery Flash
  useEffect(() => {
    if (!user) return;

    const checkConnection = async (): Promise<boolean> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
      try {
        const ctrl = new AbortController();
        const t = window.setTimeout(() => ctrl.abort(), 3500);
        const res = await fetch('/api/auth/me', {
          method: 'GET',
          credentials: 'include',
          signal: ctrl.signal,
          headers: getStoredToken() ? { Authorization: `Bearer ${getStoredToken()}` } : undefined,
        });
        window.clearTimeout(t);
        return res.status < 500;
      } catch {
        return false;
      }
    };

    const tickConnectivity = async () => {
      if (checkingConnRef.current) return;
      checkingConnRef.current = true;
      const isOnline = navigator.onLine && (socketConnected || (await checkConnection()));
      checkingConnRef.current = false;

      if (!isOnline) {
        if (offlineStartRef.current === null) {
          offlineStartRef.current = Date.now();
        } else if (Date.now() - offlineStartRef.current >= 10_000) {
          setOfflineModalState((prev) => (prev === 'offline' ? prev : 'offline'));
        }
      } else {
        offlineStartRef.current = null;
        setOfflineModalState((prev) => (prev === 'offline' ? 'recovered' : prev));
      }
    };

    const onOffline = () => {
      if (offlineStartRef.current === null) offlineStartRef.current = Date.now();
    };
    const onOnline = () => {
      void tickConnectivity();
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    const interval = window.setInterval(() => void tickConnectivity(), 2000);

    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.clearInterval(interval);
    };
  }, [user, socketConnected]);

  const handleRetryConnectivity = async () => {
    const ok = navigator.onLine;
    if (ok) {
      offlineStartRef.current = null;
      setOfflineModalState('recovered');
      void refreshMe();
    }
  };

  const switchToUserPortal = useCallback(
    async (targetUserId: string) => {
      const res = await apiFetch<{
        accessToken: string;
        user: AuthUserDTO;
        session: SessionMeta;
        policy: AccountPolicyDTO;
      }>(`/api/auth/switch-portal/${targetUserId}`, { method: 'POST' });

      setStoredToken(res.accessToken);
      setUser(res.user);
      setSession(res.session);
      setPolicy(res.policy);
      syncUserAppearance(res.user.id, res.user.appearanceMode, res.user.appearanceTheme);
      lastActivityRef.current = Date.now();

      const pendingOnly = res.user.role !== 'ADMIN' && Boolean(res.user.pendingAdminApproval);
      const nextHome = pendingOnly
        ? '/inbox'
        : hasModulePermission(res.user.role, res.user.permissions, 'dashboard', 'read')
          ? '/dashboard'
          : '/inbox';
      router.replace(nextHome);
    },
    [router, syncUserAppearance],
  );

  const logout = useCallback(async () => {
    const res = await apiFetch<{
      ok?: boolean;
      returnedToAdmin?: boolean;
      accessToken?: string;
      user?: AuthUserDTO;
      session?: SessionMeta;
      policy?: AccountPolicyDTO;
    }>('/api/auth/logout', { method: 'POST' }).catch(() => null);

    if (res?.returnedToAdmin && res.accessToken && res.user && res.session && res.policy) {
      setStoredToken(res.accessToken);
      setUser(res.user);
      setSession(res.session);
      setPolicy(res.policy);
      syncUserAppearance(res.user.id, res.user.appearanceMode, res.user.appearanceTheme);
      lastActivityRef.current = Date.now();
      router.replace('/team');
      return;
    }

    performLocalSignOut();
  }, [performLocalSignOut, router, syncUserAppearance]);

  const can = useCallback(
    (module: PermissionModule, access: PermissionAccess = 'read') => {
      if (!user) return false;
      return hasModulePermission(
        user.role,
        user.permissions,
        module,
        access,
        Boolean(user.pendingAdminApproval),
      );
    },
    [user],
  );

  const value = useMemo<AuthSessionContextValue>(
    () => ({
      user,
      session,
      policy,
      loading,
      socket,
      socketConnected,
      countdownSeconds,
      can,
      refreshMe,
      switchToUserPortal,
      logout,
    }),
    [
      user,
      session,
      policy,
      loading,
      socket,
      socketConnected,
      countdownSeconds,
      can,
      refreshMe,
      switchToUserPortal,
      logout,
    ],
  );

  return (
    <AuthSessionContext.Provider value={value}>
      {children}

      {offlineModalState !== 'hidden' && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          {offlineModalState === 'offline' ? (
            <div className="mk-card w-full max-w-md rounded-2xl border border-red-500/40 p-6 text-center shadow-2xl">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-500/15 text-red-500">
                <WifiOff className="h-7 w-7" />
              </div>
              <h2 className="text-lg font-bold text-red-400">Internet Connection Problem</h2>
              <p className="mt-2 text-sm text-[var(--fg-muted)]">
                No Internet Connection detected for 10+ seconds. Your session is paused until connectivity returns.
              </p>
              <div className="mt-5 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={handleRetryConnectivity}
                  className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700"
                >
                  <RefreshCw className="h-4 w-4" />
                  Retry Connection
                </button>
              </div>
            </div>
          ) : (
            <div className="mk-card animate-online-flash w-full max-w-md rounded-2xl border-2 border-emerald-500 p-6 text-center shadow-2xl">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-bold uppercase tracking-wider text-emerald-400">
                <Wifi className="h-3.5 w-3.5" />
                Signal Restored
              </div>
              <h2 className="mt-3 text-xl font-bold text-emerald-400">Now Online</h2>
              <p className="mt-1.5 text-sm text-[var(--fg-muted)]">
                Your internet connection is back and MeadowKart CRM is synced.
              </p>
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => setOfflineModalState('hidden')}
                  className="w-full rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
                >
                  OK
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession() {
  const ctx = useContext(AuthSessionContext);
  if (!ctx) throw new Error('useAuthSession must be used within AuthSessionProvider');
  return ctx;
}
