'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Activity, ShieldAlert, ShieldCheck, Unlock, UsersRound, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  AccountStatusBadge,
  SecurityLogsPanel,
  type LoginAuditLogItem,
  type SecurityStatusSummary,
} from '@/components/security-logs-panel';
import { toast } from 'sonner';

interface AssignedAgentRow {
  id: string;
  fullName: string;
  identifierType: string;
  username: string | null;
  email: string | null;
  role: string;
  isOnline: boolean;
  activeChatsCount: number;
  accountStatus: 'Active' | 'Temp_Suspended' | 'Perm_Suspended';
  failedAttemptsCount: number;
  lockoutTier: number;
  suspendedUntil: string | null;
  passwordChangedAt: string;
  totalFailedAttempts: number;
  groups: Array<{ id: string; name: string }>;
}

interface AgentActivityModalData {
  user: SecurityStatusSummary & {
    id: string;
    fullName: string;
    username: string | null;
    email: string | null;
  };
  totalFailedAttempts: number;
  logs: LoginAuditLogItem[];
}

export default function TeamLeaderMyTeamPage() {
  const { user: caller } = useAuthSession();
  const [agents, setAgents] = useState<AssignedAgentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activityModal, setActivityModal] = useState<AgentActivityModalData | null>(null);
  const [loadingModal, setLoadingModal] = useState(false);

  const loadAgents = useCallback(async () => {
    try {
      const list = await apiFetch<AssignedAgentRow[]>('/api/users');
      setAgents(list.filter((u) => u.role === 'AGENT'));
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  const handleViewAgentActivities = async (agentId: string) => {
    setLoadingModal(true);
    try {
      const res = await apiFetch<AgentActivityModalData>(`/api/users/${agentId}/security-logs`);
      setActivityModal(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load agent activities');
    } finally {
      setLoadingModal(false);
    }
  };

  const handleUnlockAgent = async (agent: AssignedAgentRow) => {
    try {
      await apiFetch(`/api/users/${agent.id}/unlock`, { method: 'PATCH' });
      toast.success(`${agent.fullName} unlocked and reset to Active`);
      await loadAgents();
      if (activityModal?.user.id === agent.id) {
        await handleViewAgentActivities(agent.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to unlock agent');
    }
  };

  if (caller?.role !== 'TEAM_LEADER' && caller?.role !== 'ADMIN') {
    return (
      <div className="mk-card rounded-2xl p-8 text-center text-sm text-[var(--fg-muted)]">
        Team &amp; Agent Security access is available to Team Leaders and Admins.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="mk-card rounded-2xl border border-[#00a884]/25 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#00a884]/40 bg-[#00a884]/15 text-[#00a884]">
              <UsersRound className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight sm:text-2xl">
                Team Agents &amp; Security Monitoring
              </h1>
              <p className="mt-1 text-xs text-[var(--fg-muted)] sm:text-sm">
                Inspect login &amp; failed-attempt security logs for each agent under your team, and
                unlock or reset suspended agent accounts.
              </p>
            </div>
          </div>

          <span className="rounded-full border border-[#00a884]/40 bg-[#00a884]/15 px-3 py-1 text-xs font-extrabold text-[#00a884]">
            {agents.length} Assigned Agent{agents.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      <div className="mk-card overflow-hidden rounded-2xl border border-[var(--border)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="bg-[var(--card-2)] text-[11px] uppercase text-[var(--fg-muted)]">
              <tr>
                <th className="px-4 py-3.5">Agent</th>
                <th className="px-4 py-3.5">Login ID</th>
                <th className="px-4 py-3.5">Account Status</th>
                <th className="px-4 py-3.5">Incorrect Passwords</th>
                <th className="px-4 py-3.5">Groups</th>
                <th className="px-4 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[var(--fg-muted)]">
                    Loading assigned agents...
                  </td>
                </tr>
              ) : agents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[var(--fg-muted)]">
                    No agents assigned under your groups yet.
                  </td>
                </tr>
              ) : (
                agents.map((a) => {
                  const isSuspended =
                    a.accountStatus === 'Temp_Suspended' || a.accountStatus === 'Perm_Suspended';
                  return (
                    <tr key={a.id} className="hover:bg-[var(--card-2)]/40">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              a.isOnline ? 'bg-emerald-400' : 'bg-slate-500'
                            }`}
                          />
                          <div>
                            <p className="font-extrabold text-[var(--fg)]">{a.fullName}</p>
                            <p className="text-[10.5px] text-[var(--fg-muted)]">
                              {a.isOnline ? 'Online' : 'Offline'} · {a.activeChatsCount} active chats
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-bold">{a.username || a.email || '—'}</td>
                      <td className="px-4 py-3.5">
                        <AccountStatusBadge status={a.accountStatus} />
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center gap-1 rounded-md bg-red-500/10 px-2 py-0.5 font-bold tabular-nums text-red-400">
                          <ShieldAlert className="h-3 w-3" /> {a.totalFailedAttempts}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {a.groups.length === 0 ? (
                            <span className="text-[var(--fg-muted)]">—</span>
                          ) : (
                            a.groups.map((g) => (
                              <span
                                key={g.id}
                                className="rounded bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--primary)]"
                              >
                                {g.name}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => void handleViewAgentActivities(a.id)}
                            disabled={loadingModal}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-3 py-1.5 text-[11px] font-bold transition hover:border-[#00a884] hover:text-[#00a884]"
                          >
                            <Activity className="h-3.5 w-3.5" />
                            View Agent Activities
                          </button>
                          {isSuspended && (
                            <button
                              type="button"
                              onClick={() => void handleUnlockAgent(a)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 transition hover:bg-amber-400"
                            >
                              <Unlock className="h-3.5 w-3.5" />
                              Unlock / Reset Account
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Agent Login & Security Activity Modal */}
      {activityModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-xs">
          <div className="mk-card my-auto flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#00a884]/30 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--card-2)]/60 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#00a884]/15 text-[#00a884]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold">
                    Agent Activities · {activityModal.user.fullName}
                  </h2>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    {activityModal.user.username || activityModal.user.email} · Complete login
                    audit trail
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActivityModal(null)}
                className="rounded-xl p-2 text-[var(--fg-muted)] hover:bg-[var(--card)] hover:text-[var(--fg)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <SecurityLogsPanel
                totalFailedAttempts={activityModal.totalFailedAttempts}
                summary={activityModal.user}
                logs={activityModal.logs}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
