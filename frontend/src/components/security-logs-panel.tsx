'use client';

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Laptop,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';

export type LoginAuditEventType =
  | 'LOGIN_SUCCESS'
  | 'FAILED_PASSWORD'
  | 'TEMP_SUSPENDED'
  | 'PERM_SUSPENDED'
  | 'ACCOUNT_UNLOCKED';

export interface LoginAuditLogItem {
  id: string;
  userId: string;
  timestamp: string;
  ipAddress: string;
  deviceInfo: string;
  eventType: LoginAuditEventType;
  details?: string | null;
  user?: {
    id: string;
    fullName: string;
    username: string | null;
    email: string | null;
    role: string;
    accountStatus?: string;
  };
}

export interface SecurityStatusSummary {
  accountStatus: 'Active' | 'Temp_Suspended' | 'Perm_Suspended';
  failedAttemptsCount: number;
  lockoutTier: number;
  suspendedUntil: string | null;
  passwordChangedAt: string;
  role?: string;
}

export function AccountStatusBadge({ status }: { status?: string }) {
  if (status === 'Perm_Suspended') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-0.5 text-[10.5px] font-extrabold text-red-400">
        <Lock className="h-3 w-3" /> Perm Suspended
      </span>
    );
  }
  if (status === 'Temp_Suspended') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-extrabold text-amber-500">
        <AlertTriangle className="h-3 w-3" /> Temp Suspended
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-extrabold text-emerald-500">
      <CheckCircle2 className="h-3 w-3" /> Active
    </span>
  );
}

function EventTypeBadge({ eventType }: { eventType: LoginAuditEventType }) {
  switch (eventType) {
    case 'LOGIN_SUCCESS':
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-extrabold text-emerald-500">
          <CheckCircle2 className="h-3 w-3" /> LOGIN SUCCESS
        </span>
      );
    case 'FAILED_PASSWORD':
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2 py-0.5 text-[10.5px] font-extrabold text-red-400">
          <AlertTriangle className="h-3 w-3" /> FAILED PASSWORD
        </span>
      );
    case 'TEMP_SUSPENDED':
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-extrabold text-amber-500">
          <ShieldAlert className="h-3 w-3" /> TEMP SUSPENDED
        </span>
      );
    case 'PERM_SUSPENDED':
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-red-600/20 px-2 py-0.5 text-[10.5px] font-extrabold text-red-400">
          <Lock className="h-3 w-3" /> PERM SUSPENDED
        </span>
      );
    case 'ACCOUNT_UNLOCKED':
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-extrabold text-sky-400">
          <Unlock className="h-3 w-3" /> ACCOUNT UNLOCKED
        </span>
      );
  }
}

export function SecurityLogsPanel({
  totalFailedAttempts,
  summary,
  logs,
  showUserColumn = false,
  emptyText = 'No login security events recorded yet.',
}: {
  totalFailedAttempts: number;
  summary?: SecurityStatusSummary | null;
  logs: LoginAuditLogItem[];
  showUserColumn?: boolean;
  emptyText?: string;
}) {
  const daysLeft =
    summary && summary.role !== 'ADMIN'
      ? Math.max(
          0,
          Math.ceil(
            (new Date(summary.passwordChangedAt).getTime() +
              15 * 24 * 60 * 60 * 1000 -
              Date.now()) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : null;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="mk-card-2 rounded-2xl border border-red-500/25 p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--fg-muted)]">
            <span>Total Incorrect Password Attempts</span>
            <ShieldAlert className="h-4 w-4 text-red-400" />
          </div>
          <p className="mt-1.5 text-2xl font-black tabular-nums text-red-400">
            {totalFailedAttempts}
          </p>
        </div>

        {summary && (
          <div className="mk-card-2 rounded-2xl border border-[var(--border)] p-4">
            <div className="flex items-center justify-between text-xs font-bold text-[var(--fg-muted)]">
              <span>Account Security Status</span>
              <ShieldCheck className="h-4 w-4 text-[#00a884]" />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <AccountStatusBadge status={summary.accountStatus} />
              {summary.lockoutTier > 0 && (
                <span className="text-[11px] font-semibold text-amber-400">
                  Tier {summary.lockoutTier} Watch
                </span>
              )}
            </div>
          </div>
        )}

        {summary && (
          <div className="mk-card-2 rounded-2xl border border-[var(--border)] p-4">
            <div className="flex items-center justify-between text-xs font-bold text-[var(--fg-muted)]">
              <span>Password Age / Policy</span>
              <KeyRound className="h-4 w-4 text-amber-400" />
            </div>
            <p className="mt-1.5 text-xs font-bold text-[var(--fg)]">
              Changed {new Date(summary.passwordChangedAt).toLocaleDateString('en-IN')}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              {summary.role === 'ADMIN'
                ? 'Admin exempt from expiration'
                : daysLeft !== null
                  ? `${daysLeft} day(s) left before 15-day expiry`
                  : '15-day rotation policy'}
            </p>
          </div>
        )}
      </div>

      <div className="mk-card overflow-hidden rounded-2xl border border-[var(--border)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="bg-[var(--card-2)] text-[11px] uppercase text-[var(--fg-muted)]">
              <tr>
                {showUserColumn && <th className="px-4 py-3">User</th>}
                <th className="px-4 py-3">Event Type</th>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">IP Address</th>
                <th className="px-4 py-3">Device Info</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {logs.length === 0 ? (
                <tr>
                  <td
                    colSpan={showUserColumn ? 6 : 5}
                    className="px-4 py-8 text-center text-xs text-[var(--fg-muted)]"
                  >
                    {emptyText}
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-[var(--card-2)]/40">
                    {showUserColumn && (
                      <td className="px-4 py-3 font-bold">
                        {log.user?.fullName || 'Unknown'}
                        <span className="ml-1.5 text-[10px] font-semibold text-[var(--fg-muted)]">
                          ({log.user?.role?.replace('_', ' ') || 'USER'})
                        </span>
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <EventTypeBadge eventType={log.eventType} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-bold">
                      {new Date(log.timestamp).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: true,
                      })}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">{log.ipAddress}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <Laptop className="h-3.5 w-3.5 text-[var(--primary)]" />
                        {log.deviceInfo}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[var(--fg-muted)]">{log.details || '—'}</td>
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
