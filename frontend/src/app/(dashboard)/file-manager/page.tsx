'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Download,
  FileAudio,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Search,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  createDateRangePreset,
  DateRangePicker,
  type DateRangeValue,
} from '@/components/date-range-picker';
import { ConfirmDeleteModal } from '@/components/confirm-delete-modal';
import { toast } from 'sonner';

interface MediaUploaderInfo {
  id: string;
  fullName: string;
  role: string;
  username?: string | null;
  email?: string | null;
}

interface MediaFileRow {
  id: string;
  filename: string;
  storedName: string;
  url: string;
  mimeType: string;
  mediaKind: 'image' | 'video' | 'audio' | 'document';
  size: number;
  createdAt: string;
  uploadedBy?: MediaUploaderInfo | null;
}

const KIND_FILTERS = [
  { id: 'all', label: 'All Files' },
  { id: 'image', label: 'Images' },
  { id: 'document', label: 'PDF & Docs' },
  { id: 'video', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
] as const;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function FileManagerPage() {
  const { user, socket, can } = useAuthSession();
  const isAdmin = user?.role === 'ADMIN';
  const canUpload = can('media_library', 'write');

  const [dateRange, setDateRange] = useState<DateRangeValue>(() =>
    createDateRangePreset('all_time'),
  );
  const [kindFilter, setKindFilter] = useState<(typeof KIND_FILTERS)[number]['id']>('all');
  const [search, setSearch] = useState('');
  const [files, setFiles] = useState<MediaFileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MediaFileRow | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (dateRange.from) q.set('from', dateRange.from);
      if (dateRange.to) q.set('to', dateRange.to);
      if (kindFilter !== 'all') q.set('kind', kindFilter);
      if (search.trim()) q.set('search', search.trim());
      const rows = await apiFetch<MediaFileRow[]>(`/api/media?${q.toString()}`);
      setFiles(rows);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [dateRange.from, dateRange.to, kindFilter, search]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    if (!socket) return;
    const onUpdated = () => void loadFiles();
    socket.on('media:updated', onUpdated);
    return () => {
      socket.off('media:updated', onUpdated);
    };
  }, [socket, loadFiles]);

  const stats = useMemo(() => {
    let images = 0;
    let docs = 0;
    let videos = 0;
    let audio = 0;
    for (const f of files) {
      if (f.mediaKind === 'image') images += 1;
      else if (f.mediaKind === 'video') videos += 1;
      else if (f.mediaKind === 'audio') audio += 1;
      else docs += 1;
    }
    return { total: files.length, images, docs, videos, audio };
  }, [files]);

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selected.length === 0) return;

    setUploading(true);
    let uploadedCount = 0;
    try {
      for (const file of selected) {
        const form = new FormData();
        form.append('file', file);
        await apiFetch('/api/media/upload', {
          method: 'POST',
          body: form,
        });
        uploadedCount += 1;
      }
      toast.success(`Uploaded ${uploadedCount} file${uploadedCount > 1 ? 's' : ''} to Media Library`);
      await loadFiles();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const confirmDeleteFile = async () => {
    if (!isAdmin || !deleteTarget) return;
    setDeletingFile(true);
    try {
      await apiFetch(`/api/media/${deleteTarget.id}`, { method: 'DELETE' });
      toast.success(`Deleted "${deleteTarget.filename}"`);
      setDeleteTarget(null);
      await loadFiles();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingFile(false);
    }
  };

  const resolveUrl = (url: string) => url;

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Media path copied to clipboard');
    } catch {
      toast.error('Unable to copy link');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#00a884]/30 bg-[#00a884]/15 text-[#00a884]">
            <FolderOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Media Library &amp; File Manager
            </h1>
            <p className="text-xs sm:text-sm text-[var(--fg-muted)]">
              Upload images, PDFs, videos &amp; audio for reuse across Quick Send, Templates, and Inbox.{' '}
              {isAdmin ? 'Admin accounts can audit uploaders and delete files.' : 'All team members can upload media.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker value={dateRange} onChange={setDateRange} />
          {canUpload && (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#00a884] px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f]">
              <Upload className="h-4 w-4" />
              <span>{uploading ? 'Uploading...' : 'Upload Media'}</span>
              <input
                type="file"
                multiple
                accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip"
                disabled={uploading}
                className="hidden"
                onChange={(e) => void handleUploadFiles(e)}
              />
            </label>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Total Files</span>
            <FolderOpen className="h-4 w-4 text-[#00a884]" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums">{stats.total}</p>
        </div>
        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Images</span>
            <ImageIcon className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-sky-500">{stats.images}</p>
        </div>
        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>PDF &amp; Documents</span>
            <FileText className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-amber-500">{stats.docs}</p>
        </div>
        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Videos &amp; Audio</span>
            <Film className="h-4 w-4 text-purple-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-purple-500">
            {stats.videos + stats.audio}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--fg-muted)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search filename..."
            className="mk-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {KIND_FILTERS.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => setKindFilter(k.id)}
              className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                kindFilter === k.id
                  ? 'bg-[#00a884] text-white'
                  : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      {/* Grid */}
      {loading && files.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="mk-card h-56 animate-pulse rounded-2xl" />
          ))}
        </div>
      ) : files.length === 0 ? (
        <div className="mk-card flex flex-col items-center justify-center rounded-2xl p-10 text-center">
          <FolderOpen className="h-10 w-10 text-[var(--fg-muted)] opacity-60" />
          <p className="mt-3 text-sm font-bold">No media files found</p>
          <p className="mt-1 text-xs text-[var(--fg-muted)]">
            Click &ldquo;Upload Media&rdquo; above to add images, PDFs, videos, or audio files.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {files.map((f) => {
            const fullSrc = resolveUrl(f.url);
            return (
              <div
                key={f.id}
                className="mk-card flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border)]"
              >
                {/* Visual Preview */}
                <div className="relative flex h-40 items-center justify-center bg-[var(--card-2)]/70 p-3">
                  {f.mediaKind === 'image' ? (
                    <img
                      src={fullSrc}
                      alt={f.filename}
                      className="max-h-full max-w-full rounded-lg object-contain"
                    />
                  ) : f.mediaKind === 'video' ? (
                    <video
                      src={fullSrc}
                      controls
                      className="max-h-full w-full rounded-lg bg-black"
                    />
                  ) : f.mediaKind === 'audio' ? (
                    <div className="flex w-full flex-col items-center gap-2 px-2">
                      <FileAudio className="h-8 w-8 text-purple-500" />
                      <audio src={fullSrc} controls className="w-full" />
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
                        <FileText className="h-6 w-6" />
                      </div>
                      <span className="max-w-[200px] truncate text-[11px] font-bold text-[var(--fg-muted)]">
                        {f.mimeType || 'Document'}
                      </span>
                    </div>
                  )}

                  <span className="absolute right-2.5 top-2.5 rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-extrabold uppercase text-white">
                    {f.mediaKind}
                  </span>
                </div>

                {/* Details */}
                <div className="space-y-2.5 p-4">
                  <div>
                    <p className="truncate text-sm font-extrabold" title={f.filename}>
                      {f.filename}
                    </p>
                    <p className="mt-0.5 flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                      <span>{formatBytes(f.size)}</span>
                      <span>{new Date(f.createdAt).toLocaleString()}</span>
                    </p>
                  </div>

                  {/* Strictly Admin-Only Creator / Uploader Badge */}
                  {isAdmin && f.uploadedBy && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-500">
                      <User className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate font-bold">
                        Uploaded by: {f.uploadedBy.fullName} ({f.uploadedBy.role.replace('_', ' ')}
                        {f.uploadedBy.username || f.uploadedBy.email
                          ? ` · ${f.uploadedBy.username || f.uploadedBy.email}`
                          : ''}
                        )
                      </span>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void copyLink(f.url)}
                        className="mk-card-2 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold hover:border-[#00a884]"
                      >
                        <Copy className="h-3 w-3" /> Copy Path
                      </button>
                      <a
                        href={fullSrc}
                        target="_blank"
                        rel="noreferrer"
                        className="mk-card-2 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold hover:border-[#00a884]"
                      >
                        <Download className="h-3 w-3" /> Open
                      </a>
                    </div>

                    {/* Strictly Admin-Only Delete Button — invisible to TL and Agent */}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(f)}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[11px] font-bold text-red-500 hover:bg-red-500/20"
                        title="Delete file (Admin only)"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Are you sure?"
        subtitle="Do you want to delete this file from Media Library?"
        itemLabel={deleteTarget?.filename}
        itemSubLabel={deleteTarget ? formatBytes(deleteTarget.size) : undefined}
        deletedSummary={[
          'Permanently deletes this file from Media Library storage.',
          'Any Quick Replies or Broadcast drafts linking directly to this URL will lose the file.',
        ]}
        preservedSummary={['Inbox chat history and customer conversations stay intact.']}
        confirmLabel={deletingFile ? 'Deleting...' : 'Delete File'}
        cancelLabel="No, Cancel"
        loading={deletingFile}
        onCancel={() => !deletingFile && setDeleteTarget(null)}
        onConfirm={confirmDeleteFile}
      />
    </div>
  );
}
