'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Inbox,
  Lock,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import type { LoginIdentifierType } from '@meadowkart/shared';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { toast } from 'sonner';

interface CreatedAgentRow {
  id: string;
  fullName: string;
  role?: 'AGENT' | 'TEAM_LEADER';
  identifierType: LoginIdentifierType;
  username: string | null;
  email: string | null;
  pendingAdminApproval: boolean;
  isActive: boolean;
  createdAt: string;
  approvedAt: string | null;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export default function CreateAgentPage() {
  const { user, socket, can } = useAuthSession();
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'AGENT' | 'TEAM_LEADER'>('AGENT');
  const [identifierType, setIdentifierType] = useState<LoginIdentifierType>('USERNAME');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [successBanner, setSuccessBanner] = useState('');
  const [createdAgents, setCreatedAgents] = useState<CreatedAgentRow[]>([]);

  const canRead = can('create_agent', 'read');
  const canCreate = can('create_agent', 'write');

  const loadCreatedAgents = useCallback(async () => {
    if (!canRead) return;
    try {
      const list = await apiFetch<CreatedAgentRow[]>('/api/users/created-agents');
      setCreatedAgents(list);
    } catch {
      // ignore
    }
  }, [canRead]);

  useEffect(() => {
    void loadCreatedAgents();
  }, [loadCreatedAgents]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => void loadCreatedAgents();
    socket.on('team:agent_approved', refresh);
    return () => {
      socket.off('team:agent_approved', refresh);
    };
  }, [socket, loadCreatedAgents]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) {
      toast.error('You only have view access. Ask Admin for Create Agent write permission.');
      return;
    }
    setSubmitting(true);
    setSuccessBanner('');
    try {
      const res = await apiFetch<{ message?: string }>('/api/users/delegated-agent', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          role,
          identifierType,
          username: identifierType === 'USERNAME' ? username.trim() : undefined,
          email: email.trim() || undefined,
          password,
        }),
      });
      const msg = res.message || `${role === 'TEAM_LEADER' ? 'Team Leader' : 'Agent'} created successfully. Waiting for Admin approval.`;
      setSuccessBanner(msg);
      toast.success(msg);
      setFullName('');
      setRole('AGENT');
      setUsername('');
      setEmail('');
      setPassword('');
      await loadCreatedAgents();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create agent');
    } finally {
      setSubmitting(false);
    }
  };

  if (!user || !canRead) {
    return (
      <div className="mk-card rounded-2xl p-8 text-center text-sm text-[var(--fg-muted)]">
        Agent creation permission is required to open this page.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="mk-card rounded-2xl border border-[#00a884]/25 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#00a884]/40 bg-[#00a884]/15 text-[#00a884]">
              <UserPlus className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight sm:text-2xl">
                Create Agent / Team Leader
              </h1>
              <p className="mt-1 text-xs text-[var(--fg-muted)] sm:text-sm">
                Add a new Agent or Team Leader with login details. Until Admin approves, they can
                view Dashboard, Inbox (with 0 incoming messages), and their own Profile Activities
                in Read-Only mode (workspace-wide Audit Logs stay locked).
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-[11px] font-bold text-amber-500">
            <Inbox className="h-3.5 w-3.5" /> Read-Only &amp; No Messages Until Approved
          </span>
        </div>
      </div>

      {successBanner && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs text-emerald-500 sm:text-sm"
        >
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-extrabold">{successBanner}</p>
            <p className="mt-0.5 text-xs opacity-90">
              On login, their Dashboard will show &quot;Waiting for Admin Approval&quot;. No incoming
              messages will route to them and actions remain disabled until Admin approves.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mk-card space-y-5 rounded-2xl p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
              Full Name
            </label>
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Riya Sen"
              required
              disabled={!canCreate || submitting}
              className="mk-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
              Account Role
            </label>
            <select
              aria-label="Account Role"
              value={role}
              onChange={(e) => setRole(e.target.value as 'AGENT' | 'TEAM_LEADER')}
              disabled={!canCreate || submitting}
              className="mk-input w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold"
            >
              <option value="AGENT">Agent</option>
              <option value="TEAM_LEADER">Team Leader (TL)</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
              Login ID Type
            </label>
            <select
              aria-label="Login ID Type"
              value={identifierType}
              onChange={(e) => setIdentifierType(e.target.value as LoginIdentifierType)}
              disabled={!canCreate || submitting}
              className="mk-input w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold"
            >
              <option value="USERNAME">Username</option>
              <option value="EMAIL">Email ID</option>
            </select>
          </div>

          {identifierType === 'USERNAME' ? (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
                Username
              </label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. agent_riya"
                required
                disabled={!canCreate || submitting}
                className="mk-input w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
                Email ID
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="agent@meadowkart.com"
                required
                disabled={!canCreate || submitting}
                className="mk-input w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold"
              />
            </div>
          )}

          {identifierType === 'USERNAME' && (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
                Email ID (Optional)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="agent@meadowkart.com"
                disabled={!canCreate || submitting}
                className="mk-input w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold"
              />
            </div>
          )}

          <div className={identifierType === 'EMAIL' ? 'sm:col-span-2' : ''}>
            <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
              Password
            </label>
            <input
              type="password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 6 characters"
              required
              disabled={!canCreate || submitting}
              className="mk-input w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card-2)]/50 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-[var(--fg-muted)]">
            <Lock className="h-4 w-4 text-amber-500" />
            <span>
              Role, device limit, and extra feature permissions stay locked until Admin approval.
            </span>
          </div>
          <button
            type="submit"
            disabled={!canCreate || submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-[#00a884] px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-[#008f6f] disabled:opacity-50"
          >
            <UserPlus className="h-4 w-4" />
            {submitting
              ? 'Creating...'
              : role === 'TEAM_LEADER'
                ? 'Create Team Leader'
                : 'Create Agent'}
          </button>
        </div>
      </form>

      <div className="mk-card overflow-hidden rounded-2xl border border-[var(--border)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--card-2)]/60 px-5 py-3.5">
          <h2 className="text-sm font-extrabold">Accounts Created by You</h2>
          <span className="rounded-full bg-[var(--card)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--fg-muted)]">
            {createdAgents.length} total
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="bg-[var(--card-2)] text-[11px] uppercase text-[var(--fg-muted)]">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Login ID</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Access</th>
                <th className="px-4 py-3">Created At</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {createdAgents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-[var(--fg-muted)]">
                    No agents or team leaders created by your account yet.
                  </td>
                </tr>
              ) : (
                createdAgents.map((a) => (
                  <tr key={a.id} className="hover:bg-[var(--card-2)]/40">
                    <td className="px-4 py-3 font-bold">{a.fullName}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          a.role === 'TEAM_LEADER'
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                            : 'border-sky-500/40 bg-sky-500/15 text-sky-400'
                        }`}
                      >
                        {a.role === 'TEAM_LEADER' ? 'Team Leader' : 'Agent'}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-bold">
                      {a.identifierType === 'USERNAME' ? a.username || '—' : a.email || '—'}
                    </td>
                    <td className="px-4 py-3 font-bold">{a.email || '—'}</td>
                    <td className="px-4 py-3">
                      {a.pendingAdminApproval ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[10.5px] font-bold text-amber-500">
                          <Inbox className="h-3 w-3" /> Read-Only (No Messages)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-[10.5px] font-bold text-emerald-500">
                          <ShieldCheck className="h-3 w-3" /> Approved by Admin
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-bold">
                      {formatDateTime(a.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      {a.pendingAdminApproval ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-extrabold text-amber-500">
                          <Clock className="h-3 w-3" /> Pending Approval
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-extrabold text-emerald-500">
                          <CheckCircle2 className="h-3 w-3" /> Approved
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
