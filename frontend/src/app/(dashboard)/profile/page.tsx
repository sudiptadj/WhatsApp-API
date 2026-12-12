'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  KeyRound,
  Laptop,
  LogOut,
  Palette,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, formatDuration } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { AppearanceCard } from '@/components/appearance-card';
import {
  SecurityLogsPanel,
  type LoginAuditLogItem,
  type SecurityStatusSummary,
} from '@/components/security-logs-panel';
import { toast } from 'sonner';

interface MyActivitySession {
  id: string;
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

export default function ProfilePage() {
  const { user, logout } = useAuthSession();
  const isPendingApproval = user?.role !== 'ADMIN' && Boolean(user?.pendingAdminApproval);
  const [loggingOut, setLoggingOut] = useState(false);
  const [tab, setTab] = useState<'activities' | 'security' | 'appearance' | 'password'>(
    'activities',
  );
  const [totalOnlineSeconds, setTotalOnlineSeconds] = useState(0);
  const [sessions, setSessions] = useState<MyActivitySession[]>([]);
  const [securityTotalFailed, setSecurityTotalFailed] = useState(0);
  const [securitySummary, setSecuritySummary] = useState<SecurityStatusSummary | null>(null);
  const [securityLogs, setSecurityLogs] = useState<LoginAuditLogItem[]>([]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [saving, setSaving] = useState(false);

  const loadSecurityLogs = () => {
    void apiFetch<{
      totalFailedAttempts: number;
      user: SecurityStatusSummary;
      logs: LoginAuditLogItem[];
    }>('/api/users/me/security-logs')
      .then((res) => {
        setSecurityTotalFailed(res.totalFailedAttempts);
        setSecuritySummary(res.user);
        setSecurityLogs(res.logs);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    void apiFetch<{ totalOnlineSeconds: number; sessions: MyActivitySession[] }>('/api/sessions/me')
      .then((res) => {
        setTotalOnlineSeconds(res.totalOnlineSeconds);
        setSessions(res.sessions);
      })
      .catch(() => undefined);
    loadSecurityLogs();
  }, []);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setPasswordError('');
    try {
      await apiFetch('/api/auth/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      toast.success('Password updated successfully');
      setCurrentPassword('');
      setNewPassword('');
      loadSecurityLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update password';
      setPasswordError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {isPendingApproval && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-5 py-3.5 text-xs">
          <Clock className="h-4 w-4 shrink-0 text-amber-500" />
          <p className="font-bold text-amber-500">
            Waiting for Admin Approval · Read-Only Activities View (Editing &amp; password changes are locked until approved)
          </p>
        </div>
      )}

      {user?.impersonatedByAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-500/40 bg-violet-500/10 px-5 py-3.5 text-xs">
          <div className="space-y-0.5">
            <p className="font-extrabold text-violet-300">
              Admin Portal Preview Active · Viewing as {user.fullName} ({user.role.replace('_', ' ')})
            </p>
            <p className="text-[11px] text-[var(--fg-muted)]">
              Click <strong>Logout</strong> below to return immediately to{' '}
              <strong>{user.impersonatedByAdmin.fullName}</strong>&apos;s Admin Portal without signing out.
            </p>
          </div>
          <button
            type="button"
            disabled={loggingOut}
            onClick={() => {
              setLoggingOut(true);
              void logout().finally(() => setLoggingOut(false));
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            {loggingOut ? 'Returning...' : 'Logout (Back to Admin)'}
          </button>
        </div>
      )}

      {/* Header Card */}
      <div className="mk-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-6">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--primary)] text-lg font-extrabold text-white">
            {user?.fullName.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <h1 className="text-xl font-extrabold">{user?.fullName}</h1>
            <p className="text-xs text-[var(--fg-muted)]">
              {user?.identifierType}: <span className="font-mono">{user?.username || user?.email}</span> · Role:{' '}
              <strong>{user?.role}</strong>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="mk-card-2 flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs">
            <Clock className="h-4 w-4 text-[var(--primary)]" />
            <span>
              Total Recorded Online Time:{' '}
              <strong className="tabular-nums">{formatDuration(totalOnlineSeconds)}</strong>
            </span>
          </div>
          <button
            type="button"
            disabled={loggingOut}
            onClick={() => {
              setLoggingOut(true);
              void logout().finally(() => setLoggingOut(false));
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-extrabold transition disabled:opacity-50 ${
              user?.impersonatedByAdmin
                ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                : 'border border-red-500/35 bg-red-500/15 text-red-400 hover:bg-red-500/25'
            }`}
          >
            <LogOut className="h-3.5 w-3.5" />
            {user?.impersonatedByAdmin
              ? loggingOut
                ? 'Switching...'
                : 'Logout'
              : loggingOut
                ? 'Signing out...'
                : 'Logout'}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('activities')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            tab === 'activities'
              ? 'bg-[var(--primary)] text-white'
              : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
          }`}
        >
          <Activity className="h-4 w-4" />
          User Activities
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('security');
            loadSecurityLogs();
          }}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            tab === 'security'
              ? 'bg-[var(--primary)] text-white'
              : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
          }`}
        >
          <ShieldAlert className="h-4 w-4" />
          Login &amp; Security Logs
        </button>
        <button
          type="button"
          onClick={() => setTab('appearance')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            tab === 'appearance'
              ? 'bg-[var(--primary)] text-white'
              : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
          }`}
        >
          <Palette className="h-4 w-4" />
          Appearance
        </button>
        <button
          type="button"
          onClick={() => setTab('password')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            tab === 'password'
              ? 'bg-[var(--primary)] text-white'
              : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
          }`}
        >
          <KeyRound className="h-4 w-4" />
          Change Password
        </button>
      </div>

      {tab === 'activities' ? (
        <div className="mk-card overflow-hidden rounded-2xl">
          <div className="border-b border-[var(--border)] px-5 py-4">
            <h2 className="text-sm font-bold">My Session & Activity History</h2>
            <p className="text-xs text-[var(--fg-muted)]">
              Login time, logout time, Browser Closed events, device/browser details, and online duration.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="bg-[var(--card-2)] text-[11px] uppercase text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-3">Status / Reason</th>
                  <th className="px-4 py-3">Device & Browser</th>
                  <th className="px-4 py-3">IP Address</th>
                  <th className="px-4 py-3">Login Time</th>
                  <th className="px-4 py-3">Logout Time</th>
                  <th className="px-4 py-3">Online Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-[var(--card-2)]/50">
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          s.isActive
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : s.logoutReason === 'BROWSER_CLOSED'
                              ? 'bg-amber-500/15 text-amber-400'
                              : s.logoutReason === 'SECOND_LOGIN_ATTEMPT' || s.logoutReason === 'FORCE_LOGOUT'
                                ? 'bg-red-500/15 text-red-400'
                                : 'bg-slate-500/15 text-[var(--fg-muted)]'
                        }`}
                      >
                        {s.logoutReason.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Laptop className="h-3.5 w-3.5 text-[var(--primary)]" />
                        <span>
                          {s.browser} · {s.os} ({s.deviceType})
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">{s.ipAddress}</td>
                    <td className="px-4 py-3">{new Date(s.loginAt).toLocaleString()}</td>
                    <td className="px-4 py-3">
                      {s.logoutAt ? new Date(s.logoutAt).toLocaleString() : 'Active now'}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold tabular-nums">
                      {formatDuration(s.onlineDurationSeconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'security' ? (
        <SecurityLogsPanel
          totalFailedAttempts={securityTotalFailed}
          summary={securitySummary}
          logs={securityLogs}
        />
      ) : tab === 'appearance' ? (
        isPendingApproval ? (
          <div className="mk-card max-w-md rounded-2xl p-6 text-xs text-[var(--fg-muted)]">
            <h2 className="text-base font-bold text-[var(--fg)]">Appearance (Locked)</h2>
            <p className="mt-2">
              Theme and appearance changes remain locked in Read-Only mode until Admin approves your account.
            </p>
          </div>
        ) : (
          <AppearanceCard />
        )
      ) : (
        <div className="mk-card max-w-md rounded-2xl p-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[var(--primary)]" />
            <h2 className="text-base font-bold">Update Password</h2>
          </div>
          {isPendingApproval ? (
            <p className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs font-semibold text-amber-500">
              Waiting for Admin Approval — Password changes are disabled in Read-Only mode until Admin approves your account.
            </p>
          ) : user?.impersonatedByAdmin ? (
            <p className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--card-2)] p-3.5 text-xs text-[var(--fg-muted)]">
              Password changes are disabled while previewing another member&apos;s portal. Click{' '}
              <strong>Logout</strong> above to return to Admin Portal first.
            </p>
          ) : (
            <>
              {passwordError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs font-semibold text-red-400"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{passwordError}</span>
                </div>
              )}
              <form onSubmit={handlePasswordChange} className="mt-4 space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--fg-muted)]">
                Current Password
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--fg-muted)]">
                New Password (min 6 chars)
              </label>
              <input
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[var(--primary)] px-5 py-2.5 text-sm font-bold text-white hover:bg-[var(--primary-hover)] disabled:opacity-60"
            >
              {saving ? 'Updating...' : 'Change Password'}
            </button>
          </form>
            </>
          )}
        </div>
      )}
    </div>
  );
}
