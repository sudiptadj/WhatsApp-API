'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Check,
  Clock,
  Copy,
  FilePlus2,
  Paperclip,
  Search,
  Slash,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  createDateRangePreset,
  DateRangePicker,
  type DateRangeValue,
} from '@/components/date-range-picker';
import { WhatsAppMobilePreview, type PreviewMediaType } from '@/components/whatsapp-mobile-preview';
import { MediaAttachmentPicker } from '@/components/interactive-buttons-builder';
import { ConfirmDeleteModal } from '@/components/confirm-delete-modal';
import { toast } from 'sonner';

interface QuickReplyCreator {
  id: string;
  fullName: string;
  role: string;
  username?: string | null;
  email?: string | null;
}

interface QuickReplyRow {
  id: string;
  title: string;
  shortcut?: string | null;
  category: string;
  kind: string;
  contentText?: string | null;
  mediaUrl?: string | null;
  mediaType?: string | null;
  filename?: string | null;
  createdAt: string;
  createdBy?: QuickReplyCreator | null;
}

const CATEGORIES = ['all', 'general', 'greeting', 'orders', 'support', 'sales', 'payment'] as const;

export default function QuickRepliesPage() {
  const { user, socket, can } = useAuthSession();
  const isAdmin = user?.role === 'ADMIN';
  const canWrite = can('quick_replies', 'write');

  const [dateRange, setDateRange] = useState<DateRangeValue>(() =>
    createDateRangePreset('all_time'),
  );
  const [categoryFilter, setCategoryFilter] = useState<(typeof CATEGORIES)[number]>('all');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<QuickReplyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state (available to Admin, Team Leader, AND Agent!)
  const [title, setTitle] = useState('');
  const [shortcut, setShortcut] = useState('');
  const [category, setCategory] = useState<'general' | 'greeting' | 'orders' | 'support' | 'sales' | 'payment'>('general');
  const [contentText, setContentText] = useState('');
  const [mediaType, setMediaType] = useState<PreviewMediaType>('none');
  const [mediaUrl, setMediaUrl] = useState('');
  const [filename, setFilename] = useState('');
  const [mimeType, setMimeType] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<QuickReplyRow | null>(null);
  const [deletingReply, setDeletingReply] = useState(false);

  const loadReplies = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (dateRange.from) q.set('from', dateRange.from);
      if (dateRange.to) q.set('to', dateRange.to);
      if (categoryFilter !== 'all') q.set('category', categoryFilter);
      if (search.trim()) q.set('search', search.trim());
      const rows = await apiFetch<QuickReplyRow[]>(`/api/quick-replies?${q.toString()}`);
      setItems(rows);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [dateRange.from, dateRange.to, categoryFilter, search]);

  useEffect(() => {
    void loadReplies();
  }, [loadReplies]);

  useEffect(() => {
    if (!socket) return;
    const onUpdated = () => void loadReplies();
    socket.on('quick_replies:updated', onUpdated);
    return () => {
      socket.off('quick_replies:updated', onUpdated);
    };
  }, [socket, loadReplies]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/quick-replies', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          shortcut: shortcut.trim() || undefined,
          category,
          kind: 'text',
          contentText: contentText.trim() || undefined,
          mediaUrl: mediaType !== 'none' ? mediaUrl.trim() || undefined : undefined,
          mediaType: mediaType !== 'none' ? mimeType || mediaType : undefined,
          filename: mediaType !== 'none' ? filename || undefined : undefined,
        }),
      });
      toast.success('Quick Reply template saved! Type "/" in Inbox to use it.');
      setTitle('');
      setShortcut('');
      setContentText('');
      setMediaType('none');
      setMediaUrl('');
      setFilename('');
      setMimeType('');
      setShowCreate(false);
      await loadReplies();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save Quick Reply');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!isAdmin || !deleteTarget) return;
    setDeletingReply(true);
    try {
      await apiFetch(`/api/quick-replies/${deleteTarget.id}`, { method: 'DELETE' });
      toast.success(`Deleted "${deleteTarget.title}"`);
      setDeleteTarget(null);
      await loadReplies();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingReply(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success('Quick reply copied');
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      toast.error('Copy failed');
    }
  };

  const counts = useMemo(() => {
    const withMedia = items.filter((i) => Boolean(i.mediaUrl)).length;
    const withShortcut = items.filter((i) => Boolean(i.shortcut)).length;
    return { total: items.length, withMedia, withShortcut };
  }, [items]);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#00a884]/30 bg-[#00a884]/15 text-[#00a884]">
            <BookmarkCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Saved Quick Replies
            </h1>
            <p className="text-xs sm:text-sm text-[var(--fg-muted)]">
              Create canned response templates &amp; use <code className="text-[#00a884] font-bold">/shortcut</code> in Inbox.
              Agents &amp; Team Leaders can create; only Admins can delete.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!showCreate && <DateRangePicker value={dateRange} onChange={setDateRange} />}
          {canWrite && (
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold shadow-sm transition ${
                showCreate
                  ? 'mk-card text-[var(--fg)]'
                  : 'bg-[#00a884] text-white hover:bg-[#008f6f]'
              }`}
            >
              {showCreate ? <X className="h-4 w-4" /> : <FilePlus2 className="h-4 w-4" />}
              {showCreate ? 'Close Studio' : 'Create Quick Reply'}
            </button>
          )}
        </div>
      </div>

      {/* Create Quick Reply Studio with Live Mobile Preview */}
      {showCreate ? (
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <form
            onSubmit={handleCreate}
            className="mk-card rounded-2xl p-5 sm:p-6 space-y-4 lg:col-span-7"
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div>
                <h2 className="text-base font-extrabold">New Saved Quick Reply Template</h2>
                <p className="text-xs text-[var(--fg-muted)]">
                  Saved with your account name so Admin can audit team contributions.
                </p>
              </div>
              <span className="rounded-lg bg-[#00a884]/15 px-2.5 py-1 text-[10px] font-extrabold text-[#00a884]">
                Available to All Agents
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                  Template Title *
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  placeholder="e.g. Order Dispatch Update"
                  className="mk-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                  Slash Shortcut (Optional)
                </label>
                <div className="relative">
                  <Slash className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#00a884]" />
                  <input
                    value={shortcut}
                    onChange={(e) => setShortcut(e.target.value.replace(/^\/+/, '').replace(/\s+/g, '_'))}
                    placeholder="dispatch"
                    className="mk-input w-full rounded-xl py-2 pl-8 pr-3 font-mono text-xs"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                Category
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.filter((c) => c !== 'all').map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold capitalize transition ${
                      category === cat
                        ? 'bg-[#00a884] text-white'
                        : 'mk-card-2 text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-bold text-[var(--fg-muted)]">
                  Reply Message Text *
                </label>
                <button
                  type="button"
                  onClick={() => setContentText((prev) => `${prev}${prev ? ' ' : ''}{{contact.name}}`)}
                  className="rounded-lg bg-[#00a884]/15 px-2 py-0.5 text-[10px] font-bold text-[#00a884]"
                >
                  + Insert Customer Name
                </button>
              </div>
              <textarea
                rows={4}
                value={contentText}
                onChange={(e) => setContentText(e.target.value)}
                required={!mediaUrl}
                placeholder="Hi {{contact.name}}, thank you for contacting MeadowKart! Here is your update..."
                className="mk-input w-full rounded-xl p-3 text-xs leading-relaxed"
              />
            </div>

            <MediaAttachmentPicker
              mediaType={mediaType}
              mediaUrl={mediaUrl}
              filename={filename}
              optionalLabel="Optional Quick Reply Media Attachment"
              onChange={(next) => {
                setMediaType(next.mediaType);
                setMediaUrl(next.mediaUrl);
                setFilename(next.filename);
                setMimeType(next.mimeType || '');
              }}
            />

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#00a884] py-3 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f] disabled:opacity-50"
            >
              <BookmarkCheck className="h-4 w-4" />
              {submitting ? 'Saving Quick Reply...' : 'Save Quick Reply Template'}
            </button>
          </form>

          <div className="lg:sticky lg:top-4 lg:col-span-5">
            <WhatsAppMobilePreview
              recipientLabel={title.trim() || 'Quick Reply Preview'}
              statusSubtitle={shortcut ? `/${shortcut} · ${category}` : category}
              mediaType={mediaType}
              mediaUrl={mediaUrl}
              mediaFilename={filename || 'Attachment.pdf'}
              bodyText={contentText}
              captionLabel="Live Quick Reply Preview"
            />
          </div>
        </div>
      ) : (
        <>
          {/* Summary Strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="mk-card rounded-2xl p-4">
              <p className="text-xs font-semibold text-[var(--fg-muted)]">Saved Templates</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums">{counts.total}</p>
            </div>
            <div className="mk-card rounded-2xl p-4">
              <p className="text-xs font-semibold text-[var(--fg-muted)]">With /Shortcut</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#00a884]">
                {counts.withShortcut}
              </p>
            </div>
            <div className="mk-card rounded-2xl p-4">
              <p className="text-xs font-semibold text-[var(--fg-muted)]">With Media</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-sky-500">
                {counts.withMedia}
              </p>
            </div>
          </div>

          {/* Search + Category Pills */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--fg-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, /shortcut, or message..."
                className="mk-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`rounded-xl px-3 py-1.5 text-[11px] font-bold capitalize transition ${
                    categoryFilter === cat
                      ? 'bg-[#00a884] text-white'
                      : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Quick Reply Cards */}
          {loading && items.length === 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              {[1, 2].map((i) => (
                <div key={i} className="mk-card h-40 animate-pulse rounded-2xl" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="mk-card flex flex-col items-center justify-center rounded-2xl p-10 text-center">
              <BookmarkCheck className="h-10 w-10 text-[var(--fg-muted)] opacity-60" />
              <p className="mt-3 text-sm font-bold">No Saved Quick Replies found</p>
              <p className="mt-1 max-w-md text-xs text-[var(--fg-muted)]">
                Create your first canned response so your entire team can reply faster with <code className="text-[#00a884]">/shortcut</code> in Inbox.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="mk-card flex flex-col justify-between rounded-2xl p-4 sm:p-5 space-y-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-extrabold">{item.title}</h3>
                          {item.shortcut && (
                            <span className="rounded-md bg-[#00a884]/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#00a884]">
                              /{item.shortcut}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--fg-muted)]">
                          <span className="capitalize">{item.category}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {new Date(item.createdAt).toLocaleString()}
                          </span>
                        </p>
                      </div>
                    </div>

                    {item.contentText && (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-2)]/60 p-3 text-xs leading-relaxed whitespace-pre-wrap">
                        {item.contentText}
                      </div>
                    )}

                    {item.mediaUrl && (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-400">
                        <Paperclip className="h-3 w-3" />
                        <span className="truncate max-w-[220px]">
                          {item.filename || 'Attached media'}
                        </span>
                      </div>
                    )}

                    {/* Strictly Admin-Only Creator Attribution */}
                    {isAdmin && item.createdBy && (
                      <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-500">
                        <User className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate font-bold">
                          Created by: {item.createdBy.fullName} ({item.createdBy.role.replace('_', ' ')}
                          {item.createdBy.username || item.createdBy.email
                            ? ` · ${item.createdBy.username || item.createdBy.email}`
                            : ''}
                          )
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.id, item.contentText || '')}
                      className="mk-card-2 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold hover:border-[#00a884]"
                    >
                      {copiedId === item.id ? (
                        <Check className="h-3.5 w-3.5 text-[#00a884]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === item.id ? 'Copied' : 'Copy Text'}
                    </button>

                    {/* Strictly Admin-Only Delete Button — never visible to TL or Agent */}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-500 hover:bg-red-500/20"
                        title="Delete quick reply (Admin only)"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Are you sure?"
        subtitle="Do you want to delete this saved quick reply?"
        itemLabel={deleteTarget?.title}
        itemSubLabel={deleteTarget?.shortcut ? `/${deleteTarget.shortcut}` : deleteTarget?.category}
        deletedSummary={[
          'Removes this Quick Reply shortcut from the team reply library and `/` menu.',
        ]}
        preservedSummary={[
          'Previous Inbox messages sent using this quick reply and any linked Media Library files will NOT be deleted.',
        ]}
        confirmLabel={deletingReply ? 'Deleting...' : 'Delete Quick Reply'}
        cancelLabel="No, Cancel"
        loading={deletingReply}
        onCancel={() => !deletingReply && setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
