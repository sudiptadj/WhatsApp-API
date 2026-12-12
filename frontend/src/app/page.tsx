'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, Bot, MessageSquare, Moon, Shield, Sun, Workflow, Zap } from 'lucide-react';
import { useTheme } from '@/lib/theme';

export default function HomePage() {
  const { mode, toggleMode } = useTheme();

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      {/* Top Navbar */}
      <header className="border-b border-[var(--border)] bg-[var(--bg-elevated)]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <img
              src="/brand/meadow-logo.jpg"
              alt="MeadowKart"
              className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 rounded-xl object-cover ring-1 ring-[var(--accent-gold)]"
            />
            <div className="min-w-0">
              <span className="block truncate text-sm sm:text-base font-extrabold tracking-tight">MeadowKart CRM</span>
              <p className="hidden sm:block text-[11px] text-[var(--fg-muted)]">app.meadowkart.com</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleMode}
              className="mk-card flex items-center gap-1.5 rounded-xl px-2.5 sm:px-3 py-2 text-xs font-semibold"
            >
              {mode === 'dark' ? (
                <>
                  <Sun className="h-4 w-4 text-[var(--accent-gold)]" />
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4 text-[var(--primary)]" />
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </button>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 sm:px-4 py-2 text-xs font-bold text-white transition hover:bg-[var(--primary-hover)]"
            >
              <span className="sm:hidden">Login</span>
              <span className="hidden sm:inline">Agent & Admin Login</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-10 sm:py-16">
        <div className="grid items-center gap-8 sm:gap-10 lg:grid-cols-2">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[var(--primary)]/40 bg-[var(--primary-soft)] px-3.5 py-1 text-xs font-bold text-[var(--primary)]">
              Official Meta Cloud API · NestJS + PostgreSQL
            </span>
            <h1 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">
              Customer Operations built for{' '}
              <span className="text-[var(--primary)]">MeadowKart</span>
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[var(--fg-muted)]">
              Shared WhatsApp Inbox, Smart Least-Loaded Round-Robin Routing, Team Leader
              Supervision & Takeover, Number Masking, Device Session Governance, Visual Flows & AI
              Auto-Reply — all in one unified workspace.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--primary)] px-6 py-3 text-sm font-bold text-white shadow-lg shadow-[var(--primary)]/25 transition hover:bg-[var(--primary-hover)]"
              >
                Open Workspace <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/dashboard"
                className="mk-card inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold transition hover:border-[var(--primary)]"
              >
                Go to Dashboard
              </Link>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {[
              {
                icon: MessageSquare,
                title: 'Inbox & Round-Robin',
                desc: 'Strict agent chat isolation, 24h Meta window lock, ratio-based routing & TL takeover.',
              },
              {
                icon: Shield,
                title: 'Session & Device Control',
                desc: '1–5 device limit, instant Browser Closed detection, Force Logout & dual Auto-Logout timers.',
              },
              {
                icon: Workflow,
                title: 'Flows, Automations & Broadcasts',
                desc: 'Visual node-graph chat flows, Meta template campaigns & rule-based triggers.',
              },
              {
                icon: Bot,
                title: 'AI Assistant + Audit Trail',
                desc: 'BYO OpenAI/Anthropic RAG bot with clean human handoff and full system audit logs.',
              },
            ].map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="mk-card rounded-2xl p-5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold">{f.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--fg-muted)]">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
