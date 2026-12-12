'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, getStoredToken } from '@/lib/api';

export type ThemeMode = 'dark' | 'light';
export type BrandTheme = 'meadow' | 'emerald' | 'cobalt' | 'violet' | 'amber';

interface ThemeContextValue {
  mode: ThemeMode;
  theme: BrandTheme;
  savingAppearance: boolean;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
  setTheme: (theme: BrandTheme) => void;
  syncUserAppearance: (
    userId: string | null,
    serverMode?: ThemeMode,
    serverTheme?: BrandTheme,
  ) => void;
  applyRemoteAppearance: (nextMode?: ThemeMode, nextTheme?: BrandTheme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export const BRAND_THEMES: ReadonlyArray<{
  id: BrandTheme;
  name: string;
  swatch: string;
  tagline: string;
}> = [
  { id: 'meadow', name: 'MeadowKart Green & Gold', swatch: '#006b2b', tagline: 'Official MeadowKart brand palette' },
  { id: 'emerald', name: 'Emerald', swatch: '#059669', tagline: 'Crisp messaging green' },
  { id: 'cobalt', name: 'Cobalt Blue', swatch: '#2563eb', tagline: 'Clean enterprise SaaS blue' },
  { id: 'violet', name: 'Violet', swatch: '#7c3aed', tagline: 'Modern vibrant purple' },
  { id: 'amber', name: 'Amber', swatch: '#d97706', tagline: 'Warm energetic amber' },
];

const VALID_MODES = new Set<ThemeMode>(['dark', 'light']);
const VALID_THEMES = new Set<BrandTheme>(['meadow', 'emerald', 'cobalt', 'violet', 'amber']);

function isValidMode(val: unknown): val is ThemeMode {
  return typeof val === 'string' && VALID_MODES.has(val as ThemeMode);
}

function isValidTheme(val: unknown): val is BrandTheme {
  return typeof val === 'string' && VALID_THEMES.has(val as BrandTheme);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('dark');
  const [theme, setThemeState] = useState<BrandTheme>('meadow');
  const [savingAppearance, setSavingAppearance] = useState(false);

  const activeUserIdRef = useRef<string | null>(null);
  const modeRef = useRef<ThemeMode>('dark');
  const themeRef = useRef<BrandTheme>('meadow');

  const applyDom = useCallback((nextMode: ThemeMode, nextTheme: BrandTheme) => {
    const el = document.documentElement;
    el.dataset.mode = nextMode;
    el.dataset.theme = nextTheme;
    if (nextMode === 'dark') {
      el.classList.add('dark');
    } else {
      el.classList.remove('dark');
    }
  }, []);

  const cacheLocally = useCallback((uid: string | null, nextMode: ThemeMode, nextTheme: BrandTheme) => {
    try {
      if (uid) {
        localStorage.setItem('mk.last_user', uid);
        localStorage.setItem(`mk.mode.${uid}`, nextMode);
        localStorage.setItem(`mk.theme.${uid}`, nextTheme);
      } else {
        localStorage.setItem('mk.mode', nextMode);
        localStorage.setItem('mk.theme', nextTheme);
      }
    } catch {
      // ignore storage quota errors
    }
  }, []);

  useEffect(() => {
    try {
      const hasToken = Boolean(getStoredToken());
      const lastUid = localStorage.getItem('mk.last_user');
      const savedMode =
        hasToken && lastUid ? localStorage.getItem(`mk.mode.${lastUid}`) : null;
      const savedTheme =
        hasToken && lastUid ? localStorage.getItem(`mk.theme.${lastUid}`) : null;
      const resolvedMode: ThemeMode = isValidMode(savedMode) ? savedMode : 'dark';
      const resolvedTheme: BrandTheme = isValidTheme(savedTheme) ? savedTheme : 'meadow';
      modeRef.current = resolvedMode;
      themeRef.current = resolvedTheme;
      applyDom(resolvedMode, resolvedTheme);
      setModeState(resolvedMode);
      setThemeState(resolvedTheme);
    } catch {
      // ignore
    }
  }, [applyDom]);

  const persistToAccount = useCallback(async (nextMode: ThemeMode, nextTheme: BrandTheme) => {
    if (!activeUserIdRef.current || !getStoredToken()) return;
    setSavingAppearance(true);
    try {
      await apiFetch('/api/auth/appearance', {
        method: 'PUT',
        body: JSON.stringify({ mode: nextMode, theme: nextTheme }),
      });
    } catch {
      // keep optimistic local state for this user if offline
    } finally {
      setSavingAppearance(false);
    }
  }, []);

  const syncUserAppearance = useCallback(
    (userId: string | null, serverMode?: ThemeMode, serverTheme?: BrandTheme) => {
      activeUserIdRef.current = userId;
      if (!userId) {
        try {
          localStorage.removeItem('mk.last_user');
          localStorage.removeItem('mk.mode');
          localStorage.removeItem('mk.theme');
          modeRef.current = 'dark';
          themeRef.current = 'meadow';
          setModeState('dark');
          setThemeState('meadow');
          applyDom('dark', 'meadow');
        } catch {
          // ignore
        }
        return;
      }

      const cachedMode = localStorage.getItem(`mk.mode.${userId}`);
      const cachedTheme = localStorage.getItem(`mk.theme.${userId}`);
      const nextMode: ThemeMode = isValidMode(serverMode)
        ? serverMode
        : isValidMode(cachedMode)
          ? cachedMode
          : 'dark';
      const nextTheme: BrandTheme = isValidTheme(serverTheme)
        ? serverTheme
        : isValidTheme(cachedTheme)
          ? cachedTheme
          : 'meadow';

      modeRef.current = nextMode;
      themeRef.current = nextTheme;
      setModeState(nextMode);
      setThemeState(nextTheme);
      cacheLocally(userId, nextMode, nextTheme);
      applyDom(nextMode, nextTheme);
    },
    [applyDom, cacheLocally],
  );

  const applyRemoteAppearance = useCallback(
    (nextMode?: ThemeMode, nextTheme?: BrandTheme) => {
      const resolvedMode = isValidMode(nextMode) ? nextMode : modeRef.current;
      const resolvedTheme = isValidTheme(nextTheme) ? nextTheme : themeRef.current;
      modeRef.current = resolvedMode;
      themeRef.current = resolvedTheme;
      setModeState(resolvedMode);
      setThemeState(resolvedTheme);
      cacheLocally(activeUserIdRef.current, resolvedMode, resolvedTheme);
      applyDom(resolvedMode, resolvedTheme);
    },
    [applyDom, cacheLocally],
  );

  const setMode = useCallback(
    (nextMode: ThemeMode) => {
      modeRef.current = nextMode;
      setModeState(nextMode);
      cacheLocally(activeUserIdRef.current, nextMode, themeRef.current);
      applyDom(nextMode, themeRef.current);
      void persistToAccount(nextMode, themeRef.current);
    },
    [applyDom, cacheLocally, persistToAccount],
  );

  const toggleMode = useCallback(() => {
    const nextMode: ThemeMode = modeRef.current === 'dark' ? 'light' : 'dark';
    setMode(nextMode);
  }, [setMode]);

  const setTheme = useCallback(
    (nextTheme: BrandTheme) => {
      themeRef.current = nextTheme;
      setThemeState(nextTheme);
      cacheLocally(activeUserIdRef.current, modeRef.current, nextTheme);
      applyDom(modeRef.current, nextTheme);
      void persistToAccount(modeRef.current, nextTheme);
    },
    [applyDom, cacheLocally, persistToAccount],
  );

  return (
    <ThemeContext.Provider
      value={{
        mode,
        theme,
        savingAppearance,
        setMode,
        toggleMode,
        setTheme,
        syncUserAppearance,
        applyRemoteAppearance,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
