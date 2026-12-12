'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, History, Search } from 'lucide-react';
import { apiFetch, getStoredToken } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';

interface AuditRow {
  id: string;
  actorUsername: string;
  actorRole: string;
  action: string;
  category: string;
  targetType: string | null;
  targetId: string | null;
  browser: string | null;
  os: string | null;
  ipAddress: string | null;
  metadata: unknown;
  createdAt: string;
}

export default function AuditLogsPage() {
  const { user, can } = useAuthSession();
  const [items, setItems] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (category) q.set('category', category);
      if (search.trim()) q.set('search', search.trim());
      const res = await apiFetch<{ items: AuditRow[]; total: number }>(
        `/api/audit-logs?${q.toString()}`,
      );
      setItems(res.items);
      setTotal(res.total);
    } catch {
      // ignore
    }
  }, [category, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async () => {
    const token = getStoredToken();
    const res = await fetch('/api/audit-logs/export', {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meadowkart-audit-logs.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const isPendingApproval = user?.role !== 'ADMIN' && Boolean(user?.pendingAdminApproval);

  if (user && (isPendingApproval || !can('audit_logs', 'read'))) {
    return (
      <div className="mk-card rounded-2xl p-8 text-center text-xs font-semibold text-[var(--fg-muted)]">
        System Audit Logs are locked. Admin approval &amp; Audit Logs permission are required.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">System Audit Logs</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            Complete trail of every login, session termination, permission update, routing, reply, takeover & admin action ({total} events).
          </p>
        </div>
        {user?.role === 'ADMIN' && (
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--primary)] px-4 py-2.5 text-xs font-bold text-white"
          >
            <Download className="h-4 w-4" /> Export CSV (Admin)
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--fg-muted)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action, actor, target..."
            className="mk-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="mk-input rounded-xl px-3 py-2 text-xs font-semibold"
        >
          <option value="">All Categories</option>
          <option value="SESSION">SESSION</option>
          <option value="SECURITY">SECURITY</option>
          <option value="ADMIN">ADMIN</option>
          <option value="GROUPS">GROUPS</option>
          <option value="ROUTING">ROUTING</option>
          <option value="INBOX">INBOX</option>
          <option value="CONTACTS">CONTACTS</option>
          <option value="WHATSAPP">WHATSAPP</option>
          <option value="BROADCASTS">BROADCASTS</option>
          <option value="SETTINGS">SETTINGS</option>
        </select>
      </div>

      <div className="mk-card overflow-hidden rounded-2xl">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="bg-[var(--card-2)] text-[11px] uppercase text-[var(--fg-muted)]">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">Device / IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {items.map((a) => (
                <tr key={a.id} className="hover:bg-[var(--card-2)]/40">
                  <td className="px-4 py-3 whitespace-nowrap">
                    {new Date(a.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-bold">{a.actorUsername}</span>{' '}
                    <span className="text-[10px] text-[var(--fg-muted)]">({a.actorRole})</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--primary)]">
                      {a.category}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold">{a.action}</td>
                  <td className="px-4 py-3 text-[var(--fg-muted)]">
                    {a.targetType ? `${a.targetType}:${a.targetId?.slice(0, 8)}` : '—'}
                  </td>
                  <td className="px-4 py-3 text-[11px] text-[var(--fg-muted)]">
                    {a.browser ? `${a.browser} · ${a.os} · ${a.ipAddress}` : a.ipAddress || 'System'}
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
