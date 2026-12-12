'use client';

import React from 'react';
import { Check, Moon, Palette, Shield, Sparkles, Sun } from 'lucide-react';
import { BRAND_THEMES, type BrandTheme, type ThemeMode, useTheme } from '@/lib/theme';
import { useAuthSession } from '@/providers/auth-session-provider';
import { toast } from 'sonner';

export function AppearanceCard() {
  const { user } = useAuthSession();
  const { mode, setMode, theme, setTheme, savingAppearance } = useTheme();

  const handleSelectMode = (nextMode: ThemeMode) => {
    setMode(nextMode);
    toast.success(`Saved ${nextMode === 'dark' ? 'Dark' : 'Light'} Mode for your account only`);
  };

  const handleSelectTheme = (nextTheme: BrandTheme, label: string) => {
    setTheme(nextTheme);
    toast.success(`Saved "${label}" accent theme for your account only`);
  };

  return (
    <div className="space-y-6">
      <div className="mk-card rounded-2xl p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
              <Palette className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold">My Appearance Preferences</h2>
              <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                Customize your own Light/Dark mode and Brand Accent colors. Changes apply{' '}
                <strong className="text-[var(--fg)]">only to your login</strong> — Admins, Team Leaders, and other Agents stay untouched.
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
            <Shield className="h-3.5 w-3.5" />
            <span>
              {savingAppearance
                ? 'Saving...'
                : `Scoped to: ${user?.fullName || 'My Account'} (${user?.role.replace('_', ' ') || 'USER'})`}
            </span>
          </div>
        </div>

        {/* Display Mode (Light / Dark) */}
        <div>
          <h3 className="text-sm font-bold">Display Mode (Light / Dark)</h3>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
            Switch between dark low-glare workspace and crisp daylight interface.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 max-w-xl">
            {([
              {
                id: 'dark' as const,
                title: 'Dark Mode',
                desc: 'WhatsApp-style deep slate & night contrast',
                Icon: Moon,
              },
              {
                id: 'light' as const,
                title: 'Light Mode',
                desc: 'Clean white panels with daylight contrast',
                Icon: Sun,
              },
            ]).map(({ id, title, desc, Icon }) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectMode(id)}
                  className={`flex items-center justify-between rounded-xl border p-4 text-left transition ${
                    active
                      ? 'border-[var(--primary)] bg-[var(--primary-soft)] ring-2 ring-[var(--primary)]/40'
                      : 'mk-card-2 border-[var(--border)] hover:border-[var(--primary)]/50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                        active
                          ? 'bg-[var(--primary)] text-white'
                          : 'bg-[var(--card)] text-[var(--fg-muted)]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-xs font-extrabold">{title}</p>
                      <p className="text-[11px] text-[var(--fg-muted)]">{desc}</p>
                    </div>
                  </div>
                  {active && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)] text-white">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Brand Accent Palette */}
        <div>
          <h3 className="text-sm font-bold">Accent Color Palette</h3>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
            Pick your preferred highlight & primary action accent across buttons and charts.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {BRAND_THEMES.map((t) => {
              const active = theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTheme(t.id, t.name)}
                  className={`mk-card-2 flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition ${
                    active
                      ? 'border-[var(--primary)] ring-2 ring-[var(--primary)]'
                      : 'border-[var(--border)] hover:border-[var(--primary)]/50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="h-9 w-9 shrink-0 rounded-lg shadow-xs ring-1 ring-black/10"
                      style={{ backgroundColor: t.swatch }}
                    />
                    <div>
                      <p className="text-xs font-extrabold">{t.name}</p>
                      <p className="text-[10.5px] text-[var(--fg-muted)]">{t.tagline}</p>
                    </div>
                  </div>
                  {active && (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-white">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Instant Preview Strip */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold">
              <Sparkles className="h-4 w-4 text-[var(--primary)]" />
              <span>Live Preview for {user?.fullName || 'Your Workspace'}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-[var(--primary-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--primary)]">
                {mode === 'dark' ? 'Dark' : 'Light'} · {BRAND_THEMES.find((x) => x.id === theme)?.name}
              </span>
              <span className="rounded-lg bg-[var(--primary)] px-3 py-1 text-[11px] font-bold text-white shadow-xs">
                Primary Button
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
