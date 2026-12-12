'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  CheckCheck,
  Clock,
  ExternalLink,
  Inbox,
  Radio,
  Search,
  Send,
  User,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  MediaAttachmentBubble,
  MediaPreviewModal,
  type MediaPreviewTarget,
} from '@/components/whatsapp-media-preview';
import { MessageStatusTicks } from '@/components/message-status-ticks';
import { toast } from 'sonner';

interface BroadcastSummaryOption {
  id: string;
  name: string;
  templateName: string;
  createdAt: string;
}

interface BroadcastThreadSummary {
  id: string;
  inboxChannel: 'broadcast' | 'primary';
  lastBroadcastId?: string | null;
  lastBroadcastName?: string | null;
  lastBroadcastAt?: string | null;
  promotedFromBroadcastAt?: string | null;
  status: string;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  lastMessageSenderType?: string | null;
  lastMessageStatus?: string | null;
  contact: {
    id: string;
    name: string | null;
    phone: string;
  };
}

interface MessageItem {
  id: string;
  messageId?: string;
  senderType: string;
  senderDisplayName: string | null;
  contentType: string;
  contentText: string | null;
  mediaUrl: string | null;
  mediaType?: string | null;
  broadcastName?: string | null;
  interactivePayload?: Record<string, unknown> | null;
  status: string;
  errorTitle?: string | null;
  createdAt: string;
}

interface BroadcastThreadDetail extends BroadcastThreadSummary {
  messages: MessageItem[];
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getInitials(name: string | null | undefined, phone: string): string {
  const clean = (name || '').trim();
  if (clean) {
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }
  return phone.replace(/[^\d]/g, '').slice(-2) || 'CU';
}

export default function BroadcastInboxPage() {
  const { socket, can } = useAuthSession();
  const canPromote = can('broadcast_inbox', 'write');

  const [tab, setTab] = useState<'awaiting' | 'replied'>('awaiting');
  const [broadcastId, setBroadcastId] = useState<string>('');
  const [search, setSearch] = useState('');

  const [campaigns, setCampaigns] = useState<BroadcastSummaryOption[]>([]);
  const [threads, setThreads] = useState<BroadcastThreadSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BroadcastThreadDetail | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');
  const [previewMedia, setPreviewMedia] = useState<MediaPreviewTarget | null>(null);
  const [promoting, setPromoting] = useState(false);

  const endRef = useRef<HTMLDivElement | null>(null);

  const loadThreads = useCallback(async () => {
    try {
      const q = new URLSearchParams({ channel: 'broadcast' });
      if (tab === 'replied') q.set('filter', 'replied');
      if (broadcastId) q.set('broadcastId', broadcastId);
      if (search.trim()) q.set('search', search.trim());

      const rows = await apiFetch<BroadcastThreadSummary[]>(
        `/api/inbox/conversations?${q.toString()}`,
      );
      setThreads(rows);
      if (selectedId && !rows.some((r) => r.id === selectedId)) {
        setSelectedId(null);
        setDetail(null);
      }
    } catch {
      // ignore if user lacks broadcasts permission
    }
  }, [tab, broadcastId, search, selectedId]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const d = await apiFetch<BroadcastThreadDetail>(`/api/inbox/conversations/${id}?silent=1`);
      setDetail(d);
    } catch {
      setDetail(null);
    }
  }, []);

  useEffect(() => {
    void apiFetch<BroadcastSummaryOption[]>('/api/broadcasts')
      .then(setCampaigns)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (detail) {
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' }));
    }
  }, [detail?.id, detail?.messages.length, detail]);

  useEffect(() => {
    if (!socket) return;
    const refreshAll = () => {
      void loadThreads();
      if (selectedId) void loadDetail(selectedId);
    };
    const onMessageStatus = ({
      conversationId,
      id,
      messageId,
      status,
      errorTitle,
    }: {
      conversationId: string;
      id?: string;
      messageId?: string;
      status: string;
      errorTitle?: string | null;
    }) => {
      if (selectedId !== conversationId) return;
      setDetail((prev) => {
        if (!prev || prev.id !== conversationId) return prev;
        return {
          ...prev,
          messages: prev.messages.map((m) =>
            (id && m.id === id) || (messageId && m.messageId === messageId)
              ? { ...m, status, ...(errorTitle !== undefined ? { errorTitle } : {}) }
              : m,
          ),
        };
      });
    };

    socket.on('broadcast_inbox:updated', refreshAll);
    socket.on('conversation:promoted', refreshAll);
    socket.on('message:new', refreshAll);
    socket.on('message:status', onMessageStatus);
    return () => {
      socket.off('broadcast_inbox:updated', refreshAll);
      socket.off('conversation:promoted', refreshAll);
      socket.off('message:new', refreshAll);
      socket.off('message:status', onMessageStatus);
    };
  }, [socket, selectedId, loadThreads, loadDetail]);

  const handleManualPromote = async (id: string) => {
    setPromoting(true);
    try {
      await apiFetch(`/api/inbox/conversations/${id}/promote`, { method: 'POST' });
      toast.success('Moved to Primary Inbox with full message history');
      setSelectedId(null);
      setDetail(null);
      setMobileView('list');
      await loadThreads();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to move conversation');
    } finally {
      setPromoting(false);
    }
  };

  return (
    <div className="flex h-[calc(100dvh-10rem)] lg:h-[calc(100vh-8rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-[#222e35] dark:bg-[#111b21]">
      {/* Left Pane: Broadcast Threads */}
      <div
        className={`w-full lg:w-[360px] shrink-0 flex-col border-r border-slate-200 bg-white dark:border-[#222e35] dark:bg-[#111b21] ${
          mobileView === 'list' ? 'flex' : 'hidden lg:flex'
        }`}
      >
        <div className="space-y-3 border-b border-slate-200 p-3.5 dark:border-[#222e35]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                <Radio className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-[#e9edef]">
                  Broadcast Inbox
                </h2>
                <p className="text-[10px] text-slate-500 dark:text-[#8696a0]">
                  Isolated until customer replies
                </p>
              </div>
            </div>
            <Link
              href="/broadcasts"
              className="rounded-lg bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-[#00a884] hover:text-white dark:bg-[#202c33] dark:text-[#cbd5e1]"
            >
              Campaigns
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#202c33]">
            <button
              type="button"
              onClick={() => {
                setTab('awaiting');
                setSelectedId(null);
                setDetail(null);
              }}
              className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                tab === 'awaiting'
                  ? 'bg-[#00a884] text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#8696a0]'
              }`}
            >
              Awaiting Reply
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('replied');
                setSelectedId(null);
                setDetail(null);
              }}
              className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                tab === 'replied'
                  ? 'bg-[#00a884] text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#8696a0]'
              }`}
            >
              Replied → Primary
            </button>
          </div>

          <select
            value={broadcastId}
            onChange={(e) => setBroadcastId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none dark:border-[#2a3942] dark:bg-[#202c33] dark:text-white"
          >
            <option value="">All Broadcast Campaigns ({campaigns.length})</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.templateName})
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, or campaign..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#00a884] dark:border-[#2a3942] dark:bg-[#202c33] dark:text-white dark:placeholder-[#8696a0]"
            />
          </div>
        </div>

        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-[#222e35]">
          {threads.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-8 text-center">
              <Radio className="h-9 w-9 text-slate-400 opacity-50" />
              <p className="mt-2.5 text-xs font-bold text-slate-700 dark:text-[#e9edef]">
                {tab === 'awaiting'
                  ? 'No unreplied broadcast chats here'
                  : 'No replied broadcast chats yet'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-[#8696a0]">
                {tab === 'awaiting'
                  ? 'Dispatched broadcast messages appear here instead of crowding your Primary Inbox.'
                  : 'When a recipient replies to a broadcast, they appear here and automatically move to Primary Inbox.'}
              </p>
            </div>
          ) : (
            threads.map((t) => {
              const active = t.id === selectedId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(t.id);
                    setMobileView('chat');
                  }}
                  className={`flex w-full items-start gap-3 p-3.5 text-left transition ${
                    active
                      ? 'bg-[#00a884]/10 border-l-4 border-l-[#00a884]'
                      : 'hover:bg-slate-50 dark:hover:bg-[#202c33]/60'
                  }`}
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-xs font-black text-amber-500">
                    {getInitials(t.contact.name, t.contact.phone)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-extrabold text-slate-900 dark:text-[#e9edef]">
                        {t.contact.name || t.contact.phone}
                      </p>
                      <span className="shrink-0 text-[10px] text-slate-400">
                        {formatShortTime(t.lastBroadcastAt || t.lastMessageAt)}
                      </span>
                    </div>
                    <p className="truncate font-mono text-[10px] text-slate-500 dark:text-[#8696a0]">
                      {t.contact.phone}
                    </p>
                    {t.lastBroadcastName && (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-500">
                        <Radio className="h-2.5 w-2.5" /> {t.lastBroadcastName}
                      </span>
                    )}
                    <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-slate-600 dark:text-[#cbd5e1]">
                      {(!t.lastMessageSenderType || t.lastMessageSenderType !== 'customer') &&
                        t.lastMessageStatus && <MessageStatusTicks compact status={t.lastMessageStatus} />}
                      <span className="truncate">{t.lastMessageText || 'Broadcast template dispatched'}</span>
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Pane: Full Message History */}
      <div
        className={`flex-1 flex-col bg-[#efeae2] dark:bg-[#0b141a] ${
          mobileView === 'chat' ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {!detail ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-500/15 text-amber-500">
              <Inbox className="h-8 w-8" />
            </div>
            <h3 className="mt-4 text-base font-extrabold text-slate-800 dark:text-[#e9edef]">
              Broadcast Inbox (Isolated from Primary Inbox)
            </h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-600 dark:text-[#8696a0]">
              Mass broadcast dispatches stay here so your Primary Inbox stays clean and focused on active customer conversations.
              The moment any recipient replies, their complete message history automatically moves to <strong>Primary Inbox</strong>.
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 dark:border-[#222e35] dark:bg-[#202c33]">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileView('list')}
                  className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-[#cbd5e1] dark:hover:bg-[#111b21] lg:hidden"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-xs font-black text-white">
                  {getInitials(detail.contact.name, detail.contact.phone)}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-slate-900 dark:text-[#e9edef]">
                    {detail.contact.name || 'Unnamed Customer'}
                  </p>
                  <p className="truncate font-mono text-[11px] text-slate-500 dark:text-[#8696a0]">
                    {detail.contact.phone}
                    {detail.lastBroadcastName ? ` · Campaign: ${detail.lastBroadcastName}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {detail.inboxChannel === 'primary' ? (
                  <Link
                    href={`/inbox?chat=${detail.id}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a884] px-3.5 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#008f6f]"
                  >
                    <span>Open in Primary Inbox</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                ) : (
                  canPromote && (
                    <button
                      type="button"
                      disabled={promoting}
                      onClick={() => void handleManualPromote(detail.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#00a884]/50 bg-[#00a884]/15 px-3 py-1.5 text-xs font-extrabold text-[#00a884] hover:bg-[#00a884]/25 disabled:opacity-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {promoting ? 'Moving...' : 'Move to Primary Inbox'}
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Info Banner */}
            <div
              className={`border-b px-4 py-2 text-[11px] font-semibold ${
                detail.inboxChannel === 'primary'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {detail.inboxChannel === 'primary'
                ? 'Customer replied! This conversation (including full prior message history) has moved to the Primary Inbox.'
                : 'Awaiting customer reply — staying safely inside Broadcast Inbox so Primary Inbox stays uncluttered. Automatically moves to Primary Inbox on reply.'}
            </div>

            {/* Messages Timeline */}
            <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
              {detail.messages.map((m) => {
                const isInbound = m.senderType === 'customer';
                return (
                  <div
                    key={m.id}
                    className={`flex ${isInbound ? 'justify-start' : 'justify-end'}`}
                  >
                    <div
                      className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 text-xs shadow-xs ${
                        isInbound
                          ? 'bg-white text-slate-900 dark:bg-[#202c33] dark:text-[#e9edef]'
                          : 'bg-[#d9fdd3] text-slate-900 dark:bg-[#005c4b] dark:text-[#e9edef]'
                      }`}
                    >
                      {!isInbound && (
                        <p className="mb-1 flex items-center gap-1 text-[10px] font-extrabold opacity-75">
                          <Send className="h-2.5 w-2.5" />
                          {m.broadcastName ? `Broadcast · ${m.broadcastName}` : m.senderDisplayName || 'Broadcast'}
                        </p>
                      )}
                      {isInbound && (
                        <p className="mb-1 flex items-center gap-1 text-[10px] font-extrabold text-[#00a884]">
                          <User className="h-2.5 w-2.5" />
                          {m.senderDisplayName || detail.contact.name || 'Customer'}
                        </p>
                      )}

                      {m.mediaUrl && (
                        <div className="mb-2">
                          <MediaAttachmentBubble
                            message={m}
                            isCustomer={isInbound}
                            onPreview={(target) => setPreviewMedia(target)}
                          />
                        </div>
                      )}

                      {m.contentText && (
                        <p className="whitespace-pre-wrap break-words leading-relaxed">
                          {m.contentText}
                        </p>
                      )}

                      <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[10px] opacity-80">
                        <Clock className="h-2.5 w-2.5" />
                        <span>{formatShortTime(m.createdAt)}</span>
                        {!isInbound && (
                          <MessageStatusTicks status={m.status} errorTitle={m.errorTitle} showLabel />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>
          </>
        )}
      </div>

      <MediaPreviewModal target={previewMedia} onClose={() => setPreviewMedia(null)} />
    </div>
  );
}
