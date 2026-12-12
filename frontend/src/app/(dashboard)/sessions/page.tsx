'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  EyeOff,
  Laptop,
  LogOut,
  MonitorCheck,
  RotateCw,
  Save,
  Sliders,
} from 'lucide-react';
import type { AccountPolicyDTO } from '@meadowkart/shared';
import { apiFetch, formatDuration } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { toast } from 'sonner';

interface SessionRow {
  id: string;
  userId: string;
  user: {
    id: string;
    fullName: string;
    username: string | null;
    email: string | null;
    role: string;
    maxDevices: number;
  };
  loginAt: string;
  logoutAt: string | null;
  logoutReason: string;
  browser: string;
  os: string;
  deviceType: string;
  ipAddress: string;
  isActive: boolean;
  onlineDurationSeconds: number;
}

interface RoutingOverview {
  policy: {
    maxActiveChatsEnabled: boolean;
    maxActiveChatsPerAgent: number;
    roundRobinTimeoutSeconds: number;
  };
  agents: Array<{
    id: string;
    fullName: string;
    role: string;
    isOnline: boolean;
    roundRobinEnabled: boolean;
    activeChatsCount: number;
    maxAllowed: number | null;
  }>;
  waitingQueue: Array<{
    id: string;
    contact: { id: string; name: string | null; phone: string };
  }>;
  activeRotating: Array<{
    id: string;
    contact: { id: string; name: string | null; phone: string };
    assignedAgent?: { id: string; fullName: string } | null;
    needsAttention: boolean;
    roundRobinCycleCount?: number;
  }>;
}

export default function SessionsAndRoutingPage() {
  const { user, socket, can } = useAuthSession();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [routing, setRouting] = useState<RoutingOverview | null>(null);
  const [policy, setPolicy] = useState<AccountPolicyDTO | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([
        apiFetch<SessionRow[]>('/api/sessions'),
        apiFetch<AccountPolicyDTO>('/api/account/policy'),
      ]);
      setSessions(s);
      setPolicy(p);
      if (can('round_robin_monitor', 'read')) {
        const r = await apiFetch<RoutingOverview>('/api/routing/overview');
        setRouting(r);
      }
    } catch {
      // ignore
    }
  }, [can]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!socket) return;
    const reload = () => void loadAll();
    socket.on('session:updated', reload);
    socket.on('conversation:updated', reload);
    return () => {
      socket.off('session:updated', reload);
      socket.off('conversation:updated', reload);
    };
  }, [socket, loadAll]);

  const handleForceLogout = async (sessionId: string) => {
    try {
      await apiFetch(`/api/sessions/${sessionId}/force-logout`, { method: 'POST' });
      toast.success('Agent forced out immediately');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Force logout failed');
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    setSavingPolicy(true);
    try {
      const updated = await apiFetch<AccountPolicyDTO>('/api/account/policy', {
        method: 'PATCH',
        body: JSON.stringify(policy),
      });
      setPolicy(updated);
      toast.success('Global policies saved & applied live');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save policy');
    } finally {
      setSavingPolicy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">
          Live Sessions, Security Policies & Round-Robin
        </h1>
        <p className="text-sm text-[var(--fg-muted)]">
          Monitor live devices, Browser Closed & Second Login Attempt logs, Force Logout, Number Masking, Auto-Logout, and Chat Capacity Limits.
        </p>
      </div>

      {/* Admin Global Controls */}
      {user?.role === 'ADMIN' && policy && (
        <form onSubmit={handleSavePolicy} className="mk-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-[var(--primary)]" />
              <h2 className="text-base font-bold">Global Security & Routing Switches</h2>
            </div>
            <button
              type="submit"
              disabled={savingPolicy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--primary-hover)]"
            >
              <Save className="h-3.5 w-3.5" />
              {savingPolicy ? 'Saving...' : 'Save Global Settings'}
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--fg-muted)]">
                Inactivity Auto-Logout (minutes)
              </label>
              <input
                type="number"
                min={1}
                max={1440}
                value={policy.idleTimeoutMinutes}
                onChange={(e) =>
                  setPolicy({ ...policy, idleTimeoutMinutes: Number(e.target.value) })
                }
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--fg-muted)]">
                Fixed-Time Auto-Logout (min from login, blank = off)
              </label>
              <input
                type="number"
                min={1}
                max={1440}
                value={policy.fixedLogoutMinutes ?? ''}
                placeholder="Off"
                onChange={(e) =>
                  setPolicy({
                    ...policy,
                    fixedLogoutMinutes: e.target.value ? Number(e.target.value) : null,
                  })
                }
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--fg-muted)]">
                Round-Robin No-Reply Timeout (seconds)
              </label>
              <input
                type="number"
                min={10}
                max={3600}
                value={policy.roundRobinTimeoutSeconds}
                onChange={(e) =>
                  setPolicy({ ...policy, roundRobinTimeoutSeconds: Number(e.target.value) })
                }
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--fg-muted)]">
                Max Active Chats per Agent / TL
              </label>
              <input
                type="number"
                min={1}
                max={500}
                value={policy.maxActiveChatsPerAgent}
                onChange={(e) =>
                  setPolicy({ ...policy, maxActiveChatsPerAgent: Number(e.target.value) })
                }
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={policy.numberMaskingEnabled}
                onChange={(e) =>
                  setPolicy({ ...policy, numberMaskingEnabled: e.target.checked })
                }
                className="h-4 w-4 accent-[var(--primary)]"
              />
              <EyeOff className="h-4 w-4 text-amber-400" />
              Global Phone Number Masking (Hide middle 4 digits for all Agents)
            </label>

            <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={policy.maxActiveChatsEnabled}
                onChange={(e) =>
                  setPolicy({ ...policy, maxActiveChatsEnabled: e.target.checked })
                }
                className="h-4 w-4 accent-[var(--primary)]"
              />
              Enforce Global Active Chat Capacity Limit
            </label>
          </div>
        </form>
      )}

      {/* Round-Robin Monitor */}
      {routing && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="mk-card rounded-2xl p-5">
            <div className="mb-3 flex items-center gap-2">
              <RotateCw className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-bold">Agent Capacity & Least-Loaded Pool</h2>
            </div>
            <div className="space-y-2">
              {routing.agents.map((a) => (
                <div
                  key={a.id}
                  className="mk-card-2 flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        a.isOnline ? 'bg-emerald-400' : 'bg-slate-500'
                      }`}
                    />
                    <span className="font-bold">{a.fullName}</span>
                    <span className="text-[10px] text-[var(--fg-muted)]">{a.role}</span>
                  </div>
                  <span className="font-mono font-bold tabular-nums">
                    {a.activeChatsCount}
                    {a.maxAllowed ? ` / ${a.maxAllowed}` : ''} chats
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="mk-card rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <h2 className="text-sm font-bold">Rotating & Waiting Queue</h2>
              </div>
              {user?.role === 'ADMIN' && (
                <span className="text-xs text-[var(--fg-muted)]">
                  Waiting Queue: <strong>{routing.waitingQueue.length}</strong>
                </span>
              )}
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {routing.activeRotating.length === 0 && routing.waitingQueue.length === 0 ? (
                <p className="text-xs text-[var(--fg-muted)]">All chats are answered or idle.</p>
              ) : (
                routing.activeRotating.map((c) => (
                  <div
                    key={c.id}
                    className="mk-card-2 flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-bold">{c.contact.name || c.contact.phone}</p>
                      <p className="text-[11px] text-[var(--fg-muted)]">
                        Currently with: {c.assignedAgent?.fullName || 'Waiting Queue'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {c.needsAttention && (
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-400">
                          Needs Attention
                        </span>
                      )}
                      {user?.role === 'ADMIN' && typeof c.roundRobinCycleCount === 'number' && (
                        <span className="rounded bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-400">
                          Rotations: {c.roundRobinCycleCount}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sessions Table */}
      <div className="mk-card overflow-hidden rounded-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-4">
          <MonitorCheck className="h-5 w-5 text-[var(--primary)]" />
          <h2 className="text-sm font-bold">Agent & User Session Monitor</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="bg-[var(--card-2)] text-[11px] uppercase text-[var(--fg-muted)]">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Status / Event</th>
                <th className="px-4 py-3">Browser & System</th>
                <th className="px-4 py-3">IP</th>
                <th className="px-4 py-3">Login Time</th>
                <th className="px-4 py-3">Logout Time</th>
                <th className="px-4 py-3">Duration</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {sessions.map((s) => (
                <tr key={s.id} className="hover:bg-[var(--card-2)]/40">
                  <td className="px-4 py-3">
                    <p className="font-bold">{s.user.fullName}</p>
                    <p className="text-[10px] text-[var(--fg-muted)]">
                      {s.user.username || s.user.email} · {s.user.role}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                        s.isActive
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : s.logoutReason === 'BROWSER_CLOSED'
                            ? 'bg-amber-500/15 text-amber-400'
                            : s.logoutReason === 'SECOND_LOGIN_ATTEMPT' ||
                                s.logoutReason === 'FORCE_LOGOUT'
                              ? 'bg-red-500/15 text-red-400'
                              : 'bg-slate-500/15 text-[var(--fg-muted)]'
                      }`}
                    >
                      {s.logoutReason.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <Laptop className="h-3.5 w-3.5 text-[var(--primary)]" />
                      <span>
                        {s.browser} · {s.os} ({s.deviceType})
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">{s.ipAddress}</td>
                  <td className="px-4 py-3">{new Date(s.loginAt).toLocaleString()}</td>
                  <td className="px-4 py-3">
                    {s.logoutAt ? new Date(s.logoutAt).toLocaleString() : 'Online'}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums">
                    {formatDuration(s.onlineDurationSeconds)}
                  </td>
                  <td className="px-4 py-3">
                    {s.isActive && can('session_monitor', 'write') && (
                      <button
                        type="button"
                        onClick={() => void handleForceLogout(s.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-500/15 px-2.5 py-1 text-[11px] font-bold text-red-400 hover:bg-red-500/25"
                      >
                        <LogOut className="h-3 w-3" /> Force Logout
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
