'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Megaphone,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, getStoredToken } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  createDateRangePreset,
  DateRangePicker,
  type DateRangeValue,
} from '@/components/date-range-picker';
import { ConfirmDeleteModal } from '@/components/confirm-delete-modal';
import { toast } from 'sonner';

interface ContactItem {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  source?: 'ad' | 'organic';
  conversationId?: string | null;
  lastMessageAt?: string | null;
  activeChatAt?: string | null;
  createdAt: string;
}

interface PaginatedContactsResponse {
  items: ContactItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

function formatContactDateTime(iso: string): string {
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

function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseContactsCsvText(text: string): Array<{
  phone: string;
  name?: string;
  email?: string;
  source?: string;
}> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstCols = parseCsvLine(lines[0]).map((c) => c.toLowerCase());
  const looksLikeHeader = firstCols.some((c) =>
    ['phone', 'mobile', 'number', 'whatsapp', 'name', 'email', 'mail'].some((k) => c.includes(k)),
  );

  let phoneIdx = -1;
  let nameIdx = -1;
  let emailIdx = -1;
  let sourceIdx = -1;
  let startIdx = 0;

  if (looksLikeHeader) {
    startIdx = 1;
    firstCols.forEach((col, idx) => {
      if (phoneIdx === -1 && /(phone|mobile|number|whatsapp|contact)/.test(col)) phoneIdx = idx;
      else if (nameIdx === -1 && /name/.test(col)) nameIdx = idx;
      else if (emailIdx === -1 && /mail/.test(col)) emailIdx = idx;
      else if (sourceIdx === -1 && /source/.test(col)) sourceIdx = idx;
    });
  }

  const out: Array<{ phone: string; name?: string; email?: string; source?: string }> = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length === 0) continue;

    let p = phoneIdx >= 0 ? cols[phoneIdx] || '' : '';
    let n = nameIdx >= 0 ? cols[nameIdx] || '' : '';
    let em = emailIdx >= 0 ? cols[emailIdx] || '' : '';
    const src = sourceIdx >= 0 ? cols[sourceIdx] || '' : '';

    if (phoneIdx === -1) {
      // Headerless or unknown headers: detect phone / email / name automatically
      const detectedPhoneIdx = cols.findIndex((c) => c.replace(/[^\d]/g, '').length >= 7);
      if (detectedPhoneIdx === -1) continue;
      p = cols[detectedPhoneIdx];
      const detectedEmailIdx = cols.findIndex((c, idx) => idx !== detectedPhoneIdx && /@/.test(c));
      if (detectedEmailIdx !== -1) em = cols[detectedEmailIdx];
      const detectedNameIdx = cols.findIndex(
        (c, idx) => idx !== detectedPhoneIdx && idx !== detectedEmailIdx && Boolean(c),
      );
      if (detectedNameIdx !== -1) n = cols[detectedNameIdx];
    }

    if (p.replace(/[^\d]/g, '').length >= 7) {
      out.push({
        phone: p,
        ...(n ? { name: n } : {}),
        ...(em ? { email: em } : {}),
        ...(src ? { source: src } : {}),
      });
    }
  }
  return out;
}

export default function ContactsPage() {
  const router = useRouter();
  const { user, socket, can } = useAuthSession();
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [totalContacts, setTotalContacts] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const pageSize = 100;
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'organic' | 'ad'>('all');
  const [dateRange, setDateRange] = useState<DateRangeValue>(() =>
    createDateRangePreset('last_15_days'),
  );
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [addError, setAddError] = useState('');
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ContactItem | null>(null);
  const [deletingContact, setDeletingContact] = useState(false);

  const canWrite = can('contacts', 'write');
  const canImport = can('contacts', 'import');
  const canExport = can('contacts', 'export');
  const canReadInbox = can('inbox', 'read');
  const isAdmin = user?.role === 'ADMIN';
  const showActionsCol = canReadInbox;
  const emptyColSpan = 6 + (showActionsCol ? 1 : 0) + (isAdmin ? 1 : 0);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      q.set('paginated', '1');
      q.set('page', String(page));
      q.set('limit', String(pageSize));
      if (search.trim()) q.set('search', search.trim());
      if (dateRange.from) q.set('from', dateRange.from);
      if (dateRange.to) q.set('to', dateRange.to);
      if (sourceFilter !== 'all') q.set('source', sourceFilter);
      const res = await apiFetch<PaginatedContactsResponse>(`/api/contacts?${q.toString()}`);
      setContacts(res.items);
      setTotalContacts(res.total);
      setTotalPages(res.totalPages);
    } catch {
      // ignore
    }
  }, [search, dateRange, sourceFilter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const refreshContacts = () => void load();
    socket.on('message:new', refreshContacts);
    socket.on('contacts:updated', refreshContacts);
    socket.on('conversation:updated', refreshContacts);
    return () => {
      socket.off('message:new', refreshContacts);
      socket.off('contacts:updated', refreshContacts);
      socket.off('conversation:updated', refreshContacts);
    };
  }, [socket, load]);

  const handleViewChat = async (contact: ContactItem) => {
    try {
      let convId = contact.conversationId;
      if (!convId) {
        const res = await apiFetch<{ conversationId: string }>(
          `/api/contacts/${contact.id}/open-chat`,
          { method: 'POST' },
        );
        convId = res.conversationId;
      }
      router.push(`/inbox?chat=${encodeURIComponent(convId)}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open chat');
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');
    try {
      await apiFetch('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({ phone, name, email }),
      });
      toast.success('Contact saved');
      setShowAdd(false);
      setPhone('');
      setName('');
      setEmail('');
      setAddError('');
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save failed';
      setAddError(msg);
      toast.error(msg);
    }
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
      toast.success(`Loaded ${file.name}`);
    } catch {
      toast.error('Could not read CSV file');
    }
  };

  const handleImport = async () => {
    const rows = parseContactsCsvText(csvText);
    if (rows.length === 0) {
      toast.error('No valid phone numbers found in CSV. Include phone numbers with country code.');
      return;
    }
    setImportingCsv(true);
    try {
      const res = await apiFetch<{
        imported: number;
        skippedDuplicates?: number;
        invalidRows?: number;
      }>('/api/contacts/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      if (res.imported === 0 && res.skippedDuplicates) {
        toast.info(`All ${res.skippedDuplicates} contact(s) are already saved (no duplicates added)`);
      } else {
        toast.success(
          res.skippedDuplicates
            ? `Imported ${res.imported} new contact(s) (${res.skippedDuplicates} already saved skipped)`
            : `Imported ${res.imported} new contact(s)`,
        );
      }
      setShowImport(false);
      setCsvText('');
      setPage(1);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleExport = async () => {
    const token = getStoredToken();
    const q = new URLSearchParams();
    if (search.trim()) q.set('search', search.trim());
    if (dateRange.from) q.set('from', dateRange.from);
    if (dateRange.to) q.set('to', dateRange.to);
    if (sourceFilter !== 'all') q.set('source', sourceFilter);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone) q.set('tz', timeZone);

    const res = await fetch(`/api/contacts/export?${q.toString()}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!res.ok) {
      const errJson = (await res.json().catch(() => null)) as { message?: string } | null;
      toast.error(errJson?.message || 'Export failed');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const datePart =
      dateRange.preset === 'custom' && dateRange.fromDate && dateRange.toDate
        ? `${dateRange.fromDate}-to-${dateRange.toDate}`
        : dateRange.preset;
    a.download =
      sourceFilter === 'all'
        ? `meadowkart-contacts-${datePart}.csv`
        : `meadowkart-contacts-${sourceFilter}-${datePart}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Contacts exported to CSV');
  };

  const confirmDeleteContact = async () => {
    if (!deleteTarget) return;
    setDeletingContact(true);
    try {
      await apiFetch(`/api/contacts/${deleteTarget.id}`, { method: 'DELETE' });
      toast.success('Contact deleted (chat history preserved)');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingContact(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Contacts</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            Manage customer profiles, tags, and deduplicated WhatsApp identities.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canExport && (
            <button
              type="button"
              onClick={handleExport}
              className="mk-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
            >
              <Download className="h-4 w-4 text-[var(--primary)]" /> Export CSV
            </button>
          )}
          {canImport && (
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="mk-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
            >
              <Upload className="h-4 w-4" /> Import CSV
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setAddError('');
                setShowAdd(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" /> Add Contact
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-56 sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--fg-muted)]" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, phone, email..."
              className="mk-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
            />
          </div>
          <DateRangePicker
            value={dateRange}
            onChange={(next) => {
              setDateRange(next);
              setPage(1);
            }}
            align="left"
          />
          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value as 'all' | 'organic' | 'ad');
              setPage(1);
            }}
            className="mk-input rounded-xl px-3 py-2 text-xs font-semibold"
          >
            <option value="all">All Sources</option>
            <option value="organic">Organic</option>
            <option value="ad">Ad</option>
          </select>
        </div>
        <span className="rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-3 py-1.5 text-xs font-bold text-[var(--fg-muted)]">
          Showing {contacts.length === 0 ? 0 : (page - 1) * pageSize + 1}–
          {(page - 1) * pageSize + contacts.length} of {totalContacts}{' '}
          {totalContacts === 1 ? 'contact' : 'contacts'}
        </span>
      </div>

      <div className="mk-card overflow-hidden rounded-2xl">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="bg-[var(--card-2)] text-[10.5px] uppercase text-[var(--fg-muted)]">
              <tr>
                <th className="py-3 pl-3.5 pr-2">Name</th>
                <th className="px-2 py-3">Phone</th>
                <th className="px-2 py-3">Email</th>
                <th className="px-2 py-3">Source</th>
                {showActionsCol && <th className="px-2 py-3">Actions</th>}
                <th className="px-2 py-3 whitespace-nowrap">Created At</th>
                <th className="px-2 py-3 whitespace-nowrap">Active Chat</th>
                {isAdmin && <th className="py-3 pl-2 pr-3.5 text-right">Delete</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {contacts.length === 0 ? (
                <tr>
                  <td
                    colSpan={emptyColSpan}
                    className="px-4 py-8 text-center text-xs text-[var(--fg-muted)]"
                  >
                    No contacts saved in this date range.
                  </td>
                </tr>
              ) : (
                contacts.map((c) => {
                  const isAd = c.source === 'ad';
                  return (
                    <tr key={c.id} className="hover:bg-[var(--card-2)]/40">
                      <td
                        title={c.name || 'Unnamed'}
                        className="max-w-[125px] truncate py-3 pl-3.5 pr-2 font-bold"
                      >
                        {c.name || 'Unnamed'}
                      </td>
                      <td className="px-2 py-3 whitespace-nowrap font-bold text-[11.5px]">
                        {c.phone}
                      </td>
                      <td
                        title={c.email || undefined}
                        className="max-w-[125px] truncate px-2 py-3 font-bold text-[11.5px]"
                      >
                        {c.email || '—'}
                      </td>
                      <td className="px-2 py-3">
                        {isAd ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-[10px] font-extrabold text-violet-400">
                            <Megaphone className="h-3 w-3" />
                            Ad
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-500">
                            Organic
                          </span>
                        )}
                      </td>
                      {showActionsCol && (
                        <td className="px-2 py-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleViewChat(c)}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#00a884]/15 px-2 py-1.5 text-[11px] font-bold text-emerald-700 transition hover:bg-[#00a884]/25 dark:text-[#00a884]"
                            >
                              <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                              View Chat
                            </button>
                          </div>
                        </td>
                      )}
                      <td className="px-2 py-3 whitespace-nowrap font-bold text-[11px]">
                        {formatContactDateTime(c.createdAt)}
                      </td>
                      <td className="px-2 py-3 whitespace-nowrap font-bold text-[11px]">
                        {c.activeChatAt || c.lastMessageAt
                          ? formatContactDateTime((c.activeChatAt || c.lastMessageAt) as string)
                          : '—'}
                      </td>
                      {isAdmin && (
                        <td className="py-3 pl-2 pr-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            title="Delete contact"
                            aria-label="Delete contact"
                            className="inline-flex items-center justify-center rounded-lg bg-red-500/15 p-1.5 text-red-400 transition hover:bg-red-500/25"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom 100-per-page Numbered Pagination */}
        {totalContacts > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--card-2)]/40 px-4 py-3">
            <p className="text-[11px] font-semibold text-[var(--fg-muted)]">
              Page {page} of {totalPages} · {pageSize} contacts per page
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs font-bold text-[var(--fg)] transition hover:border-[#00a884] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              {Array.from({ length: totalPages }, (_, idx) => idx + 1)
                .filter(
                  (num) =>
                    totalPages <= 7 ||
                    num === 1 ||
                    num === totalPages ||
                    Math.abs(num - page) <= 1,
                )
                .map((num, idx, arr) => {
                  const prev = arr[idx - 1];
                  const showGap = prev !== undefined && num - prev > 1;
                  return (
                    <React.Fragment key={num}>
                      {showGap && (
                        <span className="px-1 text-xs font-bold text-[var(--fg-muted)]">...</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPage(num)}
                        className={`h-8 min-w-8 rounded-lg px-2.5 text-xs font-extrabold tabular-nums transition ${
                          num === page
                            ? 'bg-[#00a884] text-white shadow-xs'
                            : 'border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] hover:border-[#00a884]'
                        }`}
                      >
                        {num}
                      </button>
                    </React.Fragment>
                  );
                })}
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs font-bold text-[var(--fg)] transition hover:border-[#00a884] disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl p-5 sm:p-6">
            <h3 className="text-base font-bold">Add Contact</h3>
            {addError && (
              <div className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-500 dark:text-red-400">
                {addError}
              </div>
            )}
            <form onSubmit={handleAdd} className="mt-4 space-y-3">
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Phone (+919876543210)"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full Name"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white">
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">Import Contacts (CSV)</h3>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-3 py-1.5 text-xs font-bold hover:border-[#00a884]">
                <Upload className="h-3.5 w-3.5 text-[#00a884]" />
                <span>Upload .csv File</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCsvFileSelect}
                  className="hidden"
                />
              </label>
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--fg-muted)]">
              Upload a CSV file or paste rows below (supports both <code className="font-mono">Name,Phone,Email</code> and <code className="font-mono">phone,name,email</code> formats). Existing numbers are skipped automatically.
            </p>
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={'Name,Phone,Email\nAarav Sharma,+919876543210,aarav@example.com'}
              className="mk-input mt-3 w-full rounded-xl p-3 font-mono text-xs"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importingCsv}
                onClick={handleImport}
                className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {importingCsv ? 'Importing...' : 'Import Contacts'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Delete Contact Confirmation Modal */}
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Are you sure?"
        subtitle="Do you want to delete this contact?"
        itemLabel={deleteTarget?.name || 'Unnamed'}
        itemSubLabel={deleteTarget?.phone}
        deletedSummary={['Only this contact number and contact details will be deleted.']}
        preservedSummary={['Chat history and messages in Inbox will NOT be deleted.']}
        confirmLabel={deletingContact ? 'Deleting...' : 'Delete Contact'}
        cancelLabel="No, Cancel"
        loading={deletingContact}
        onCancel={() => !deletingContact && setDeleteTarget(null)}
        onConfirm={confirmDeleteContact}
      />
    </div>
  );
}
