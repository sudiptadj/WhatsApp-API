'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  FilePlus2,
  Lock,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  createDateRangePreset,
  DateRangePicker,
  type DateRangeValue,
} from '@/components/date-range-picker';
import {
  WhatsAppMobilePreview,
  type PreviewButtonItem,
  type PreviewMediaType,
} from '@/components/whatsapp-mobile-preview';
import {
  InteractiveButtonsBuilder,
  MediaAttachmentPicker,
} from '@/components/interactive-buttons-builder';
import { ConfirmDeleteModal } from '@/components/confirm-delete-modal';
import { toast } from 'sonner';

interface TemplateRow {
  id: string;
  name: string;
  category: string;
  language: string;
  headerType?: string | null;
  headerContent?: string | null;
  headerMediaUrl?: string | null;
  bodyText: string;
  footerText?: string | null;
  buttons?: Array<{
    type?: string;
    text?: string;
    url?: string;
    phone_number?: string;
  }> | null;
  status: string;
  qualityScore?: string | null;
  rejectionReason?: string | null;
  metaTemplateId?: string | null;
  lastSubmittedAt?: string | null;
  createdAt: string;
  createdBy?: {
    id: string;
    fullName: string;
    role: string;
    username?: string | null;
    email?: string | null;
  } | null;
}

const TEMPLATE_STATUS_FILTERS = ['ALL', 'APPROVED', 'PENDING', 'REJECTED'] as const;

const TEMPLATE_LANGUAGES = [
  { code: 'en_US', label: 'English (US) · en_US' },
  { code: 'en', label: 'English · en' },
  { code: 'en_IN', label: 'English (India) · en_IN' },
  { code: 'hi', label: 'Hindi · hi' },
  { code: 'bn', label: 'Bengali · bn' },
];

export default function TemplatesPage() {
  const router = useRouter();
  const { user, socket, can } = useAuthSession();

  const [viewMode, setViewMode] = useState<'list' | 'create'>(() => {
    if (typeof window === 'undefined') return 'list';
    return new URLSearchParams(window.location.search).get('create') === '1'
      ? 'create'
      : 'list';
  });

  const [dateRange, setDateRange] = useState<DateRangeValue>(() =>
    createDateRangePreset('all_time'),
  );
  const [statusFilter, setStatusFilter] =
    useState<(typeof TEMPLATE_STATUS_FILTERS)[number]>('ALL');
  const [search, setSearch] = useState('');

  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [allCounts, setAllCounts] = useState({ total: 0, approved: 0, pending: 0, rejected: 0 });
  const [syncing, setSyncing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TemplateRow | null>(null);
  const [deletingTemplate, setDeletingTemplate] = useState(false);

  // Create template builder state
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] =
    useState<'MARKETING' | 'UTILITY' | 'AUTHENTICATION'>('MARKETING');
  const [tplLang, setTplLang] = useState('en_US');
  const [tplHeader, setTplHeader] = useState('');
  const [tplMediaType, setTplMediaType] = useState<PreviewMediaType>('none');
  const [tplMediaUrl, setTplMediaUrl] = useState('');
  const [tplMediaFilename, setTplMediaFilename] = useState('');
  const [tplMediaMime, setTplMediaMime] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [tplFooter, setTplFooter] = useState('');
  const [tplExamples, setTplExamples] = useState<string[]>([]);
  const [tplButtons, setTplButtons] = useState<PreviewButtonItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const canWrite = can('message_templates', 'write');

  const loadTemplates = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (dateRange.from) q.set('from', dateRange.from);
      if (dateRange.to) q.set('to', dateRange.to);
      if (statusFilter !== 'ALL') q.set('status', statusFilter);
      if (search.trim()) q.set('search', search.trim());

      const baseQ = new URLSearchParams();
      if (dateRange.from) baseQ.set('from', dateRange.from);
      if (dateRange.to) baseQ.set('to', dateRange.to);

      const [rows, dateRows] = await Promise.all([
        apiFetch<TemplateRow[]>(`/api/whatsapp/templates?${q.toString()}`),
        apiFetch<TemplateRow[]>(`/api/whatsapp/templates?${baseQ.toString()}`).catch(() => []),
      ]);
      setTemplates(rows);
      const summarySource = dateRows.length > 0 || statusFilter !== 'ALL' || search.trim() ? dateRows : rows;
      setAllCounts({
        total: summarySource.length,
        approved: summarySource.filter((t) => t.status.toUpperCase() === 'APPROVED').length,
        pending: summarySource.filter((t) =>
          ['PENDING', 'IN_APPEAL'].includes(t.status.toUpperCase()),
        ).length,
        rejected: summarySource.filter((t) =>
          ['REJECTED', 'PAUSED', 'DISABLED'].includes(t.status.toUpperCase()),
        ).length,
      });
    } catch {
      // ignore if user lacks read permission
    }
  }, [dateRange.from, dateRange.to, statusFilter, search]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (!socket) return;
    const onUpdated = () => void loadTemplates();
    socket.on('templates:updated', onUpdated);
    return () => {
      socket.off('templates:updated', onUpdated);
    };
  }, [socket, loadTemplates]);

  const draftVarIndices = useMemo(() => {
    const matches = Array.from(tplBody.matchAll(/\{\{(\d+)\}\}/g)).map((m) => Number(m[1]));
    const maxIdx = matches.length > 0 ? Math.max(...matches) : 0;
    return Array.from({ length: maxIdx }, (_, i) => i + 1);
  }, [tplBody]);

  useEffect(() => {
    setTplExamples((prev) => draftVarIndices.map((_, idx) => prev[idx] ?? ''));
  }, [draftVarIndices.length]);

  const sanitizedDraftName = tplName
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');

  const handleSyncMeta = async () => {
    setSyncing(true);
    try {
      const synced = await apiFetch<TemplateRow[]>('/api/whatsapp/templates/sync', {
        method: 'POST',
      });
      const appCount = synced.filter((t) => t.status.toUpperCase() === 'APPROVED').length;
      toast.success(`Synced ${synced.length} template(s) from Meta (${appCount} approved)`);
      await loadTemplates();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to sync Meta templates');
    } finally {
      setSyncing(false);
    }
  };

  const handleSubmitTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await apiFetch<TemplateRow>('/api/whatsapp/templates/submit', {
        method: 'POST',
        body: JSON.stringify({
          name: tplName,
          category: tplCategory,
          language: tplLang,
          headerType:
            tplMediaType !== 'none'
              ? (tplMediaType.toUpperCase() as 'IMAGE' | 'DOCUMENT' | 'VIDEO')
              : tplHeader.trim()
                ? 'TEXT'
                : 'NONE',
          headerText: tplMediaType === 'none' ? tplHeader.trim() || undefined : undefined,
          headerMediaUrl: tplMediaType !== 'none' ? tplMediaUrl.trim() || undefined : undefined,
          headerFilename: tplMediaType !== 'none' ? tplMediaFilename || undefined : undefined,
          headerMimeType: tplMediaType !== 'none' ? tplMediaMime || undefined : undefined,
          bodyText: tplBody,
          footerText: tplFooter.trim() || undefined,
          exampleValues: tplExamples.length > 0 ? tplExamples : undefined,
          buttons: tplButtons.length > 0 ? tplButtons : undefined,
        }),
      });
      toast.success(`Submitted "${created.name}" to Meta (${created.status})`);
      setTplName('');
      setTplHeader('');
      setTplMediaType('none');
      setTplMediaUrl('');
      setTplMediaFilename('');
      setTplMediaMime('');
      setTplBody('');
      setTplFooter('');
      setTplExamples([]);
      setTplButtons([]);
      setViewMode('list');
      await loadTemplates();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Meta submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDeleteTemplate = async () => {
    if (!deleteTarget) return;
    setDeletingTemplate(true);
    try {
      await apiFetch(`/api/whatsapp/templates/${deleteTarget.id}`, { method: 'DELETE' });
      toast.success(`Template "${deleteTarget.name}" removed from CRM`);
      setDeleteTarget(null);
      await loadTemplates();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingTemplate(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Clean Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#00a884]/30 bg-[#00a884]/15 text-[#00a884]">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              WhatsApp Message Templates
            </h1>
            <p className="text-xs sm:text-sm text-[var(--fg-muted)]">
              Track Meta approval status by date, and create new templates with live Mobile Preview.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'list' && (
            <DateRangePicker value={dateRange} onChange={setDateRange} />
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => void handleSyncMeta()}
              disabled={syncing}
              className="mk-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold hover:border-[#00a884]"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#00a884] ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Checking Meta...' : 'Sync Meta Status'}</span>
            </button>
          )}
          {viewMode === 'list' ? (
            canWrite && (
              <button
                type="button"
                onClick={() => setViewMode('create')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a884] px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f]"
              >
                <FilePlus2 className="h-4 w-4" />
                Create Template
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="mk-card inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold hover:border-[#00a884]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Templates List
            </button>
          )}
        </div>
      </div>

      {viewMode === 'create' ? (
        /* Dedicated 2-Column Template Studio (Never pushes list down!) */
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <form
            onSubmit={handleSubmitTemplate}
            className="mk-card rounded-2xl p-5 sm:p-6 space-y-4 lg:col-span-7"
          >
            <div>
              <h2 className="text-base font-extrabold">Create & Submit Template to Meta</h2>
              <p className="text-xs text-[var(--fg-muted)]">
                Submitted via Meta Cloud API. Once Meta sets status to <strong>APPROVED</strong>, it unlocks in Broadcasts & Quick Single Send.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                Template Name
              </label>
              <input
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="e.g. festive_promo_offer"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
              {tplName.trim() && sanitizedDraftName !== tplName.trim() && (
                <p className="mt-1 text-[10.5px] text-[var(--fg-muted)]">
                  Meta template name: <code className="text-[#00a884]">{sanitizedDraftName}</code>
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                  Category
                </label>
                <select
                  value={tplCategory}
                  onChange={(e) =>
                    setTplCategory(e.target.value as 'MARKETING' | 'UTILITY' | 'AUTHENTICATION')
                  }
                  className="mk-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                >
                  <option value="MARKETING">MARKETING</option>
                  <option value="UTILITY">UTILITY</option>
                  <option value="AUTHENTICATION">AUTHENTICATION</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                  Language
                </label>
                <select
                  value={tplLang}
                  onChange={(e) => setTplLang(e.target.value)}
                  className="mk-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                >
                  {TEMPLATE_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {tplMediaType === 'none' && (
              <div>
                <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                  Header Text (Optional)
                </label>
                <input
                  value={tplHeader}
                  onChange={(e) => setTplHeader(e.target.value)}
                  placeholder="e.g. Special Offer from MeadowKart"
                  maxLength={60}
                  className="mk-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            )}

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-[var(--fg-muted)]">Message Body</label>
                <button
                  type="button"
                  onClick={() => {
                    const nextNum = draftVarIndices.length + 1;
                    setTplBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}{{${nextNum}}}`);
                  }}
                  className="rounded-lg bg-[var(--primary-soft)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--primary)] hover:opacity-90"
                >
                  + Add Variable {`{{${draftVarIndices.length + 1}}}`}
                </button>
              </div>
              <textarea
                rows={4}
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                placeholder="Hi {{1}}, your order #{{2}} is ready for dispatch!"
                required
                className="mk-input w-full rounded-xl p-3 text-xs leading-relaxed"
              />
            </div>

            {draftVarIndices.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card-2)]/60 p-3">
                <p className="text-[11px] font-bold text-[var(--fg-muted)]">
                  Sample Examples for Meta Review (Shown live on Mobile Simulator)
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {draftVarIndices.map((num, idx) => (
                    <input
                      key={num}
                      value={tplExamples[idx] ?? ''}
                      onChange={(e) => {
                        const next = [...tplExamples];
                        next[idx] = e.target.value;
                        setTplExamples(next);
                      }}
                      required
                      placeholder={`Sample for {{${num}}} (e.g. Aarav)`}
                      className="mk-input w-full rounded-xl px-3 py-1.5 text-xs"
                    />
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                Footer Text (Optional)
              </label>
              <input
                value={tplFooter}
                onChange={(e) => setTplFooter(e.target.value)}
                placeholder="e.g. Reply STOP to unsubscribe"
                maxLength={60}
                className="mk-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <MediaAttachmentPicker
              mediaType={tplMediaType}
              mediaUrl={tplMediaUrl}
              filename={tplMediaFilename}
              optionalLabel="Media Header Attachment (Optional)"
              onChange={(next) => {
                setTplMediaType(next.mediaType);
                setTplMediaUrl(next.mediaUrl);
                setTplMediaFilename(next.filename);
                setTplMediaMime(next.mimeType || '');
              }}
            />

            <InteractiveButtonsBuilder
              buttons={tplButtons}
              onChange={setTplButtons}
              mode="template"
            />

            <button
              type="submit"
              disabled={!canWrite || submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#00a884] py-3 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {submitting ? 'Submitting to Meta...' : 'Submit Template to Meta for Approval'}
            </button>
          </form>

          <div className="lg:sticky lg:top-4 lg:col-span-5">
            <WhatsAppMobilePreview
              recipientLabel={tplName.trim() || 'MeadowKart Template'}
              statusSubtitle={`${tplCategory} · ${tplLang}`}
              mediaType={tplMediaType}
              mediaUrl={tplMediaUrl}
              mediaFilename={tplMediaFilename || 'Template_Attachment.pdf'}
              headerText={tplMediaType === 'none' ? tplHeader : ''}
              bodyText={tplBody}
              sampleValues={tplExamples}
              footerText={tplFooter}
              buttons={tplButtons}
              captionLabel="Live Template Mobile Preview · Click Footer Buttons to Test"
            />
          </div>
        </div>
      ) : (
        /* Structured Top-Down Templates & Approval Tracker */
        <>
          {/* Summary Stats Pills */}
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
            <div className="mk-card rounded-2xl p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
                Total Templates
              </p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums">{allCounts.total}</p>
            </div>
            <div className="mk-card rounded-2xl border-emerald-500/30 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-500">
                Approved by Meta
              </p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-emerald-500">
                {allCounts.approved}
              </p>
            </div>
            <div className="mk-card rounded-2xl border-amber-500/30 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-500">
                Pending Approval
              </p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-amber-500">
                {allCounts.pending}
              </p>
            </div>
            <div className="mk-card rounded-2xl border-red-500/30 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-red-500">
                Not Approved / Rejected
              </p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-red-500">
                {allCounts.rejected}
              </p>
            </div>
          </div>

          {/* Search & Status Filter Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--fg-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search template name or message body..."
                className="mk-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_STATUS_FILTERS.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition ${
                    statusFilter === st
                      ? st === 'APPROVED'
                        ? 'bg-emerald-600 text-white'
                        : st === 'PENDING'
                          ? 'bg-amber-600 text-white'
                          : st === 'REJECTED'
                            ? 'bg-red-600 text-white'
                            : 'bg-[var(--primary)] text-white'
                      : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {st === 'ALL' ? `All (${allCounts.total})` : st}
                </button>
              ))}
            </div>
          </div>

          {/* Templates Grid right at the top! */}
          {templates.length === 0 ? (
            <div className="mk-card flex flex-col items-center justify-center rounded-2xl p-10 text-center">
              <FileCheck2 className="h-8 w-8 text-[#00a884]" />
              <p className="mt-3 text-sm font-bold">No Meta templates match your filter</p>
              <p className="mt-1 max-w-md text-xs text-[var(--fg-muted)]">
                Click <strong>Sync Meta Status</strong> to pull templates from WhatsApp Business Manager or click <strong>Create Template</strong> to submit a new one.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {templates.map((tpl) => {
                const st = tpl.status.toUpperCase();
                const isApproved = st === 'APPROVED';
                const isPending = st === 'PENDING' || st === 'IN_APPEAL';
                const badgeStyle = isApproved
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                  : isPending
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-500'
                    : 'border-red-500/40 bg-red-500/15 text-red-500';

                return (
                  <div key={tpl.id} className="mk-card flex flex-col justify-between rounded-2xl p-5 space-y-3 text-xs">
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-extrabold text-[var(--fg)]">
                              {tpl.name}
                            </span>
                            <span className="rounded-md bg-[var(--card-2)] px-2 py-0.5 text-[10px] font-bold text-[var(--fg-muted)]">
                              {tpl.category} · {tpl.language}
                            </span>
                          </div>
                          <p className="mt-1 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--fg-muted)]">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              {new Date(tpl.lastSubmittedAt || tpl.createdAt).toLocaleString()}
                            </span>
                            {tpl.metaTemplateId && (
                              <span className="font-mono opacity-80">ID: {tpl.metaTemplateId}</span>
                            )}
                          </p>
                          {user?.role === 'ADMIN' && tpl.createdBy && (
                            <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-bold text-amber-500">
                              <User className="h-3 w-3 shrink-0" />
                              Created by: {tpl.createdBy.fullName} ({tpl.createdBy.role.replace('_', ' ')})
                            </p>
                          )}
                        </div>

                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase ${badgeStyle}`}
                        >
                          {isApproved ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : isPending ? (
                            <Clock className="h-3 w-3" />
                          ) : (
                            <ShieldAlert className="h-3 w-3" />
                          )}
                          {st}
                        </span>
                      </div>

                      {tpl.headerContent && (
                        <p className="font-bold text-[var(--fg)]">{tpl.headerContent}</p>
                      )}
                      {tpl.headerType && ['IMAGE', 'DOCUMENT', 'VIDEO'].includes(tpl.headerType) && (
                        <span className="inline-block rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--primary)]">
                          Header Media: {tpl.headerType}
                        </span>
                      )}

                      <p className="whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--card-2)]/50 p-3 text-xs text-[var(--fg)]">
                        {tpl.bodyText}
                      </p>

                      {tpl.footerText && (
                        <p className="text-[11px] text-[var(--fg-muted)]">Footer: {tpl.footerText}</p>
                      )}

                      {Array.isArray(tpl.buttons) && tpl.buttons.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {tpl.buttons.map((b, idx) => (
                            <span
                              key={idx}
                              className="rounded-lg border border-[var(--border)] bg-[var(--card-2)] px-2 py-0.5 text-[10.5px] font-bold text-[#00a884]"
                            >
                              {b.type || 'BUTTON'}: {b.text}
                            </span>
                          ))}
                        </div>
                      )}

                      {tpl.rejectionReason && (
                        <p className="inline-flex items-center gap-1 rounded-lg bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-500">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" /> Meta Reason: {tpl.rejectionReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                      {isApproved ? (
                        <button
                          type="button"
                          onClick={() => router.push(`/broadcasts?launchTemplate=${tpl.id}`)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a884] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#008f6f]"
                        >
                          <Send className="h-3 w-3" /> Send in Broadcast
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--fg-muted)]">
                          <Lock className="h-3 w-3" />
                          {isPending
                            ? 'Awaiting Meta approval'
                            : `Blocked (${st})`}
                        </span>
                      )}

                      {user?.role === 'ADMIN' && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(tpl)}
                          className="rounded-lg bg-red-500/10 p-1.5 text-red-500 hover:bg-red-500/20"
                          title="Delete template"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Are you sure?"
        subtitle="Do you want to delete this message template?"
        itemLabel={deleteTarget?.name}
        itemSubLabel={
          deleteTarget ? `${deleteTarget.category} · ${deleteTarget.language}` : undefined
        }
        deletedSummary={[
          'Removes this template from your CRM Templates list and Broadcast template picker.',
        ]}
        preservedSummary={[
          'Existing template messages already sent in Inbox chats will NOT be deleted.',
          'Approval status in Meta Business Manager is not affected unless removed in Meta.',
        ]}
        confirmLabel={deletingTemplate ? 'Deleting...' : 'Delete Template'}
        cancelLabel="No, Cancel"
        loading={deletingTemplate}
        onCancel={() => !deletingTemplate && setDeleteTarget(null)}
        onConfirm={confirmDeleteTemplate}
      />
    </div>
  );
}
