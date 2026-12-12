'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookmarkCheck,
  Clock,
  DollarSign,
  FileCheck2,
  FolderOpen,
  MessageSquare,
  Radio,
  Send,
  ShieldAlert,
  Siren,
  User,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  createDateRangePreset,
  DateRangePicker,
  type DateRangeValue,
} from '@/components/date-range-picker';
import { MessageStatusTicks } from '@/components/message-status-ticks';
import { toast } from 'sonner';

interface OverviewData {
  scope?: string;
  kpis: {
    totalContacts: number;
    openConversations: number;
    needsAttentionCount: number;
    unassignedWaitingCount: number;
    pipelineValue: number;
    wonValue: number;
    messagesCount: number;
  };
  needsAttentionChats?: Array<{
    id: string;
    unreadCount: number;
    lastMessageText: string | null;
    lastMessageAt: string | null;
    assignedAgentName: string | null;
    contact: { id: string; name: string | null; phone: string };
  }>;
  volumeSeries: Array<{ date: string; inbound: number; outbound: number }>;
  recentBroadcasts: Array<{
    id: string;
    name: string;
    status: string;
    totalRecipients: number;
    sentCount: number;
  }>;
  teamPresence: Array<{
    id: string;
    fullName: string;
    role: string;
    online: boolean;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    actorUsername: string;
    category: string;
    createdAt: string;
  }>;
  recentQuickReplies?: Array<{
    id: string;
    title: string;
    shortcut?: string | null;
    category: string;
    createdAt: string;
    createdBy?: {
      id: string;
      fullName: string;
      role: string;
      username?: string | null;
      email?: string | null;
    } | null;
  }>;
  recentMediaUploads?: Array<{
    id: string;
    filename: string;
    mediaKind: string;
    size: number;
    url: string;
    createdAt: string;
    uploadedBy?: {
      id: string;
      fullName: string;
      role: string;
      username?: string | null;
      email?: string | null;
    } | null;
  }>;
  recentTemplates?: Array<{
    id: string;
    name: string;
    status: string;
    category: string;
    createdAt: string;
    createdBy?: {
      id: string;
      fullName: string;
      role: string;
      username?: string | null;
      email?: string | null;
    } | null;
  }>;
  whatsappConnected: boolean;
  recentConversations?: Array<{
    id: string;
    status: string;
    chatStartedAt?: string | null;
    unreadCount: number;
    lastMessageText: string | null;
    lastMessageAt: string | null;
    lastMessageSenderType?: string | null;
    lastMessageStatus?: string | null;
    lastMessageError?: string | null;
    assignedAgentName?: string | null;
    contact: { id: string; name: string | null; phone: string };
  }>;
}

export default function DashboardPage() {
  const { user, socket, can } = useAuthSession();
  const [dateRange, setDateRange] = useState<DateRangeValue>(() =>
    createDateRangePreset('last_15_days'),
  );
  const [data, setData] = useState<OverviewData | null>(null);
  const [simPhone, setSimPhone] = useState('+919876543210');
  const [simName, setSimName] = useState('Aarav Sharma');
  const [simText, setSimText] = useState('Hi MeadowKart, I need help with my order!');
  const [simHoursAgo, setSimHoursAgo] = useState<number>(0);
  const [simSending, setSimSending] = useState(false);
  const [approvalModalDismissed, setApprovalModalDismissed] = useState(false);
  const isPendingApproval = user?.role !== 'ADMIN' && Boolean(user?.pendingAdminApproval);

  useEffect(() => {
    if (!isPendingApproval) {
      setApprovalModalDismissed(false);
    }
  }, [isPendingApproval]);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      q.set('preset', dateRange.preset);
      q.set('tzOffsetMinutes', String(new Date().getTimezoneOffset()));
      if (dateRange.from) q.set('from', dateRange.from);
      if (dateRange.to) q.set('to', dateRange.to);
      if (dateRange.fromDate) q.set('fromDate', dateRange.fromDate);
      if (dateRange.toDate) q.set('toDate', dateRange.toDate);
      const res = await apiFetch<OverviewData>(`/api/dashboard/overview?${q.toString()}`);
      setData(res);
    } catch {
      // ignore if user lacks dashboard permission
    }
  }, [dateRange]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const handler = () => void load();
    socket.on('message:new', handler);
    socket.on('message:status', handler);
    socket.on('conversation:updated', handler);
    socket.on('conversation:promoted', handler);
    socket.on('session:updated', handler);
    socket.on('quick_replies:updated', handler);
    socket.on('media:updated', handler);
    socket.on('templates:updated', handler);
    return () => {
      socket.off('message:new', handler);
      socket.off('message:status', handler);
      socket.off('conversation:updated', handler);
      socket.off('conversation:promoted', handler);
      socket.off('session:updated', handler);
      socket.off('quick_replies:updated', handler);
      socket.off('media:updated', handler);
      socket.off('templates:updated', handler);
    };
  }, [socket, load]);

  const handleSimulateInbound = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimSending(true);
    try {
      await apiFetch('/api/whatsapp/test-inbound', {
        method: 'POST',
        body: JSON.stringify({
          fromPhone: simPhone,
          name: simName,
          text: simText,
          hoursAgo: simHoursAgo > 0 ? simHoursAgo : undefined,
        }),
      });
      toast.success('Test inbound message injected into Round-Robin / Inbox');
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Simulation failed');
    } finally {
      setSimSending(false);
    }
  };

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-56 animate-pulse rounded-xl bg-[var(--card-2)]" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="mk-card h-28 animate-pulse rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Waiting for Admin Approval Modal Popup (shown on Dashboard until Admin approves) */}
      {isPendingApproval && !approvalModalDismissed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Waiting for Admin Approval"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="mk-card w-full max-w-lg overflow-hidden rounded-3xl border border-amber-500/40 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] bg-amber-500/10 px-6 py-5">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-500/40 bg-amber-500/20 text-amber-500">
                  <ShieldAlert className="h-6 w-6" />
                </div>
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-500">
                    Read-Only Mode
                  </span>
                  <h2 className="mt-1 text-lg font-extrabold text-[var(--fg)]">
                    Waiting for Admin Approval
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setApprovalModalDismissed(true)}
                aria-label="Close popup"
                className="rounded-xl p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--card-2)] hover:text-[var(--fg)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs sm:text-sm text-[var(--fg-muted)]">
              <p className="leading-relaxed text-[var(--fg)]">
                Your <strong>{user?.role === 'TEAM_LEADER' ? 'Team Leader' : 'Agent'}</strong>{' '}
                account has been created and is currently{' '}
                <strong className="text-amber-500">waiting for Admin approval</strong>.
              </p>
              <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/60 p-4 text-xs">
                <p className="font-bold text-[var(--fg)]">Until Admin approves your account:</p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <strong>No messages</strong> will enter your Inbox or be routed to you.
                  </li>
                  <li>
                    You can open <strong>Inbox</strong> and your own{' '}
                    <strong>Profile &amp; Activities</strong> in <strong>Read-Only</strong> mode
                    only (system-wide Audit Logs remain locked).
                  </li>
                  <li>
                    No actions (sending messages, starting chats, or edits) will work until Admin
                    approves — all features turn on automatically right after approval.
                  </li>
                </ul>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <Link
                  href="/inbox"
                  onClick={() => setApprovalModalDismissed(true)}
                  className="mk-card-2 rounded-xl border border-[var(--border)] px-3.5 py-2 text-xs font-bold text-[var(--fg)] hover:border-[#00a884]"
                >
                  View Inbox (Read-Only)
                </Link>
                <Link
                  href="/profile"
                  onClick={() => setApprovalModalDismissed(true)}
                  className="mk-card-2 rounded-xl border border-[var(--border)] px-3.5 py-2 text-xs font-bold text-[var(--fg)] hover:border-[#00a884]"
                >
                  View Activity Logs
                </Link>
                <button
                  type="button"
                  onClick={() => setApprovalModalDismissed(true)}
                  className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400"
                >
                  Continue in Read-Only
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isPendingApproval && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs">
          <div className="flex items-center gap-3">
            <Clock className="h-5 w-5 shrink-0 text-amber-500" />
            <div>
              <p className="font-extrabold text-amber-500">
                Waiting for Admin Approval · All Actions Locked
              </p>
              <p className="text-[11px] text-[var(--fg-muted)]">
                Your workspace is in Read-Only preview. All CRM features activate automatically once Admin approves.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setApprovalModalDismissed(false)}
            className="rounded-xl border border-amber-500/40 bg-amber-500/20 px-3 py-1.5 text-xs font-extrabold text-amber-500 hover:bg-amber-500/30"
          >
            View Approval Notice
          </button>
        </div>
      )}

      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
            Welcome back, {user?.fullName}
          </h1>
          <p className="text-sm text-[var(--fg-muted)]">
            {user?.role === 'ADMIN'
              ? 'Real-time company-wide overview of MeadowKart WhatsApp CRM & team operations.'
              : user?.role === 'TEAM_LEADER'
                ? 'Supervised team workspace — showing chats, messages & metrics for your assigned team.'
                : 'Personal agent workspace — showing only your assigned chats, contacts, deals & messages.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              data.whatsappConnected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-400'
            }`}
          >
            <Wifi className="h-3.5 w-3.5" />
            {data.whatsappConnected ? 'WhatsApp Connected' : 'WhatsApp Not Connected'}
          </span>
          <DateRangePicker value={dateRange} onChange={setDateRange} />
        </div>
      </div>

      {/* Urgent Red Needs Attention Alert Banner (shown when >= 1 urgent chat exists) */}
      {data.kpis.needsAttentionCount > 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border-2 border-red-500/70 bg-red-500/10 p-4 shadow-md shadow-red-500/10 dark:border-red-500/60 dark:bg-red-950/35 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm shadow-red-600/40">
              <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-80" />
                <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-white bg-red-500 dark:border-[#111b21]" />
              </span>
              <Siren className="h-5 w-5 animate-pulse" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                  <AlertTriangle className="h-3 w-3" /> Needs Attention · Urgent
                </span>
                <span className="text-sm font-extrabold text-red-700 dark:text-red-300">
                  {data.kpis.needsAttentionCount}{' '}
                  {data.kpis.needsAttentionCount === 1 ? 'chat requires' : 'chats require'} immediate reply!
                </span>
              </div>
              {data.needsAttentionChats && data.needsAttentionChats.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {data.needsAttentionChats.map((chat) => (
                    <Link
                      key={chat.id}
                      href={`/inbox?filter=needs_attention&chat=${chat.id}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-white/80 px-2.5 py-1 text-xs font-bold text-red-700 transition hover:bg-red-600 hover:text-white dark:bg-[#111b21]/80 dark:text-red-300 dark:hover:bg-red-600 dark:hover:text-white"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                      <span>{chat.contact.name || chat.contact.phone}</span>
                      {chat.lastMessageText && (
                        <span className="max-w-[160px] truncate font-normal opacity-80">
                          — {chat.lastMessageText}
                        </span>
                      )}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
          <Link
            href="/inbox?filter=needs_attention"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm shadow-red-600/30 transition hover:bg-red-700"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Open Needs Attention
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="mk-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              {user?.role === 'AGENT' ? 'My Active Chats' : user?.role === 'TEAM_LEADER' ? 'Team Active Chats' : 'Open Active Chats'}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
              <MessageSquare className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-3xl font-extrabold tabular-nums">{data.kpis.openConversations}</p>
          <p className="mt-1 text-xs text-[var(--fg-muted)]">
            {data.kpis.messagesCount} messages · {dateRange.label}
          </p>
        </div>

        <div
          className={`mk-card rounded-2xl p-5 transition-all ${
            data.kpis.needsAttentionCount > 0
              ? 'border-red-500/70 bg-red-500/[0.08] ring-1 ring-red-500/30 dark:border-red-500/60 dark:bg-red-950/30'
              : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className={`text-xs font-extrabold uppercase tracking-wider ${
                  data.kpis.needsAttentionCount > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-[var(--fg-muted)]'
                }`}
              >
                Needs Attention
              </span>
              {data.kpis.needsAttentionCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">
                  <span className="h-1.5 w-1.5 animate-ping rounded-full bg-white" />
                  Urgent
                </span>
              )}
            </div>
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                data.kpis.needsAttentionCount > 0
                  ? 'animate-pulse bg-red-600 text-white shadow-sm shadow-red-600/30'
                  : 'bg-emerald-500/15 text-emerald-500'
              }`}
            >
              {data.kpis.needsAttentionCount > 0 ? (
                <Siren className="h-4 w-4" />
              ) : (
                <AlertTriangle className="h-4 w-4" />
              )}
            </div>
          </div>
          <p
            className={`mt-3 text-3xl font-extrabold tabular-nums ${
              data.kpis.needsAttentionCount > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-500'
            }`}
          >
            {data.kpis.needsAttentionCount}
          </p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <p
              className={`text-xs font-medium ${
                data.kpis.needsAttentionCount > 0
                  ? 'text-red-600/90 dark:text-red-300/90'
                  : 'text-[var(--fg-muted)]'
              }`}
            >
              {data.kpis.needsAttentionCount > 0
                ? user?.role === 'ADMIN'
                  ? `${data.kpis.unassignedWaitingCount} waiting in Admin queue`
                  : 'Immediate reply required!'
                : 'All chats answered on time'}
            </p>
            {data.kpis.needsAttentionCount > 0 && (
              <Link
                href="/inbox?filter=needs_attention"
                className="inline-flex shrink-0 items-center gap-0.5 text-xs font-extrabold text-red-600 hover:underline dark:text-red-400"
              >
                Reply now <ArrowUpRight className="h-3 w-3" />
              </Link>
            )}
          </div>
        </div>

        <div className="mk-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              {user?.role === 'AGENT' ? 'My Contacts' : user?.role === 'TEAM_LEADER' ? 'Team Contacts' : 'Total Contacts'}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-3xl font-extrabold tabular-nums">{data.kpis.totalContacts}</p>
          {!isPendingApproval && (
            <Link
              href="/contacts"
              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary)] hover:underline"
            >
              View directory <ArrowUpRight className="h-3 w-3" />
            </Link>
          )}
        </div>

        <div className="mk-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              {user?.role === 'AGENT' ? 'My Pipeline Value' : user?.role === 'TEAM_LEADER' ? 'Team Pipeline Value' : 'Pipeline Value'}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <DollarSign className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-3xl font-extrabold tabular-nums">
            ₹{data.kpis.pipelineValue.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-emerald-400">
            Won: ₹{data.kpis.wonValue.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Live Running Chats on Dashboard with Real-Time Ticks */}
      {data.recentConversations && data.recentConversations.length > 0 && (
        <div className="mk-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#00a884]" />
              <h2 className="text-base font-bold">Active Chats Running Now</h2>
            </div>
            <Link href="/inbox" className="text-xs font-semibold text-[#00a884] hover:underline">
              Open Inbox
            </Link>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {data.recentConversations.map((c) => (
              <Link
                key={c.id}
                href={`/inbox?chat=${c.id}`}
                className="mk-card-2 flex flex-col justify-between gap-2 rounded-xl border border-[var(--border)] p-3 text-xs transition hover:border-[#00a884]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-extrabold text-[var(--fg)]">
                      {c.contact.name || c.contact.phone}
                    </p>
                    <p className="truncate font-mono text-[10px] text-[var(--fg-muted)]">
                      {c.contact.phone}
                    </p>
                  </div>
                  {c.unreadCount > 0 && (
                    <span className="shrink-0 rounded-full bg-[#00a884] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {c.unreadCount}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                  {c.lastMessageSenderType &&
                    c.lastMessageSenderType !== 'customer' &&
                    c.lastMessageStatus && (
                      <MessageStatusTicks
                        compact
                        status={c.lastMessageStatus}
                        errorTitle={c.lastMessageError}
                      />
                    )}
                  <span className="truncate">{c.lastMessageText || 'No messages yet'}</span>
                </div>

                <div className="flex items-center justify-between gap-1 text-[10px] text-[var(--fg-muted)]">
                  <span className="truncate">{c.assignedAgentName || 'Unassigned'}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-bold uppercase ${
                      c.status === 'closed'
                        ? 'bg-slate-500/15 text-slate-400'
                        : c.chatStartedAt
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {c.status === 'closed'
                      ? 'Closed'
                      : c.chatStartedAt
                        ? 'Started'
                        : 'Pending Start'}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Volume Chart + Team Presence */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="mk-card rounded-2xl p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold">Message Volume</h2>
              <p className="text-xs text-[var(--fg-muted)]">Inbound vs Outbound daily activity</p>
            </div>
            <Link
              href="/inbox"
              className="rounded-xl bg-[var(--primary-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--primary)]"
            >
              Open Inbox
            </Link>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.volumeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--card)',
                    borderColor: 'var(--border)',
                    borderRadius: '12px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="inbound" name="Inbound" fill="#006b2b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="outbound" name="Outbound" fill="#ffd200" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Team / Personal Presence */}
        <div className="mk-card rounded-2xl p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold">
              {user?.role === 'AGENT'
                ? 'My Online Status'
                : user?.role === 'TEAM_LEADER'
                  ? 'My Team Online Status'
                  : 'Team Online Status'}
            </h2>
            {user?.role === 'ADMIN' && (
              <Link href="/sessions" className="text-xs font-semibold text-[var(--primary)] hover:underline">
                Manage
              </Link>
            )}
          </div>
          <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
            {data.teamPresence.map((m) => (
              <div
                key={m.id}
                className="mk-card-2 flex items-center justify-between rounded-xl px-3 py-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      m.online ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-slate-500'
                    }`}
                  />
                  <div>
                    <p className="text-xs font-semibold">{m.fullName}</p>
                    <p className="text-[10px] text-[var(--fg-muted)]">{m.role.replace('_', ' ')}</p>
                  </div>
                </div>
                <span
                  className={`text-[10px] font-bold uppercase ${
                    m.online ? 'text-emerald-400' : 'text-[var(--fg-muted)]'
                  }`}
                >
                  {m.online ? 'Online' : 'Offline'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Row: Role-scoped Broadcasts / Admin Simulator / Quick Actions */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Recent Broadcasts — Admin & Team Leader only (hidden from Agent personal dashboard) */}
        {user?.role !== 'AGENT' && (
          <div className="mk-card rounded-2xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[var(--primary)]" />
                <h2 className="text-base font-bold">
                  {user?.role === 'TEAM_LEADER' ? 'My Team Broadcasts' : 'Recent Broadcasts'}
                </h2>
              </div>
              <Link href="/broadcasts" className="text-xs font-semibold text-[var(--primary)] hover:underline">
                View all
              </Link>
            </div>
            {data.recentBroadcasts.length === 0 ? (
              <p className="text-xs text-[var(--fg-muted)]">No broadcast campaigns launched yet.</p>
            ) : (
              <div className="space-y-2.5">
                {data.recentBroadcasts.map((b) => (
                  <div key={b.id} className="mk-card-2 flex items-center justify-between rounded-xl p-3">
                    <div>
                      <p className="text-xs font-bold">{b.name}</p>
                      <p className="text-[11px] text-[var(--fg-muted)]">
                        {b.sentCount}/{b.totalRecipients} sent
                      </p>
                    </div>
                    <span className="rounded-lg bg-[var(--primary-soft)] px-2.5 py-1 text-[10px] font-bold uppercase text-[var(--primary)]">
                      {b.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Localhost Admin Inbound Test Simulator */}
        {user?.role === 'ADMIN' ? (
          <div className="mk-card rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold">Localhost Inbound WhatsApp Tester</h2>
                <p className="text-xs text-[var(--fg-muted)]">
                  Simulate an incoming customer WhatsApp message to test Round-Robin & Number Masking immediately.
                </p>
              </div>
            </div>
            <form onSubmit={handleSimulateInbound} className="space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input
                  value={simPhone}
                  onChange={(e) => setSimPhone(e.target.value)}
                  placeholder="+919876543210"
                  className="mk-input rounded-xl px-3 py-2 text-xs"
                />
                <input
                  value={simName}
                  onChange={(e) => setSimName(e.target.value)}
                  placeholder="Customer Name"
                  className="mk-input rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={simText}
                  onChange={(e) => setSimText(e.target.value)}
                  placeholder="Incoming message text..."
                  className="mk-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs"
                />
                <select
                  value={simHoursAgo}
                  onChange={(e) => setSimHoursAgo(Number(e.target.value))}
                  className="mk-input rounded-xl px-2.5 py-2 text-xs font-semibold"
                  title="Simulate message time for 24h window testing"
                >
                  <option value={0}>Just Now (24h Left)</option>
                  <option value={21}>21h Ago (3h Left · Yellow)</option>
                  <option value={23.5}>23.5h Ago (30m Left · Red)</option>
                  <option value={25}>25h Ago (24h Over)</option>
                </select>
                <button
                  type="submit"
                  disabled={simSending}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white transition hover:bg-[var(--primary-hover)]"
                >
                  <Send className="h-3.5 w-3.5" />
                  Simulate
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="mk-card rounded-2xl p-5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-base font-bold">Quick Actions</h2>
            </div>
            <p className="mt-2 text-xs text-[var(--fg-muted)]">
              {isPendingApproval
                ? 'Waiting for Admin approval — you can preview Inbox (0 messages) and your own Profile Activities in Read-Only mode.'
                : 'Open Inbox to reply to assigned customers or check your session log under Profile → User Activities.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <Link
                href="/inbox"
                className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
              >
                {isPendingApproval ? 'View Inbox (Read-Only)' : 'Go to Inbox'}
              </Link>
              <Link href="/profile" className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold">
                My Profile &amp; Activities
              </Link>
              {!isPendingApproval && can('audit_logs', 'read') && (
                <Link href="/audit-logs" className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold">
                  Audit Logs
                </Link>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Admin Creator Attribution: Saved Quick Replies, Meta Templates & Media Uploads */}
      {user?.role === 'ADMIN' && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Quick Replies & Meta Templates Created */}
          <div className="mk-card rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookmarkCheck className="h-4 w-4 text-[#00a884]" />
                <h2 className="text-base font-bold">Saved Quick Replies &amp; Templates</h2>
              </div>
              <div className="flex items-center gap-3 text-xs font-semibold">
                <Link href="/quick-replies" className="text-[#00a884] hover:underline">
                  Quick Replies
                </Link>
                <Link href="/templates" className="text-[var(--primary)] hover:underline">
                  Meta Templates
                </Link>
              </div>
            </div>

            {(!data.recentQuickReplies || data.recentQuickReplies.length === 0) &&
            (!data.recentTemplates || data.recentTemplates.length === 0) ? (
              <p className="text-xs text-[var(--fg-muted)]">
                No quick reply or Meta templates created yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {data.recentQuickReplies?.map((q) => (
                  <div
                    key={`qr_${q.id}`}
                    className="mk-card-2 flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-bold">
                        <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-[#00a884]" />
                        <span className="truncate">{q.title}</span>
                        {q.shortcut && (
                          <span className="rounded bg-[#00a884]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#00a884]">
                            /{q.shortcut}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-500 font-semibold">
                        <User className="h-3 w-3 shrink-0" />
                        Created by:{' '}
                        {q.createdBy
                          ? `${q.createdBy.fullName} (${q.createdBy.role.replace('_', ' ')}${
                              q.createdBy.username || q.createdBy.email
                                ? ` · ${q.createdBy.username || q.createdBy.email}`
                                : ''
                            })`
                          : 'Team Member'}
                      </p>
                    </div>
                    <span className="text-[10px] text-[var(--fg-muted)]">
                      {new Date(q.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}

                {data.recentTemplates?.map((t) => (
                  <div
                    key={`tpl_${t.id}`}
                    className="mk-card-2 flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-bold">
                        <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                        <span className="truncate font-mono">{t.name}</span>
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-sky-400">
                          {t.status}
                        </span>
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-500 font-semibold">
                        <User className="h-3 w-3 shrink-0" />
                        Created by:{' '}
                        {t.createdBy
                          ? `${t.createdBy.fullName} (${t.createdBy.role.replace('_', ' ')}${
                              t.createdBy.username || t.createdBy.email
                                ? ` · ${t.createdBy.username || t.createdBy.email}`
                                : ''
                            })`
                          : 'Meta Sync / System'}
                      </p>
                    </div>
                    <span className="text-[10px] text-[var(--fg-muted)]">
                      {new Date(t.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Media Library Uploads by Account */}
          <div className="mk-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-amber-500" />
                <h2 className="text-base font-bold">Media &amp; File Manager Uploads</h2>
              </div>
              <Link href="/file-manager" className="text-xs font-semibold text-[#00a884] hover:underline">
                Open File Manager
              </Link>
            </div>

            {!data.recentMediaUploads || data.recentMediaUploads.length === 0 ? (
              <p className="text-xs text-[var(--fg-muted)]">
                No files uploaded to Media Library yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {data.recentMediaUploads.map((m) => (
                  <div
                    key={m.id}
                    className="mk-card-2 flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-bold">
                        <span className="rounded bg-[#00a884]/15 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase text-[#00a884]">
                          {m.mediaKind}
                        </span>
                        <span className="truncate">{m.filename}</span>
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-500 font-semibold">
                        <User className="h-3 w-3 shrink-0" />
                        Uploaded by:{' '}
                        {m.uploadedBy
                          ? `${m.uploadedBy.fullName} (${m.uploadedBy.role.replace('_', ' ')}${
                              m.uploadedBy.username || m.uploadedBy.email
                                ? ` · ${m.uploadedBy.username || m.uploadedBy.email}`
                                : ''
                            })`
                          : 'Team Member'}
                      </p>
                    </div>
                    <span className="text-[10px] text-[var(--fg-muted)]">
                      {new Date(m.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Admin Audit Snippet */}
      {user?.role === 'ADMIN' && data.recentActivity.length > 0 && (
        <div className="mk-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-base font-bold">Recent Audit Activity</h2>
            </div>
            <Link href="/audit-logs" className="text-xs font-semibold text-[var(--primary)] hover:underline">
              Full Audit Explorer
            </Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.recentActivity.slice(0, 6).map((a) => (
              <div key={a.id} className="mk-card-2 rounded-xl p-3 text-xs">
                <p className="font-bold text-[var(--fg)]">{a.action}</p>
                <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                  {a.actorUsername} · {a.category} · {new Date(a.createdAt).toLocaleTimeString()}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
