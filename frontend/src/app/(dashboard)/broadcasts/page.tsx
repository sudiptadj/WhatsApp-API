'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  Eye,
  FileCheck2,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Tag as TagIcon,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  createDateRangePreset,
  DateRangePicker,
  ScheduleCalendarPicker,
  type DateRangeValue,
} from '@/components/date-range-picker';
import { WhatsAppMobilePreview } from '@/components/whatsapp-mobile-preview';
import { ConfirmDeleteModal } from '@/components/confirm-delete-modal';
import { RecipientStatusBadge } from '@/components/message-status-ticks';
import { toast } from 'sonner';

interface BroadcastRow {
  id: string;
  name: string;
  templateName: string;
  templateLanguage: string;
  status: string;
  scheduledAt: string | null;
  totalRecipients: number;
  sentCount: number;
  deliveredCount: number;
  readCount: number;
  failedCount: number;
  createdAt: string;
}

interface BroadcastDetail extends BroadcastRow {
  recipients: Array<{
    id: string;
    status: string;
    sentAt: string | null;
    deliveredAt: string | null;
    readAt: string | null;
    errorMessage: string | null;
    contact: { id: string; name: string | null; phone: string } | null;
  }>;
}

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
}

interface TagRow {
  id: string;
  name: string;
  color: string;
}

interface ContactOption {
  id: string;
  name: string | null;
  phone: string;
  tags?: Array<{ tag?: TagRow; id?: string }>;
}

const STATUS_FILTERS = ['all', 'scheduled', 'sending', 'sent', 'partial', 'failed', 'cancelled'] as const;

export default function BroadcastsPage() {
  const { user, socket, can } = useAuthSession();

  const [dateRange, setDateRange] = useState<DateRangeValue>(() =>
    createDateRangePreset('all_time'),
  );
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>('all');
  const [search, setSearch] = useState('');

  const [broadcasts, setBroadcasts] = useState<BroadcastRow[]>([]);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [tags, setTags] = useState<TagRow[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);

  const [syncingTemplates, setSyncingTemplates] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [detailModal, setDetailModal] = useState<BroadcastDetail | null>(null);
  const [recipientStatusFilter, setRecipientStatusFilter] = useState<
    'all' | 'sent' | 'delivered' | 'read' | 'pending' | 'failed'
  >('all');
  const [deleteTarget, setDeleteTarget] = useState<BroadcastRow | null>(null);
  const [deletingBroadcast, setDeletingBroadcast] = useState(false);

  // Create Broadcast form state
  const [name, setName] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateLanguage, setTemplateLanguage] = useState('en_US');
  const [varValues, setVarValues] = useState<string[]>([]);
  const [audienceMode, setAudienceMode] = useState<'all' | 'tags' | 'contacts'>('all');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [contactSearch, setContactSearch] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');

  const launchParamHandledRef = useRef(false);
  const canWrite = can('broadcasts', 'write');

  const approvedTemplates = useMemo(
    () => templates.filter((t) => t.status.toUpperCase() === 'APPROVED'),
    [templates],
  );
  const pendingTemplates = useMemo(
    () => templates.filter((t) => ['PENDING', 'IN_APPEAL'].includes(t.status.toUpperCase())),
    [templates],
  );

  const campaignStats = useMemo(() => {
    let scheduled = 0;
    let totalSent = 0;
    let totalDelivered = 0;
    let totalRead = 0;
    let totalFailed = 0;
    for (const b of broadcasts) {
      if (b.status === 'scheduled') scheduled += 1;
      totalSent += b.sentCount || 0;
      totalDelivered += b.deliveredCount || 0;
      totalRead += b.readCount || 0;
      totalFailed += b.failedCount || 0;
    }
    return {
      total: broadcasts.length,
      scheduled,
      totalSent,
      totalDelivered,
      totalRead,
      totalFailed,
    };
  }, [broadcasts]);

  const loadBroadcasts = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (dateRange.from) q.set('from', dateRange.from);
      if (dateRange.to) q.set('to', dateRange.to);
      if (statusFilter !== 'all') q.set('status', statusFilter);
      if (search.trim()) q.set('search', search.trim());
      const rows = await apiFetch<BroadcastRow[]>(`/api/broadcasts?${q.toString()}`);
      setBroadcasts(rows);
    } catch {
      // ignore if user lacks broadcasts permission
    }
  }, [dateRange.from, dateRange.to, statusFilter, search]);

  const loadMetadata = useCallback(async () => {
    try {
      const [t, tagRows, contactRows] = await Promise.all([
        apiFetch<TemplateRow[]>('/api/whatsapp/templates').catch(() => []),
        apiFetch<TagRow[]>('/api/tags').catch(() => []),
        apiFetch<ContactOption[]>('/api/contacts').catch(() => []),
      ]);
      setTemplates(t);
      setTags(tagRows);
      setContacts(contactRows);

      const launchId =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('launchTemplate')
          : null;

      if (launchId && !launchParamHandledRef.current) {
        const matched = t.find(
          (x) => x.id === launchId && x.status.toUpperCase() === 'APPROVED',
        );
        if (matched) {
          launchParamHandledRef.current = true;
          setTemplateName(matched.name);
          setTemplateLanguage(matched.language || 'en_US');
          setShowNew(true);
          return;
        }
      }

      const firstApproved = t.find((x) => x.status.toUpperCase() === 'APPROVED');
      if (firstApproved) {
        setTemplateName((prev) => prev || firstApproved.name);
        setTemplateLanguage((prev) => prev || firstApproved.language || 'en_US');
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadBroadcasts();
  }, [loadBroadcasts]);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    if (!socket) return;
    const onBroadcastUpdated = () => {
      void loadBroadcasts();
      if (detailModal) {
        void apiFetch<BroadcastDetail>(`/api/broadcasts/${detailModal.id}`)
          .then(setDetailModal)
          .catch(() => undefined);
      }
    };
    const onTemplatesUpdated = () => {
      void apiFetch<TemplateRow[]>('/api/whatsapp/templates')
        .then(setTemplates)
        .catch(() => undefined);
    };
    socket.on('broadcast:updated', onBroadcastUpdated);
    socket.on('templates:updated', onTemplatesUpdated);
    return () => {
      socket.off('broadcast:updated', onBroadcastUpdated);
      socket.off('templates:updated', onTemplatesUpdated);
    };
  }, [socket, loadBroadcasts, detailModal]);

  const selectedTemplateObj = useMemo(
    () =>
      approvedTemplates.find(
        (t) =>
          t.name === templateName.trim() &&
          (!templateLanguage || t.language === templateLanguage),
      ) || approvedTemplates.find((t) => t.name === templateName.trim()),
    [approvedTemplates, templateName, templateLanguage],
  );

  // Detect {{1}}, {{2}}, ... placeholders in the selected approved template body
  const detectedVarIndices = useMemo(() => {
    const body = selectedTemplateObj?.bodyText || '';
    const matches = Array.from(body.matchAll(/\{\{(\d+)\}\}/g)).map((m) => Number(m[1]));
    const maxIdx = matches.length > 0 ? Math.max(...matches) : 0;
    return Array.from({ length: maxIdx }, (_, i) => i + 1);
  }, [selectedTemplateObj]);

  useEffect(() => {
    setVarValues((prev) => detectedVarIndices.map((_, idx) => prev[idx] ?? ''));
  }, [detectedVarIndices.length]);

  const matchedRecipientCount = useMemo(() => {
    if (audienceMode === 'all') return contacts.length;
    if (audienceMode === 'contacts') return selectedContactIds.length;
    if (selectedTagIds.length === 0) return 0;
    return contacts.filter((c) =>
      c.tags?.some((ct) => {
        const tid = ct.tag?.id ?? ct.id;
        return tid ? selectedTagIds.includes(tid) : false;
      }),
    ).length;
  }, [audienceMode, contacts, selectedContactIds, selectedTagIds]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        (c.name || '').toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q),
    );
  }, [contacts, contactSearch]);

  const handleSyncTemplates = async () => {
    setSyncingTemplates(true);
    try {
      const res = await apiFetch<TemplateRow[]>('/api/whatsapp/templates/sync', {
        method: 'POST',
      });
      setTemplates(res);
      const firstApproved = res.find((x) => x.status.toUpperCase() === 'APPROVED');
      if (firstApproved && !templateName) {
        setTemplateName(firstApproved.name);
        setTemplateLanguage(firstApproved.language || 'en_US');
      }
      toast.success(
        `Synced ${res.length} template(s) from Meta (${res.filter((t) => t.status === 'APPROVED').length} approved)`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to sync templates from Meta');
    } finally {
      setSyncingTemplates(false);
    }
  };

  const handleTemplateSelect = (tplId: string) => {
    const found = approvedTemplates.find((t) => t.id === tplId);
    if (!found) return;
    setTemplateName(found.name);
    setTemplateLanguage(found.language || 'en_US');
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplateObj) {
      toast.error('Please pick an APPROVED template from Meta first');
      return;
    }
    if (audienceMode === 'tags' && selectedTagIds.length === 0) {
      toast.error('Select at least one tag for the audience');
      return;
    }
    if (audienceMode === 'contacts' && selectedContactIds.length === 0) {
      toast.error('Select at least one contact for the audience');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/broadcasts', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          templateName: templateName.trim(),
          templateLanguage: templateLanguage.trim() || 'en_US',
          tagIds: audienceMode === 'tags' ? selectedTagIds : undefined,
          contactIds: audienceMode === 'contacts' ? selectedContactIds : undefined,
          scheduledAt: scheduledAt || undefined,
          globalParams: varValues.length > 0 ? varValues : undefined,
        }),
      });
      toast.success(
        scheduledAt
          ? 'Broadcast scheduled successfully!'
          : 'Broadcast launched to recipients!',
      );
      setShowNew(false);
      setName('');
      setScheduledAt('');
      setSelectedTagIds([]);
      setSelectedContactIds([]);
      await loadBroadcasts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to launch broadcast');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInspect = async (id: string) => {
    try {
      const detail = await apiFetch<BroadcastDetail>(`/api/broadcasts/${id}`);
      setDetailModal(detail);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load campaign details');
    }
  };

  const handleRetry = async (id: string) => {
    try {
      await apiFetch(`/api/broadcasts/${id}/resume`, {
        method: 'POST',
        body: JSON.stringify({ retryFailed: true }),
      });
      toast.success('Retrying failed/pending recipients...');
      await loadBroadcasts();
      if (detailModal?.id === id) {
        await handleInspect(id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Retry failed');
    }
  };

  const handleCancel = async (id: string) => {
    try {
      await apiFetch(`/api/broadcasts/${id}/cancel`, { method: 'POST' });
      toast.success('Scheduled broadcast cancelled');
      await loadBroadcasts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cancel failed');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingBroadcast(true);
    try {
      await apiFetch(`/api/broadcasts/${deleteTarget.id}`, { method: 'DELETE' });
      toast.success(`Broadcast "${deleteTarget.name}" deleted`);
      if (detailModal?.id === deleteTarget.id) setDetailModal(null);
      setDeleteTarget(null);
      await loadBroadcasts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingBroadcast(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Broadcast Campaigns</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            Launch WhatsApp campaigns with approved templates, calendar scheduling, and live delivery tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker value={dateRange} onChange={setDateRange} />

          <Link
            href="/templates"
            className="mk-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition hover:border-[var(--primary)]"
          >
            <FileCheck2 className="h-3.5 w-3.5 text-emerald-500" />
            <span>Templates</span>
            <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-500">
              {approvedTemplates.length}/{templates.length}
            </span>
          </Link>

          <button
            type="button"
            onClick={() => void handleSyncTemplates()}
            disabled={syncingTemplates}
            className="mk-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition hover:border-[var(--primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingTemplates ? 'animate-spin' : ''}`} />
            {syncingTemplates ? 'Syncing Meta...' : 'Sync Meta Status'}
          </button>

          {canWrite && (
            <button
              type="button"
              onClick={() => setShowNew(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[var(--primary-hover)]"
            >
              <Plus className="h-4 w-4" /> New Broadcast
            </button>
          )}
        </div>
      </div>

      {/* Campaign KPI Overview Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Total Campaigns</span>
            <Radio className="h-4 w-4 text-[var(--primary)]" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums">{campaignStats.total}</p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{dateRange.label}</p>
        </div>

        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Scheduled</span>
            <CalendarClock className="h-4 w-4 text-blue-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-blue-500">
            {campaignStats.scheduled}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">Queued for future dispatch</p>
        </div>

        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Messages Sent</span>
            <Send className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-emerald-500">
            {campaignStats.totalSent}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
            {campaignStats.totalFailed > 0
              ? `${campaignStats.totalFailed} failed`
              : 'All dispatched cleanly'}
          </p>
        </div>

        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Delivered &amp; Read</span>
            <CheckCheck className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-sky-500">
            {campaignStats.totalDelivered}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
            {campaignStats.totalRead} read by recipients
          </p>
        </div>
      </div>

      {/* Helpful notice when no APPROVED Meta template exists yet */}
      {approvedTemplates.length === 0 && (
        <div className="mk-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <div>
              <p className="font-bold text-amber-500">No Meta-APPROVED templates ready yet</p>
              <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                Create a template or track pending Meta approvals in the dedicated Message Templates section before launching a campaign.
              </p>
            </div>
          </div>
          <Link
            href="/templates?create=1"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3.5 py-2 text-xs font-bold text-white hover:bg-[var(--primary-hover)]"
          >
            <FileCheck2 className="h-3.5 w-3.5" /> Open Message Templates
          </Link>
        </div>
      )}

      {/* Search & Status Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--fg-muted)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaign or template..."
            className="mk-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-xl px-3 py-1.5 text-[11px] font-bold capitalize transition ${
                statusFilter === st
                  ? 'bg-[var(--primary)] text-white'
                  : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Broadcast Cards */}
      {broadcasts.length === 0 ? (
        <div className="mk-card flex flex-col items-center justify-center rounded-2xl p-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)]">
            <Radio className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-bold">No broadcast campaigns found</p>
          <p className="mt-1 max-w-md text-xs text-[var(--fg-muted)]">
            {approvedTemplates.length === 0
              ? 'First create & get a template approved in Message Templates (or click "Sync Meta Status" above).'
              : 'Click "New Broadcast" to send immediately or schedule a campaign using the calendar picker.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link
              href="/templates"
              className="mk-card-2 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold hover:border-[var(--primary)]"
            >
              <FileCheck2 className="h-3.5 w-3.5 text-emerald-500" /> View Message Templates
            </Link>
            {canWrite && approvedTemplates.length > 0 && (
              <button
                type="button"
                onClick={() => setShowNew(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> New Broadcast
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {broadcasts.map((b) => {
            const statusColor =
              b.status === 'sent'
                ? 'bg-emerald-500/15 text-emerald-500'
                : b.status === 'failed'
                  ? 'bg-red-500/15 text-red-500'
                  : b.status === 'partial'
                    ? 'bg-amber-500/15 text-amber-500'
                    : b.status === 'scheduled'
                      ? 'bg-blue-500/15 text-blue-500'
                      : b.status === 'cancelled'
                        ? 'bg-slate-500/15 text-[var(--fg-muted)]'
                        : 'bg-[var(--primary-soft)] text-[var(--primary)]';

            return (
              <div key={b.id} className="mk-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
                      <Radio className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-extrabold">{b.name}</h3>
                      <p className="text-xs text-[var(--fg-muted)]">
                        Template: <span className="font-mono font-semibold">{b.templateName}</span>{' '}
                        <span className="opacity-70">({b.templateLanguage})</span>
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--fg-muted)]">
                        <span>Created: {new Date(b.createdAt).toLocaleString()}</span>
                        {b.scheduledAt && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-bold text-blue-500">
                            <CalendarClock className="h-3 w-3" />
                            Scheduled: {new Date(b.scheduledAt).toLocaleString()}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <span className={`rounded-lg px-2.5 py-1 text-[10px] font-bold uppercase ${statusColor}`}>
                    {b.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-5">
                  <div className="mk-card-2 rounded-xl p-2">
                    <p className="font-extrabold tabular-nums">{b.totalRecipients}</p>
                    <p className="text-[10px] text-[var(--fg-muted)]">Total</p>
                  </div>
                  <div className="mk-card-2 rounded-xl p-2">
                    <p className="inline-flex items-center gap-1 font-extrabold tabular-nums text-emerald-400">
                      <Check className="h-3.5 w-3.5" />
                      {b.sentCount}
                    </p>
                    <p className="text-[10px] text-[var(--fg-muted)]">Sent (1 Tick)</p>
                  </div>
                  <div className="mk-card-2 rounded-xl p-2">
                    <p className="inline-flex items-center gap-1 font-extrabold tabular-nums text-slate-300">
                      <CheckCheck className="h-3.5 w-3.5" />
                      {b.deliveredCount}
                    </p>
                    <p className="text-[10px] text-[var(--fg-muted)]">Delivered (2 Ticks)</p>
                  </div>
                  <div className="mk-card-2 rounded-xl p-2">
                    <p className="inline-flex items-center gap-1 font-extrabold tabular-nums text-[#53bdeb]">
                      <CheckCheck className="h-3.5 w-3.5" strokeWidth={2.5} />
                      {b.readCount}
                    </p>
                    <p className="text-[10px] text-[var(--fg-muted)]">Read (Blue Ticks)</p>
                  </div>
                  <div className="mk-card-2 col-span-2 rounded-xl p-2 sm:col-span-1">
                    <p className="font-extrabold tabular-nums text-red-400">{b.failedCount}</p>
                    <p className="text-[10px] text-[var(--fg-muted)]">Failed</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setRecipientStatusFilter('all');
                      void handleInspect(b.id);
                    }}
                    className="mk-card-2 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold hover:border-[var(--primary)]"
                  >
                    <Eye className="h-3.5 w-3.5" /> Recipients &amp; Logs
                  </button>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canWrite && b.status === 'scheduled' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRetry(b.id)}
                          className="inline-flex items-center gap-1 rounded-xl bg-[var(--primary-soft)] px-3 py-1.5 text-xs font-bold text-[var(--primary)] hover:opacity-90"
                        >
                          <Send className="h-3 w-3" /> Send Now
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCancel(b.id)}
                          className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-500"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                    {canWrite && b.failedCount > 0 && b.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => void handleRetry(b.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-500 hover:bg-red-500/20"
                      >
                        <RotateCcw className="h-3 w-3" /> Retry Failed
                      </button>
                    )}
                    {user?.role === 'ADMIN' && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(b)}
                        title="Delete campaign"
                        className="rounded-xl bg-red-500/10 p-1.5 text-red-500 hover:bg-red-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create & Schedule Broadcast Modal with Live Mobile Simulator */}
      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-4">
          <div className="mk-card max-h-[92dvh] w-full max-w-5xl overflow-y-auto rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div>
                <h3 className="text-base font-extrabold">Launch / Schedule Broadcast</h3>
                <p className="text-xs text-[var(--fg-muted)]">
                  Select a Meta-approved template, target audience, and optional schedule date &amp; time.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--card-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
              <form onSubmit={handleLaunch} className="space-y-4 lg:col-span-7">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                    Campaign Name
                  </label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Weekend Flash Offer"
                    required
                    className="mk-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>

                {/* Approved Template Selector */}
                <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-[var(--fg-muted)]">
                      Meta Approved Template ({approvedTemplates.length} approved · {pendingTemplates.length} pending)
                    </label>
                    <div className="flex items-center gap-3">
                      <Link
                        href="/templates?create=1"
                        className="text-[11px] font-bold text-[var(--primary)] hover:underline"
                      >
                        + Create Template
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleSyncTemplates()}
                        disabled={syncingTemplates}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--primary)] hover:underline"
                      >
                        <RefreshCw className={`h-3 w-3 ${syncingTemplates ? 'animate-spin' : ''}`} />
                        {syncingTemplates ? 'Checking...' : 'Check Approval'}
                      </button>
                    </div>
                  </div>

                  {approvedTemplates.length === 0 ? (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-500">
                      <p className="font-bold">No Meta-APPROVED templates available yet.</p>
                      <p className="mt-0.5 text-[11px] opacity-90">
                        Create &amp; submit a template in{' '}
                        <Link href="/templates?create=1" className="font-bold underline">
                          Message Templates
                        </Link>
                        , or click <strong>Check Approval</strong> once Meta approves your pending template.
                      </p>
                    </div>
                  ) : (
                    <select
                      value={selectedTemplateObj?.id ?? ''}
                      onChange={(e) => handleTemplateSelect(e.target.value)}
                      required
                      className="mk-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                    >
                      <option value="">-- Select an APPROVED Meta template --</option>
                      {approvedTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.language}) — APPROVED
                        </option>
                      ))}
                    </select>
                  )}

                  {selectedTemplateObj?.bodyText && (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 text-xs">
                      <p className="text-[10px] font-bold uppercase text-[var(--fg-muted)]">
                        Template Message ({selectedTemplateObj.language})
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-[var(--fg)]">
                        {selectedTemplateObj.bodyText}
                      </p>
                    </div>
                  )}

                  {detectedVarIndices.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <p className="text-[11px] font-bold text-[var(--fg-muted)]">
                        Template Variables (click <code className="text-[var(--primary)]">+Name</code> to auto-fill each contact&apos;s name)
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {detectedVarIndices.map((num, idx) => (
                          <div key={num} className="flex items-center gap-1.5">
                            <input
                              value={varValues[idx] ?? ''}
                              onChange={(e) => {
                                const next = [...varValues];
                                next[idx] = e.target.value;
                                setVarValues(next);
                              }}
                              required
                              placeholder={`Value for {{${num}}}`}
                              className="mk-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...varValues];
                                next[idx] = '{{contact.name}}';
                                setVarValues(next);
                              }}
                              className="mk-card-2 shrink-0 rounded-lg px-2 py-2 text-[10px] font-bold text-[var(--primary)]"
                              title="Insert Contact Name"
                            >
                              +Name
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Audience Selection */}
                <div className="space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--fg-muted)]">
                      <Users className="h-3.5 w-3.5 text-[var(--primary)]" />
                      Target Audience
                    </label>
                    <span className="rounded-full bg-[var(--primary-soft)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--primary)]">
                      {matchedRecipientCount} contact{matchedRecipientCount === 1 ? '' : 's'} matched
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      { id: 'all' as const, label: `All (${contacts.length})` },
                      { id: 'tags' as const, label: `By Tags (${tags.length})` },
                      { id: 'contacts' as const, label: 'Pick Contacts' },
                    ]).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAudienceMode(opt.id)}
                        className={`rounded-xl px-2.5 py-2 text-xs font-bold transition ${
                          audienceMode === opt.id
                            ? 'bg-[var(--primary)] text-white'
                            : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {audienceMode === 'tags' && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {tags.length === 0 ? (
                        <p className="text-xs text-[var(--fg-muted)]">No tags created yet.</p>
                      ) : (
                        tags.map((t) => {
                          const checked = selectedTagIds.includes(t.id);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() =>
                                setSelectedTagIds((prev) =>
                                  prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                                )
                              }
                              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold transition ${
                                checked
                                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white'
                                  : 'mk-card text-[var(--fg-muted)]'
                              }`}
                            >
                              <TagIcon className="h-3 w-3" /> {t.name}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}

                  {audienceMode === 'contacts' && (
                    <div className="space-y-2 pt-1">
                      <input
                        value={contactSearch}
                        onChange={(e) => setContactSearch(e.target.value)}
                        placeholder="Filter contacts by name or phone..."
                        className="mk-input w-full rounded-xl px-3 py-1.5 text-xs"
                      />
                      <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-2">
                        {filteredContacts.map((c) => {
                          const checked = selectedContactIds.includes(c.id);
                          return (
                            <label
                              key={c.id}
                              className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--card-2)]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedContactIds((prev) =>
                                      prev.includes(c.id)
                                        ? prev.filter((x) => x !== c.id)
                                        : [...prev, c.id],
                                    )
                                  }
                                  className="h-3.5 w-3.5 accent-[var(--primary)]"
                                />
                                <span className="truncate font-semibold">
                                  {c.name || 'Unnamed'}
                                </span>
                              </span>
                              <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                                {c.phone}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Interactive Calendar & Time Schedule */}
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
                    Schedule Delivery Date &amp; Time (Optional — leave empty to send immediately)
                  </label>
                  <ScheduleCalendarPicker value={scheduledAt} onChange={setScheduledAt} />
                </div>

                <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
                  <button
                    type="button"
                    onClick={() => setShowNew(false)}
                    className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !selectedTemplateObj || matchedRecipientCount === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-5 py-2 text-xs font-bold text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {submitting
                      ? 'Processing...'
                      : scheduledAt
                        ? 'Schedule Campaign'
                        : 'Launch Broadcast'}
                  </button>
                </div>
              </form>

              {/* Real-Time Mobile Phone Simulator for Broadcast Campaign */}
              <div className="lg:sticky lg:top-2 lg:col-span-5">
                <WhatsAppMobilePreview
                  recipientLabel={name.trim() || 'Broadcast Preview'}
                  statusSubtitle={`${matchedRecipientCount} contact${matchedRecipientCount === 1 ? '' : 's'}`}
                  mediaType={
                    selectedTemplateObj?.headerType === 'IMAGE'
                      ? 'image'
                      : selectedTemplateObj?.headerType === 'DOCUMENT'
                        ? 'document'
                        : selectedTemplateObj?.headerType === 'VIDEO'
                          ? 'video'
                          : 'none'
                  }
                  mediaUrl={selectedTemplateObj?.headerMediaUrl || ''}
                  headerText={selectedTemplateObj?.headerContent || ''}
                  bodyText={selectedTemplateObj?.bodyText || 'Select an APPROVED template to preview message...'}
                  sampleValues={varValues}
                  footerText={selectedTemplateObj?.footerText || ''}
                  buttons={
                    Array.isArray(selectedTemplateObj?.buttons)
                      ? selectedTemplateObj.buttons.map((b) => ({
                          type:
                            b.type === 'URL'
                              ? 'URL'
                              : b.type === 'PHONE_NUMBER'
                                ? 'PHONE_NUMBER'
                                : 'QUICK_REPLY',
                          text: b.text || 'Button',
                          url: b.url,
                          phoneNumber: b.phone_number,
                        }))
                      : []
                  }
                  captionLabel="Live Broadcast Mobile Preview"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Campaign Recipients & Error Logs Modal */}
      {detailModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl p-5 sm:p-6">
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div>
                <h3 className="text-base font-extrabold">{detailModal.name}</h3>
                <p className="text-xs text-[var(--fg-muted)]">
                  Template: {detailModal.templateName} ({detailModal.templateLanguage}) ·{' '}
                  {detailModal.recipients.length} recipient(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailModal(null)}
                className="rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--card-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Recipient Delivery & Read Status Filters */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${detailModal.recipients.length})` },
                  {
                    id: 'read',
                    label: `Read ✓✓ (${detailModal.recipients.filter((r) => r.status === 'read').length})`,
                  },
                  {
                    id: 'delivered',
                    label: `Delivered ✓✓ (${detailModal.recipients.filter((r) => r.status === 'delivered').length})`,
                  },
                  {
                    id: 'sent',
                    label: `Sent ✓ (${detailModal.recipients.filter((r) => r.status === 'sent').length})`,
                  },
                  {
                    id: 'pending',
                    label: `Pending (${detailModal.recipients.filter((r) => r.status === 'pending').length})`,
                  },
                  {
                    id: 'failed',
                    label: `Failed (${detailModal.recipients.filter((r) => r.status === 'failed').length})`,
                  },
                ] as const
              ).map((tabItem) => (
                <button
                  key={tabItem.id}
                  type="button"
                  onClick={() => setRecipientStatusFilter(tabItem.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    recipientStatusFilter === tabItem.id
                      ? 'bg-[var(--primary)] text-white'
                      : 'mk-card-2 text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {tabItem.label}
                </button>
              ))}
            </div>

            <div className="mt-3 max-h-[55dvh] space-y-2 overflow-y-auto pr-1">
              {detailModal.recipients
                .filter(
                  (r) =>
                    recipientStatusFilter === 'all' ||
                    r.status.toLowerCase() === recipientStatusFilter,
                )
                .map((r) => (
                  <div
                    key={r.id}
                    className="mk-card-2 flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold">
                        {r.contact?.name || 'Unnamed'}{' '}
                        <span className="font-mono text-[11px] font-normal text-[var(--fg-muted)]">
                          {r.contact?.phone || ''}
                        </span>
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-[var(--fg-muted)]">
                        {r.sentAt && <span>Sent: {new Date(r.sentAt).toLocaleString()}</span>}
                        {r.deliveredAt && (
                          <span>Delivered: {new Date(r.deliveredAt).toLocaleString()}</span>
                        )}
                        {r.readAt && (
                          <span className="font-semibold text-[#53bdeb]">
                            Read: {new Date(r.readAt).toLocaleString()}
                          </span>
                        )}
                      </div>
                      {r.errorMessage && (
                        <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-red-500">
                          <AlertCircle className="h-3 w-3 shrink-0" /> {r.errorMessage}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <RecipientStatusBadge status={r.status} />
                    </div>
                  </div>
                ))}
            </div>

            <div className="mt-4 flex justify-end gap-2 border-t border-[var(--border)] pt-3">
              {canWrite && detailModal.failedCount > 0 && detailModal.status !== 'cancelled' && (
                <button
                  type="button"
                  onClick={() => void handleRetry(detailModal.id)}
                  className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retry Failed
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailModal(null)}
                className="mk-card-2 rounded-xl px-4 py-2 text-xs font-bold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Are you sure?"
        subtitle="Do you want to delete this broadcast campaign?"
        itemLabel={deleteTarget?.name}
        itemSubLabel={deleteTarget?.templateName}
        deletedSummary={[
          'Removes this campaign record, delivery report, and scheduled queue entry from Broadcasts.',
        ]}
        preservedSummary={[
          'Contacts, message templates, and messages already delivered inside Inbox chats will NOT be deleted.',
        ]}
        confirmLabel={deletingBroadcast ? 'Deleting...' : 'Delete Campaign'}
        cancelLabel="No, Cancel"
        loading={deletingBroadcast}
        onCancel={() => !deletingBroadcast && setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
