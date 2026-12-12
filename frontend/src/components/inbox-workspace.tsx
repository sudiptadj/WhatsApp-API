'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  BookmarkCheck,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Copy,
  CornerUpLeft,
  Crown,
  ExternalLink,
  FileCheck2,
  Lock,
  Mic,
  Paperclip,
  Pause,
  Play,
  Reply,
  RotateCw,
  Search,
  Send,
  Smile,
  SmilePlus,
  Sparkles,
  Square,
  Timer,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch, formatDuration } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  MediaAttachmentBubble,
  MediaPreviewModal,
  type MediaPreviewTarget,
} from '@/components/whatsapp-media-preview';
import { ConfirmDeleteModal } from '@/components/confirm-delete-modal';
import { MessageStatusTicks } from '@/components/message-status-ticks';
import {
  createDateRangePreset,
  DateRangePicker,
  type DateRangeValue,
} from '@/components/date-range-picker';
import { toast } from 'sonner';

interface ConversationSummary {
  id: string;
  status: string;
  assignedAgentId: string | null;
  assignedAgent?: { id: string; fullName: string; role: string } | null;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  lastMessageSenderType?: string | null;
  lastMessageStatus?: string | null;
  unreadCount: number;
  lastInboundAt?: string | null;
  lastCustomerMessageAt?: string | null;
  windowExpiresAt: string | null;
  freeEntryPendingReferralAt?: string | null;
  freeEntryExpiresAt?: string | null;
  referralSourceType?: string | null;
  referralSourceId?: string | null;
  referralHeadline?: string | null;
  referralBody?: string | null;
  referralSourceUrl?: string | null;
  closedAt?: string | null;
  closedById?: string | null;
  closedByName?: string | null;
  needsAttention: boolean;
  chatStartedAt?: string | null;
  chatStartedById?: string | null;
  chatStartedByName?: string | null;
  roundRobinActive: boolean;
  roundRobinCycleCount?: number;
  lastBroadcastName?: string | null;
  promotedFromBroadcastAt?: string | null;
  contact: {
    id: string;
    name: string | null;
    phone: string;
    email: string | null;
    company: string | null;
    tags?: Array<{ id: string; name: string; color: string }>;
  };
}

interface TimelineEvent {
  id: string;
  eventType: string;
  fromUserName: string | null;
  toUserName: string | null;
  actorName: string | null;
  note: string | null;
  createdAt: string;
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
  interactivePayload?: Record<string, unknown> | null;
  status: string;
  replyToMessageId?: string | null;
  reactions?: Array<{
    id: string;
    actorType: string;
    actorId?: string | null;
    emoji: string;
  }>;
  errorTitle?: string | null;
  aiGenerated: boolean;
  createdAt: string;
}

const WA_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉'];

const WA_EMOJI_GROUPS: Array<{ label: string; emojis: string[] }> = [
  {
    label: 'Smileys',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇',
      '🙂', '😉', '😍', '🥰', '😘', '😋', '😎', '🤩', '🥳', '🤔',
      '😐', '😏', '😔', '😢', '😭', '😤', '🤯', '😳', '🥺', '😴',
    ],
  },
  {
    label: 'Hands & Hearts',
    emojis: [
      '👍', '👎', '👌', '✌️', '🤞', '👏', '🙌', '🤝', '🙏', '💪',
      '👋', '🤙', '🫶', '❤️', '🧡', '💛', '💚', '💙', '💜', '🤍',
      '💯', '✨', '🔥', '🎉', '🎊', '⭐', '🌟', '⚡', '✅', '❌',
    ],
  },
  {
    label: 'Work & Shopping',
    emojis: [
      '📦', '🛒', '🛍️', '💳', '💰', '🧾', '🚚', '📍', '📞', '💬',
      '📩', '📅', '⏰', '🔔', '🎁', '🏷️', '🔒', '🔑', '📝', '🚀',
    ],
  },
];

interface ConversationDetail extends ConversationSummary {
  messages: MessageItem[];
  assignmentEvents: TimelineEvent[];
  contact: ConversationSummary['contact'] & {
    notes: Array<{ id: string; noteText: string; createdAt: string; user?: { fullName: string } }>;
    deals?: Array<{
      id: string;
      title: string;
      value: number;
      currency: string;
      status: string;
      stage?: { name: string } | null;
    }>;
    customValues?: Array<{
      id: string;
      value: string | null;
      customField?: { label: string } | null;
    }>;
  };
}

interface QuickReplyOption {
  id: string;
  title: string;
  shortcut?: string | null;
  category: string;
  contentText?: string | null;
  mediaUrl?: string | null;
  mediaType?: string | null;
  filename?: string | null;
}

interface TemplateOption {
  id: string;
  name: string;
  category: string;
  language: string;
  bodyText: string;
  footerText?: string | null;
  status: string;
}

interface TransferCandidate {
  id: string;
  fullName: string;
  role: string;
  isOnline?: boolean;
  isActive?: boolean;
  pendingAdminApproval?: boolean;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getLocalYmdKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatWhatsAppTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatWhatsAppDateDivider(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);

  const key = getLocalYmdKey(iso);
  const todayKey = getLocalYmdKey(now.toISOString());
  const yestKey = getLocalYmdKey(yest.toISOString());

  if (key === todayKey) return 'Today';
  if (key === yestKey) return 'Yesterday';
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

function formatNoteDate(iso: string): string {
  const d = new Date(iso);
  const day = String(d.getDate()).padStart(2, '0');
  return `${day} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

function formatWhatsAppListDate(iso: string | null): string {
  if (!iso) return '';
  const div = formatWhatsAppDateDivider(iso);
  if (div === 'Today') return formatWhatsAppTime(iso);
  return div;
}

function getContactInitials(name: string | null | undefined, phone: string): string {
  const clean = (name || '').trim();
  if (clean) {
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }
  const digits = phone.replace(/[^\d]/g, '');
  return digits.slice(-2) || 'CU';
}

function get24hWindowState(
  c: {
    windowExpiresAt?: string | null;
    lastCustomerMessageAt?: string | null;
  },
  nowMs: number,
) {
  const expMs = c.windowExpiresAt
    ? Date.parse(c.windowExpiresAt)
    : c.lastCustomerMessageAt
      ? Date.parse(c.lastCustomerMessageAt) + 24 * 60 * 60 * 1000
      : NaN;

  if (Number.isNaN(expMs)) {
    return {
      isExpired: true,
      remainingMs: 0,
      hms: '00:00:00',
      shortLabel: '24h Closed',
      tone: 'expired' as const,
    };
  }

  const remainingMs = Math.max(0, expMs - nowMs);
  if (remainingMs <= 0) {
    return {
      isExpired: true,
      remainingMs: 0,
      hms: '00:00:00',
      shortLabel: '24h Closed',
      tone: 'expired' as const,
    };
  }

  const totalSec = Math.floor(remainingMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const hms = `${pad(h)}:${pad(m)}:${pad(s)}`;
  const shortLabel = h >= 1 ? `${h}h left` : `${Math.max(1, m)}m left`;
  const tone =
    remainingMs <= 60 * 60 * 1000
      ? ('urgent' as const)
      : remainingMs <= 6 * 60 * 60 * 1000
        ? ('warning' as const)
        : ('open' as const);

  return {
    isExpired: false,
    remainingMs,
    hms,
    shortLabel,
    tone,
  };
}

function get72hAdWindowState(
  c: {
    freeEntryPendingReferralAt?: string | null;
    freeEntryExpiresAt?: string | null;
  },
  nowMs: number,
) {
  const activeExpMs = c.freeEntryExpiresAt ? Date.parse(c.freeEntryExpiresAt) : NaN;
  if (!Number.isNaN(activeExpMs) && activeExpMs > nowMs) {
    const remainingMs = activeExpMs - nowMs;
    const totalSec = Math.floor(remainingMs / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      status: 'active' as const,
      remainingMs,
      hms: `${pad(h)}:${pad(m)}:${pad(s)}`,
      hoursLeft: h,
    };
  }

  const pendingMs = c.freeEntryPendingReferralAt ? Date.parse(c.freeEntryPendingReferralAt) : NaN;
  if (!Number.isNaN(pendingMs)) {
    const deadlineMs = pendingMs + 24 * 60 * 60 * 1000;
    if (deadlineMs > nowMs) {
      return {
        status: 'pending' as const,
        remainingMs: deadlineMs - nowMs,
        hms: '',
        hoursLeft: Math.floor((deadlineMs - nowMs) / 3600_000),
      };
    }
  }

  return { status: 'none' as const, remainingMs: 0, hms: '', hoursLeft: 0 };
}

type InboxWorkspaceMode = 'primary' | 'closed_24h';
type PrimaryTabKey = 'all' | 'unread' | 'open' | 'needs_attention' | 'closed';

function InboxWorkspaceContent({ mode = 'primary' }: { mode?: InboxWorkspaceMode }) {
  const { user, socket, socketConnected, can } = useAuthSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlChatId = searchParams.get('chat');
  const urlFilter = searchParams.get('filter');
  const isClosed24hMode = mode === 'closed_24h';
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => urlChatId);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeValue>(() =>
    createDateRangePreset('all_time'),
  );
  const [statusFilter, setStatusFilter] = useState<PrimaryTabKey>(() => {
    if (
      urlFilter === 'unread' ||
      urlFilter === 'open' ||
      urlFilter === 'needs_attention' ||
      urlFilter === 'closed'
    ) {
      return urlFilter;
    }
    return 'all';
  });

  useEffect(() => {
    if (urlChatId) {
      setSelectedId(urlChatId);
      setMobileView('chat');
    }
  }, [urlChatId]);

  useEffect(() => {
    if (!isClosed24hMode && urlFilter === 'expired_24h') {
      router.replace('/closed-24h');
      return;
    }
    if (
      urlFilter === 'unread' ||
      urlFilter === 'open' ||
      urlFilter === 'needs_attention' ||
      urlFilter === 'closed' ||
      urlFilter === 'all'
    ) {
      setStatusFilter(urlFilter);
    }
  }, [urlFilter, isClosed24hMode, router]);
  const [needsAttentionCount, setNeedsAttentionCount] = useState(0);
  const [unreadTabCount, setUnreadTabCount] = useState(0);
  const [openTabCount, setOpenTabCount] = useState(0);
  const [closedTabCount, setClosedTabCount] = useState(0);
  const [totalPrimaryCount, setTotalPrimaryCount] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [metaSyncWarning, setMetaSyncWarning] = useState<string | null>(null);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyingTo, setReplyingTo] = useState<MessageItem | null>(null);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const [quickReplies, setQuickReplies] = useState<QuickReplyOption[]>([]);
  const [showQuickMenu, setShowQuickMenu] = useState(false);

  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [approvedTemplates, setApprovedTemplates] = useState<TemplateOption[]>([]);
  const [selectedTplId, setSelectedTplId] = useState('');
  const [tplParams, setTplParams] = useState<string[]>([]);
  const [sendingTpl, setSendingTpl] = useState(false);

  const [candidates, setCandidates] = useState<TransferCandidate[]>([]);
  const [transferTarget, setTransferTarget] = useState('');
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [mobileView, setMobileView] = useState<'list' | 'chat' | 'profile'>(() => {
    if (typeof window === 'undefined') return 'list';
    return new URLSearchParams(window.location.search).get('chat') ? 'chat' : 'list';
  });

  const [previewMedia, setPreviewMedia] = useState<MediaPreviewTarget | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedVoice, setRecordedVoice] = useState<{
    blob: Blob;
    url: string;
    filename: string;
    mimeType: string;
    duration: number;
  } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordDiscardRef = useRef(false);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingDurationRef = useRef(0);
  const [confirmDeleteChatOpen, setConfirmDeleteChatOpen] = useState(false);
  const [deletingChat, setDeletingChat] = useState(false);
  const [typingByConv, setTypingByConv] = useState<
    Record<string, { actorName: string; senderType: string; expiresAt: number }>
  >({});
  const lastTypingSentRef = useRef<{ convId: string; ts: number }>({ convId: '', ts: 0 });
  const typingIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledConvRef = useRef<string | null>(null);
  const lastScrolledMsgIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  const listRequestSeqRef = useRef(0);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // Live 1-second reverse countdown clock for 24-hour WhatsApp window + prune stale typing badges
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setTypingByConv((prev) => {
        const keys = Object.keys(prev);
        if (keys.length === 0) return prev;
        let changed = false;
        const next: typeof prev = {};
        for (const k of keys) {
          if (prev[k].expiresAt > now) {
            next[k] = prev[k];
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const isPendingApproval = user?.role !== 'ADMIN' && Boolean(user?.pendingAdminApproval);
  const canReadCurrent = isClosed24hMode ? can('closed_24h', 'read') : can('inbox', 'read');
  const canWrite =
    can(isClosed24hMode ? 'closed_24h' : 'inbox', 'write') && !isPendingApproval;
  const canReadQuickReplies = can('quick_replies', 'read');

  const loadList = useCallback(async () => {
    const seq = ++listRequestSeqRef.current;
    try {
      const params = new URLSearchParams();
      if (isClosed24hMode) {
        params.set('filter', 'expired_24h');
        if (search.trim()) params.set('search', search.trim());
        if (user?.role === 'ADMIN') {
          if (dateRange.from) params.set('from', dateRange.from);
          if (dateRange.to) params.set('to', dateRange.to);
        }
      } else {
        if (statusFilter === 'unread') {
          params.set('filter', 'unread');
        } else if (statusFilter === 'needs_attention') {
          params.set('filter', 'needs_attention');
        } else if (statusFilter !== 'all') {
          params.set('status', statusFilter);
        }
        if (search.trim()) params.set('search', search.trim());
      }
      const [rows, summary] = await Promise.all([
        apiFetch<ConversationSummary[]>(`/api/inbox/conversations?${params.toString()}`),
        apiFetch<{
          totalPrimaryCount?: number;
          needsAttentionCount: number;
          unreadCount: number;
          openCount?: number;
          closedCount?: number;
        }>('/api/inbox/summary').catch(() => null),
      ]);
      if (seq !== listRequestSeqRef.current) return;
      setConversations(rows);
      const localAttention = rows.filter((c) => c.needsAttention && c.status !== 'closed').length;
      setNeedsAttentionCount(summary ? summary.needsAttentionCount : localAttention);
      if (summary) {
        if (typeof summary.unreadCount === 'number') setUnreadTabCount(summary.unreadCount);
        if (typeof summary.openCount === 'number') setOpenTabCount(summary.openCount);
        if (typeof summary.closedCount === 'number') setClosedTabCount(summary.closedCount);
        if (typeof summary.totalPrimaryCount === 'number') {
          setTotalPrimaryCount(summary.totalPrimaryCount);
        }
      } else if (!isClosed24hMode && statusFilter === 'all' && !search.trim()) {
        setTotalPrimaryCount(rows.length);
      }
      const curSelected = selectedIdRef.current;
      if (curSelected && !rows.some((r) => r.id === curSelected)) {
        if (!isClosed24hMode && statusFilter === 'unread' && rows.length > 0 && typeof window !== 'undefined' && window.innerWidth >= 768) {
          setSelectedId(rows[0].id);
        } else {
          setSelectedId(null);
          setDetail(null);
        }
      } else if (
        !curSelected &&
        !isClosed24hMode &&
        statusFilter === 'unread' &&
        rows.length > 0 &&
        typeof window !== 'undefined' &&
        window.innerWidth >= 768
      ) {
        setSelectedId(rows[0].id);
      }
    } catch {
      // ignore
    }
  }, [isClosed24hMode, statusFilter, search, dateRange, user?.role]);

  const loadDetail = useCallback(async (id: string, silent = false) => {
    try {
      const qs = silent ? '?silent=1' : '';
      const d = await apiFetch<ConversationDetail>(`/api/inbox/conversations/${id}${qs}`);
      setDetail(d);
    } catch {
      setDetail(null);
      setSelectedId(null);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    setReplyingTo(null);
    setShowEmojiPicker(false);
    setReactionTargetId(null);
    setMetaSyncWarning(null);
    setRecordedVoice((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
    if (selectedId) void loadDetail(selectedId, false);
  }, [selectedId, loadDetail]);

  // Send WhatsApp blue-tick read receipt ONLY after Start Chat has been clicked
  useEffect(() => {
    if (!selectedId || !detail || detail.id !== selectedId) return;
    if (!detail.chatStartedAt || detail.status === 'closed') return;
    const markVisibleRead = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void apiFetch(`/api/inbox/conversations/${selectedId}/read`, { method: 'POST' })
        .then(() => loadList())
        .catch(() => undefined);
    };
    window.addEventListener('focus', markVisibleRead);
    document.addEventListener('visibilitychange', markVisibleRead);
    return () => {
      window.removeEventListener('focus', markVisibleRead);
      document.removeEventListener('visibilitychange', markVisibleRead);
    };
  }, [selectedId, detail?.id, detail?.chatStartedAt, detail?.status, loadList]);

  useEffect(() => {
    void apiFetch<TransferCandidate[]>('/api/users')
      .then(setCandidates)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!canReadQuickReplies) {
      setQuickReplies([]);
      return;
    }
    void apiFetch<QuickReplyOption[]>('/api/quick-replies')
      .then(setQuickReplies)
      .catch(() => undefined);
  }, [canReadQuickReplies]);

  // Always show the latest message first when opening a chat or receiving/sending new messages
  const lastMessageId = detail?.messages[detail.messages.length - 1]?.id ?? null;

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!detail || !container) return;

    const convChanged = lastScrolledConvRef.current !== detail.id;
    const hasNewMsg = lastScrolledMsgIdRef.current !== lastMessageId;

    if (convChanged || hasNewMsg) {
      lastScrolledConvRef.current = detail.id;
      lastScrolledMsgIdRef.current = lastMessageId;
      requestAnimationFrame(() => {
        if (!messagesContainerRef.current) return;
        if (convChanged) {
          messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
        } else {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        }
      });
    }
  }, [detail?.id, lastMessageId, detail]);

  // Live Socket.IO updates (instant unassign removal + new messages + status + timeline)
  useEffect(() => {
    if (!socket) return;
    const onUnassigned = ({ conversationId }: { conversationId: string }) => {
      void loadList();
      if (selectedId === conversationId && user?.role === 'AGENT') {
        setSelectedId(null);
        setDetail(null);
        setMobileView('list');
      }
    };
    const onAssigned = () => void loadList();
    const onUpdated = ({ conversationId }: { conversationId: string }) => {
      void loadList();
      if (selectedId === conversationId) void loadDetail(conversationId);
    };
    const onMessage = ({ conversationId, message }: { conversationId: string; message?: MessageItem }) => {
      if (message) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  lastMessageText: message.contentText || c.lastMessageText,
                  lastMessageAt: message.createdAt || c.lastMessageAt,
                  lastMessageSenderType: message.senderType || c.lastMessageSenderType,
                  lastMessageStatus: message.status || c.lastMessageStatus,
                }
              : c,
          ),
        );
      }
      void loadList();
      if (selectedId === conversationId) {
        if (message) {
          setDetail((prev) => {
            if (!prev || prev.id !== conversationId) return prev;
            if (prev.messages.some((m) => m.id === message.id)) return prev;
            return { ...prev, messages: [...prev.messages, message] };
          });
        }
        const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        void loadDetail(conversationId, isHidden);
      }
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
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, lastMessageStatus: status } : c)),
      );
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
    const onTyping = (payload: {
      conversationId?: string;
      userId?: string | null;
      actorName?: string;
      senderType?: string;
      isTyping?: boolean;
    }) => {
      if (!payload?.conversationId) return;
      const cid = payload.conversationId;
      // Don't show own typing indicator back to self
      if (payload.userId && payload.userId === user?.id) return;
      setTypingByConv((prev) => {
        const next = { ...prev };
        if (!payload.isTyping) {
          delete next[cid];
        } else {
          next[cid] = {
            actorName: payload.actorName || (payload.senderType === 'bot' ? 'MeadowKart AI' : 'Agent'),
            senderType: payload.senderType || 'agent',
            expiresAt: Date.now() + 25_000,
          };
        }
        return next;
      });
    };
    const onDeleted = ({ conversationId }: { conversationId: string }) => {
      void loadList();
      if (selectedId === conversationId) {
        setSelectedId(null);
        setDetail(null);
        setMobileView('list');
      }
    };

    socket.on('conversation:unassigned', onUnassigned);
    socket.on('conversation:assigned', onAssigned);
    socket.on('conversation:updated', onUpdated);
    socket.on('conversation:promoted', onAssigned);
    socket.on('conversation:timeline', onUpdated);
    socket.on('message:new', onMessage);
    socket.on('message:status', onMessageStatus);
    socket.on('conversation:typing', onTyping);
    socket.on('message:reaction', onUpdated);
    socket.on('conversation:deleted', onDeleted);
    const onQuickRepliesUpdated = () => {
      if (!canReadQuickReplies) return;
      void apiFetch<QuickReplyOption[]>('/api/quick-replies')
        .then(setQuickReplies)
        .catch(() => undefined);
    };
    socket.on('quick_replies:updated', onQuickRepliesUpdated);

    return () => {
      socket.off('conversation:unassigned', onUnassigned);
      socket.off('conversation:assigned', onAssigned);
      socket.off('conversation:updated', onUpdated);
      socket.off('conversation:promoted', onAssigned);
      socket.off('conversation:timeline', onUpdated);
      socket.off('message:new', onMessage);
      socket.off('message:status', onMessageStatus);
      socket.off('conversation:typing', onTyping);
      socket.off('message:reaction', onUpdated);
      socket.off('conversation:deleted', onDeleted);
      socket.off('quick_replies:updated', onQuickRepliesUpdated);
    };
  }, [socket, selectedId, user?.role, user?.id, loadList, loadDetail, canReadQuickReplies]);

  // Lightweight fallback sync when WebSocket is disconnected (e.g. through restricted HTTP proxies)
  useEffect(() => {
    if (socketConnected) return;
    const timer = setInterval(() => {
      void loadList();
      if (selectedId) {
        const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        void loadDetail(selectedId, isHidden);
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [socketConnected, selectedId, loadList, loadDetail]);

  const notifyTyping = useCallback(
    (conversationId: string, hasText: boolean) => {
      if (!canWrite || !detail || detail.id !== conversationId) return;
      if (!detail.chatStartedAt || detail.status === 'closed') return;

      if (typingIdleTimerRef.current) {
        clearTimeout(typingIdleTimerRef.current);
        typingIdleTimerRef.current = null;
      }

      if (!hasText) {
        void apiFetch(`/api/inbox/conversations/${conversationId}/typing`, {
          method: 'POST',
          body: JSON.stringify({ isTyping: false }),
        }).catch(() => undefined);
        return;
      }

      const now = Date.now();
      if (
        lastTypingSentRef.current.convId !== conversationId ||
        now - lastTypingSentRef.current.ts >= 4000
      ) {
        lastTypingSentRef.current = { convId: conversationId, ts: now };
        void apiFetch<{ ok: boolean; metaTypingSynced?: boolean; metaError?: string }>(
          `/api/inbox/conversations/${conversationId}/typing`,
          {
            method: 'POST',
            body: JSON.stringify({ isTyping: true }),
          },
        )
          .then((res) => {
            if (res.metaTypingSynced === false && res.metaError) {
              setMetaSyncWarning(res.metaError);
            } else if (res.metaTypingSynced === true) {
              setMetaSyncWarning(null);
            }
          })
          .catch(() => undefined);
      }

      typingIdleTimerRef.current = setTimeout(() => {
        void apiFetch(`/api/inbox/conversations/${conversationId}/typing`, {
          method: 'POST',
          body: JSON.stringify({ isTyping: false }),
        }).catch(() => undefined);
      }, 3500);
    },
    [canWrite, detail],
  );

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !composer.trim() || !canWrite) return;
    if (typingIdleTimerRef.current) {
      clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = null;
    }
    lastTypingSentRef.current = { convId: '', ts: 0 };
    setSending(true);
    try {
      const saved = await apiFetch<MessageItem>('/api/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: detail.id,
          contentType: 'text',
          contentText: composer.trim(),
          ...(replyingTo ? { replyToMessageId: replyingTo.id } : {}),
        }),
      });
      setComposer('');
      setReplyingTo(null);
      setShowEmojiPicker(false);
      await loadDetail(detail.id);
      await loadList();
      if (saved.status === 'failed' && saved.errorTitle) {
        setMetaSyncWarning(saved.errorTitle);
        toast.error(saved.errorTitle);
      } else {
        setMetaSyncWarning(null);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send');
    } finally {
      setSending(false);
    }
  };

  const handleStartChat = async () => {
    if (!detail || !canWrite || startingChat) return;
    const convId = detail.id;
    setStartingChat(true);
    const shouldMoveToOpenTab =
      statusFilter === 'unread' ||
      statusFilter === 'closed' ||
      (statusFilter === 'needs_attention' && detail.needsAttention);
    const wasClosed = detail.status === 'closed';
    try {
      await apiFetch(`/api/inbox/conversations/${convId}/start-chat`, {
        method: 'POST',
      })
        .then((res: unknown) => {
          const r = res as { metaReadSynced?: boolean; metaError?: string | null };
          if (r && r.metaReadSynced === false && r.metaError) {
            setMetaSyncWarning(r.metaError);
            toast.warning(`Chat started in CRM, but Meta API rejected Blue Tick: ${r.metaError}`);
          } else {
            setMetaSyncWarning(null);
          }
        });
      toast.success(
        wasClosed
          ? 'Chat reopened! You can now reply to this customer.'
          : 'Chat started! Moved to Open and ready to reply.',
      );
      setSelectedId(convId);
      setMobileView('chat');
      await loadDetail(convId, false);
      if (shouldMoveToOpenTab) {
        setStatusFilter('open');
      } else {
        await loadList();
      }
      setTimeout(() => composerInputRef.current?.focus(), 80);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start chat');
    } finally {
      setStartingChat(false);
    }
  };

  const handleReact = async (messageId: string, emoji: string) => {
    if (!detail || !canWrite) return;
    setReactionTargetId(null);
    try {
      await apiFetch('/api/whatsapp/react', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: detail.id,
          messageId,
          emoji,
        }),
      });
      await loadDetail(detail.id, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Reaction failed');
    }
  };

  const insertComposerEmoji = (emoji: string) => {
    const input = composerInputRef.current;
    if (input && typeof input.selectionStart === 'number' && typeof input.selectionEnd === 'number') {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const next = composer.slice(0, start) + emoji + composer.slice(end);
      setComposer(next);
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(start + emoji.length, start + emoji.length);
      });
      return;
    }
    setComposer((prev) => `${prev}${emoji}`);
    composerInputRef.current?.focus();
  };

  const handleCopyPhone = async (phone?: string | null) => {
    const text = (phone || '').trim();
    if (!text) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedPhone(true);
      toast.success(`Copied ${text}`);
      setTimeout(() => setCopiedPhone(false), 1800);
    } catch {
      toast.error('Could not copy phone number');
    }
  };

  const uploadAndSendBlob = async (fileOrBlob: File | Blob, filename: string, mimeType: string) => {
    if (!detail || !canWrite) return;
    const form = new FormData();
    form.append('file', fileOrBlob, filename);
    setSending(true);
    try {
      const up = await apiFetch<{ url: string; filename: string; mimeType: string }>(
        '/api/whatsapp/upload',
        { method: 'POST', body: form },
      );
      const effectiveMime = (up.mimeType || mimeType || '').toLowerCase();
      const lowerName = (up.filename || filename).toLowerCase();
      const kind =
        effectiveMime.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp)$/.test(lowerName)
          ? 'image'
          : effectiveMime.startsWith('video/') || /\.(mp4|3gp|mov)$/.test(lowerName)
            ? 'video'
            : effectiveMime.startsWith('audio/') || /\.(ogg|opus|mp3|m4a|aac|amr|wav|webm)$/.test(lowerName)
              ? 'audio'
              : 'document';
      const saved = await apiFetch<MessageItem>('/api/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: detail.id,
          contentType: kind,
          mediaUrl: up.url,
          filename: up.filename || filename,
          mimeType: effectiveMime || undefined,
          contentText: up.filename || filename,
        }),
      });
      await loadDetail(detail.id);
      await loadList();
      if (saved.status === 'failed' && saved.errorTitle) {
        setMetaSyncWarning(saved.errorTitle);
        toast.error(saved.errorTitle);
      } else {
        setMetaSyncWarning(null);
        toast.success(kind === 'audio' ? 'Voice / audio sent' : 'File sent');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setSending(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail || !canWrite) return;
    await uploadAndSendBlob(file, file.name, file.type || 'application/octet-stream');
  };

  const clearRecordedVoice = useCallback(() => {
    setRecordedVoice((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const stopRecordingTracks = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setRecording(false);
    setRecordingPaused(false);
    setRecordingSeconds(0);
    recordingDurationRef.current = 0;
  }, []);

  useEffect(() => {
    return () => {
      stopRecordingTracks();
      clearRecordedVoice();
    };
  }, [stopRecordingTracks, clearRecordedVoice]);

  const handleStartVoiceRecord = async () => {
    if (!detail || !canWrite || recording || sending) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error('Microphone recording is not supported in this browser');
      return;
    }
    clearRecordedVoice();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = [
        'audio/ogg;codecs=opus',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/aac',
        'audio/mpeg',
        'audio/webm;codecs=opus',
        'audio/webm',
      ];
      const chosenMime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      recordDiscardRef.current = false;
      recordingDurationRef.current = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const shouldDiscard = recordDiscardRef.current;
        const duration = recordingDurationRef.current;
        const rawMime = recorder.mimeType || chosenMime || 'audio/mp4';
        const cleanMime = rawMime.split(';')[0].trim();
        const ext = cleanMime.includes('ogg')
          ? '.ogg'
          : cleanMime.includes('mp4') || cleanMime.includes('aac')
            ? '.m4a'
            : cleanMime.includes('mpeg')
              ? '.mp3'
              : '.webm';
        const chunks = [...audioChunksRef.current];
        audioChunksRef.current = [];
        stopRecordingTracks();
        if (!shouldDiscard && chunks.length > 0) {
          const blob = new Blob(chunks, { type: cleanMime });
          const url = URL.createObjectURL(blob);
          setRecordedVoice({
            blob,
            url,
            filename: `voice-${Date.now()}${ext}`,
            mimeType: cleanMime,
            duration,
          });
        }
      };

      recorder.start();
      setRecording(true);
      setRecordingPaused(false);
      setRecordingSeconds(0);
      recordTimerRef.current = setInterval(() => {
        recordingDurationRef.current += 1;
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      stopRecordingTracks();
      toast.error(err instanceof Error ? err.message : 'Microphone permission denied');
    }
  };

  const handleTogglePauseVoiceRecord = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      setRecordingPaused(true);
    } else if (rec.state === 'paused') {
      rec.resume();
      setRecordingPaused(false);
      recordTimerRef.current = setInterval(() => {
        recordingDurationRef.current += 1;
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    }
  };

  const handleFinishVoiceRecord = (discard: boolean) => {
    recordDiscardRef.current = discard;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopRecordingTracks();
    }
  };

  const handleSendRecordedVoice = async () => {
    if (!recordedVoice || !detail || !canWrite || sending) return;
    const target = recordedVoice;
    await uploadAndSendBlob(target.blob, target.filename, target.mimeType);
    clearRecordedVoice();
  };

  const handleAiDraft = async () => {
    if (!detail) return;
    setAiDrafting(true);
    try {
      const res = await apiFetch<{ draft: string }>('/api/ai/draft', {
        method: 'POST',
        body: JSON.stringify({ conversationId: detail.id }),
      });
      setComposer(res.draft);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI draft unavailable');
    } finally {
      setAiDrafting(false);
    }
  };

  const handleTransfer = async () => {
    if (!detail || !transferTarget) return;
    try {
      await apiFetch(`/api/routing/conversations/${detail.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: transferTarget,
          mode: user?.role === 'ADMIN' ? 'ADMIN_OVERRIDE' : 'TRANSFER',
        }),
      });
      toast.success('Chat assigned successfully');
      setShowTransferModal(false);
      await loadList();
      if (user?.role === 'AGENT') {
        setSelectedId(null);
        setDetail(null);
      } else {
        await loadDetail(detail.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Transfer failed');
    }
  };

  const handleTakeover = async () => {
    if (!detail) return;
    try {
      await apiFetch(`/api/routing/conversations/${detail.id}/takeover`, { method: 'POST' });
      toast.success('Chat taken over to your dashboard');
      await loadList();
      await loadDetail(detail.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Takeover failed');
    }
  };

  const handleCloseChat = async () => {
    if (!detail) return;
    try {
      await apiFetch(`/api/routing/conversations/${detail.id}/close`, { method: 'POST' });
      toast.success('Chat closed — capacity slot freed');
      await loadList();
      await loadDetail(detail.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to close chat');
    }
  };

  const confirmDeleteChat = async () => {
    if (!detail || user?.role !== 'ADMIN') return;
    setDeletingChat(true);
    try {
      await apiFetch(`/api/inbox/conversations/${detail.id}`, { method: 'DELETE' });
      toast.success('Conversation deleted');
      setConfirmDeleteChatOpen(false);
      setSelectedId(null);
      setDetail(null);
      await loadList();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingChat(false);
    }
  };

  const handleOpenTemplateModal = async () => {
    setShowTemplateModal(true);
    try {
      const rows = await apiFetch<TemplateOption[]>('/api/whatsapp/templates');
      const approved = rows.filter((t) => t.status.toUpperCase() === 'APPROVED');
      setApprovedTemplates(approved);
      if (approved.length > 0 && !approved.some((a) => a.id === selectedTplId)) {
        setSelectedTplId(approved[0].id);
        setTplParams([]);
      }
    } catch {
      setApprovedTemplates([]);
    }
  };

  const selectedModalTpl = approvedTemplates.find((t) => t.id === selectedTplId) || null;
  const tplVarIndices = (() => {
    const matches = Array.from((selectedModalTpl?.bodyText || '').matchAll(/\{\{(\d+)\}\}/g)).map(
      (m) => Number(m[1]),
    );
    const maxIdx = matches.length > 0 ? Math.max(...matches) : 0;
    return Array.from({ length: maxIdx }, (_, i) => i + 1);
  })();

  const handleSendTemplateReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !selectedModalTpl || !canWrite) return;
    setSendingTpl(true);
    try {
      const saved = await apiFetch<MessageItem>('/api/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: detail.id,
          contentType: 'template',
          templateName: selectedModalTpl.name,
          templateLanguage: selectedModalTpl.language,
          templateParams: tplVarIndices.map((_, idx) => tplParams[idx] || ''),
        }),
      });
      setShowTemplateModal(false);
      await loadDetail(detail.id);
      await loadList();
      if (saved.status === 'failed' && saved.errorTitle) {
        setMetaSyncWarning(saved.errorTitle);
        toast.error(saved.errorTitle);
      } else {
        setMetaSyncWarning(null);
        toast.success('Template sent! Chat will open for 24 hours once the customer replies.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send template');
    } finally {
      setSendingTpl(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !noteInput.trim()) return;
    try {
      await apiFetch(`/api/inbox/conversations/${detail.id}/notes`, {
        method: 'PATCH',
        body: JSON.stringify({ noteText: noteInput.trim() }),
      });
      setNoteInput('');
      await loadDetail(detail.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Note failed');
    }
  };

  if (user && !canReadCurrent) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-[var(--fg-muted)]">
        Admin permission is required to view {isClosed24hMode ? '24h Closed Messages' : 'Inbox'}.
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full overflow-hidden">
      {/* Left Pane: Conversations (full width on mobile list view, w-80 xl:w-96 on md+) */}
      <div
        className={`${
          mobileView === 'list' ? 'flex w-full' : 'hidden'
        } md:flex min-h-0 md:w-80 xl:w-96 shrink-0 select-none flex-col border-r border-slate-200 bg-white dark:border-[#222e35] dark:bg-[#111b21]`}
      >
        <div className="space-y-2.5 border-b border-slate-100 bg-white p-3.5 dark:border-[#222e35] dark:bg-[#111b21]">
          {isClosed24hMode ? (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
                  <Timer className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h1 className="truncate text-xs font-extrabold text-slate-900 dark:text-white">
                    24h Closed Messages
                  </h1>
                  <p className="truncate text-[10px] text-slate-500 dark:text-[#8696a0]">
                    {user?.role === 'ADMIN'
                      ? 'Unlimited history · Approved templates only'
                      : user?.role === 'TEAM_LEADER'
                        ? 'Up to last 60 days · Approved templates only'
                        : 'Up to last 30 days · Approved templates only'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400 dark:text-[#8696a0]" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name or mobile number..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-8.5 pr-3 text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#00a884] dark:border-[#2a3942] dark:bg-[#202c33] dark:text-white dark:placeholder-[#8696a0]"
                  />
                </div>
                {user?.role === 'ADMIN' && (
                  <div className="shrink-0">
                    <DateRangePicker value={dateRange} onChange={setDateRange} align="left" />
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-400 dark:text-[#8696a0]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search chats or phone number..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-10 pr-3.5 text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#00a884] dark:border-[#2a3942] dark:bg-[#202c33] dark:text-white dark:placeholder-[#8696a0]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 text-center dark:bg-[#182229]">
                {(['all', 'unread', 'open', 'needs_attention', 'closed'] as const).map((f) => {
                  const isSelected = statusFilter === f;
                  const isAttentionTab = f === 'needs_attention';
                  const isUnreadTab = f === 'unread';
                  const hasUrgent = isAttentionTab && needsAttentionCount > 0;

                  let btnClass =
                    'text-slate-600 hover:text-slate-900 dark:text-[#8696a0] dark:hover:text-white';
                  if (isAttentionTab && hasUrgent) {
                    btnClass = isSelected
                      ? 'bg-red-600 text-white shadow-sm shadow-red-600/30 ring-1 ring-red-400/60'
                      : 'border border-red-500/45 bg-red-500/15 text-red-600 hover:bg-red-500/25 dark:border-red-500/50 dark:bg-red-500/20 dark:text-red-400';
                  } else if (isSelected) {
                    btnClass = 'bg-[#00a884] text-white shadow-2xs';
                  }

                  return (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStatusFilter(f)}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-bold whitespace-nowrap transition-all ${
                        isAttentionTab ? 'shrink-0' : 'flex-1 min-w-0'
                      } ${btnClass}`}
                    >
                      {isAttentionTab ? (
                        <>
                          {hasUrgent ? (
                            <span className="relative flex h-2 w-2 shrink-0">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                              <span
                                className={`relative inline-flex h-2 w-2 rounded-full ${
                                  isSelected ? 'bg-white' : 'bg-red-500'
                                }`}
                              />
                            </span>
                          ) : (
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                          )}
                          <span>Urgent</span>
                          {hasUrgent && (
                            <span
                              className={`rounded-full px-1.5 py-0 text-[9.5px] font-black tabular-nums ${
                                isSelected ? 'bg-white/25 text-white' : 'bg-red-600 text-white'
                              }`}
                            >
                              {needsAttentionCount}
                            </span>
                          )}
                        </>
                      ) : isUnreadTab ? (
                        <>
                          <span>Unread</span>
                          {unreadTabCount > 0 && (
                            <span
                              className={`rounded-full px-1.5 py-0 text-[9.5px] font-black tabular-nums ${
                                isSelected
                                  ? 'bg-white/25 text-white'
                                  : 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                              }`}
                            >
                              {unreadTabCount}
                            </span>
                          )}
                        </>
                      ) : f === 'all' ? (
                        `All (${totalPrimaryCount})`
                      ) : f === 'open' ? (
                        `Open (${openTabCount})`
                      ) : (
                        `Closed (${closedTabCount})`
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="custom-scrollbar flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#222e35]">
          {conversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-[#8696a0]">
              {isPendingApproval ? (
                <div className="space-y-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-left text-amber-600 dark:text-amber-300">
                  <p className="font-extrabold">Waiting for Admin Approval (Read-Only)</p>
                  <p className="text-[11px] leading-relaxed opacity-90">
                    No messages will enter this Inbox until Admin approves your account.
                  </p>
                </div>
              ) : (
                'No conversations visible in your queue right now.'
              )}
            </div>
          ) : (
            conversations.map((c) => {
              const active = c.id === selectedId;
              const initials = getContactInitials(c.contact.name, c.contact.phone);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(c.id);
                    setMobileView('chat');
                    void loadDetail(c.id, false);
                  }}
                  className={`flex w-full items-start gap-3 p-3.5 text-left transition-colors ${
                    active
                      ? 'border-l-4 border-emerald-600 bg-emerald-50/80 shadow-sm dark:border-[#00a884] dark:bg-[#2a3942]'
                      : 'hover:bg-slate-50 dark:hover:bg-[#202c33]'
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-black ${
                      active
                        ? 'bg-[#00a884] text-white shadow-xs'
                        : 'bg-emerald-100 text-emerald-800 dark:border dark:border-[#2a3942] dark:bg-[#202c33] dark:text-emerald-400'
                    }`}
                  >
                    {initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p
                        className={`truncate text-sm ${
                          active
                            ? 'font-black text-slate-900 dark:text-white'
                            : 'font-bold text-slate-800 dark:text-white'
                        }`}
                      >
                        {c.contact.name || c.contact.phone}
                      </p>
                      {c.lastMessageAt && (
                        <span
                          className={`shrink-0 font-mono text-[11px] ${
                            active
                              ? 'font-bold text-emerald-700 dark:text-[#00a884]'
                              : 'text-slate-500 dark:text-[#8696a0]'
                          }`}
                        >
                          {formatWhatsAppListDate(c.lastMessageAt)}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      {typingByConv[c.id] ? (
                        <p className="truncate text-xs font-extrabold text-[#00a884] animate-pulse">
                          {typingByConv[c.id].actorName} typing...
                        </p>
                      ) : (
                        <p
                          className={`flex min-w-0 items-center gap-1 truncate text-xs ${
                            active
                              ? 'font-semibold text-slate-700 dark:text-[#e9edef]'
                              : 'text-slate-500 dark:text-[#cbd5e1]'
                          }`}
                        >
                          {c.lastMessageSenderType &&
                            c.lastMessageSenderType !== 'customer' &&
                            c.lastMessageStatus && (
                              <MessageStatusTicks compact status={c.lastMessageStatus} />
                            )}
                          <span className="truncate">{c.lastMessageText || 'No messages yet'}</span>
                        </p>
                      )}
                      {c.unreadCount > 0 && (
                        <span className="shrink-0 rounded-full bg-[#00a884] px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {c.unreadCount}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {c.needsAttention && (
                        <span className="inline-flex items-center gap-1 rounded border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-red-600 dark:bg-red-500/20 dark:text-red-400">
                          <AlertTriangle className="h-3 w-3 animate-pulse" /> Needs Attention
                        </span>
                      )}
                      {c.status !== 'closed' && c.assignedAgent && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-[#182229] dark:text-[#8696a0]">
                          {c.assignedAgent.fullName}
                        </span>
                      )}
                      {user?.role === 'ADMIN' &&
                        typeof c.roundRobinCycleCount === 'number' &&
                        c.roundRobinCycleCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-bold text-purple-600 dark:text-purple-400">
                            <RotateCw className="h-2.5 w-2.5" /> RR: {c.roundRobinCycleCount}
                          </span>
                        )}
                      {c.status === 'closed' && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-300/80 bg-slate-200/80 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:border-white/10 dark:bg-[#1b2730] dark:text-slate-300">
                          {c.closedByName ? `Closed by ${c.closedByName}` : 'Closed'}
                        </span>
                      )}
                      {!c.chatStartedAt && c.status !== 'closed' && !get24hWindowState(c, nowMs).isExpired && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                          Waiting to Start
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Center Pane: WhatsApp Canvas Thread + Header + Composer */}
      <div
        className={`wa-chat-canvas relative h-full min-w-0 flex-1 flex-col overflow-hidden ${
          mobileView === 'chat'
            ? 'flex'
            : mobileView === 'profile'
              ? 'hidden lg:flex'
              : 'hidden md:flex'
        }`}
      >
        {!detail ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <img
              src="/brand/meadow-logo.jpg"
              alt="MeadowKart"
              className="h-14 w-14 rounded-2xl object-cover opacity-90 shadow-md ring-2 ring-[#00a884]/40"
            />
            <p className="mt-3 text-sm font-extrabold text-slate-800 dark:text-white">
              {isPendingApproval
                ? 'Waiting for Admin Approval · Read-Only Inbox'
                : isClosed24hMode
                  ? '24h Closed Messages'
                  : 'Select a conversation'}
            </p>
            <p className="mt-1 max-w-sm text-xs font-medium text-slate-600 dark:text-[#8696a0]">
              {isPendingApproval
                ? 'This Inbox stays in Read-Only preview with no incoming messages until Admin approves your account. All features unlock automatically once approved.'
                : isClosed24hMode
                  ? 'Select a conversation whose 24-hour Meta window has ended to send an approved WhatsApp Template message.'
                  : 'Assigned chats appear here in real time. Unreplied chats rotate automatically via Round-Robin.'}
            </p>
          </div>
        ) : (
          <>
            {/* Chat Header (non-overlapping responsive layout with Live 24h Reverse Countdown Timer beside Name & Phone) */}
            <div className="z-10 flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4 shadow-xs dark:border-[#222e35] dark:bg-[#202c33]">
              <div className="flex min-w-0 flex-1 basis-[260px] items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => setMobileView('list')}
                  aria-label="Back to chat list"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-[#cbd5e1] dark:hover:bg-[#111b21] md:hidden"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-xs font-black text-white shadow-xs">
                  {getContactInitials(detail.contact.name, detail.contact.phone)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="max-w-[190px] sm:max-w-[230px] truncate text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                      {detail.contact.name || detail.contact.phone}
                    </h2>
                    {(() => {
                      const win = get24hWindowState(detail, nowMs);
                      const adWin = get72hAdWindowState(detail, nowMs);
                      const badgeCls =
                        win.tone === 'expired'
                          ? 'border-red-400 bg-red-600 text-white shadow-sm shadow-red-600/30'
                          : win.tone === 'urgent'
                            ? 'border-orange-300 bg-orange-600 text-white shadow-sm shadow-orange-600/35'
                            : win.tone === 'warning'
                              ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-sm shadow-amber-500/25'
                              : 'border-emerald-400/70 bg-emerald-600 text-white shadow-sm shadow-emerald-600/25';
                      return (
                        <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                          <span
                            title="24-hour WhatsApp reply window countdown"
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border-2 px-3 py-1 font-mono text-xs sm:text-[13.5px] font-black tracking-wide tabular-nums ${badgeCls}`}
                          >
                            <Timer
                              className={`h-4 w-4 shrink-0 ${win.tone === 'urgent' ? 'animate-pulse' : ''}`}
                            />
                            {win.isExpired ? '24h Closed' : `${win.hms} left`}
                          </span>
                          {detail.status === 'closed' ? (
                            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-300/80 bg-gradient-to-r from-slate-100 to-slate-200/80 px-3 py-1 text-[11px] font-extrabold tracking-wide text-slate-700 shadow-xs dark:border-white/15 dark:from-[#26353f] dark:to-[#1d2a32] dark:text-slate-200">
                              <span className="h-2 w-2 rounded-full bg-slate-400 dark:bg-slate-400" />
                              {detail.closedByName ? `Closed by ${detail.closedByName}` : 'Closed'}
                            </span>
                          ) : !win.isExpired ? (
                            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/60 bg-gradient-to-r from-emerald-500/15 via-teal-500/15 to-emerald-400/10 px-3 py-1 text-[11px] font-extrabold tracking-wide text-emerald-700 shadow-[0_0_14px_rgba(16,185,129,0.22)] ring-1 ring-emerald-400/25 backdrop-blur-xs dark:border-emerald-400/50 dark:text-emerald-300">
                              <span className="relative flex h-2 w-2 shrink-0">
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                              </span>
                              <span>24h Open</span>
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-red-400/50 bg-gradient-to-r from-red-500/15 to-rose-500/10 px-3 py-1 text-[11px] font-extrabold tracking-wide text-red-700 shadow-[0_0_12px_rgba(239,68,68,0.18)] ring-1 ring-red-400/20 dark:border-red-400/40 dark:text-red-300">
                              <span className="h-2 w-2 rounded-full bg-red-500" />
                              <span>Template Only</span>
                            </span>
                          )}
                          {adWin.status === 'active' && (
                            <span
                              title="Official Meta 72h Free-Entry Ad Window (zero Meta template & reply fees)"
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-violet-400/60 bg-gradient-to-r from-violet-500/15 via-indigo-500/15 to-violet-400/10 px-2.5 py-1 text-[11px] font-extrabold tracking-wide text-violet-700 shadow-[0_0_12px_rgba(139,92,246,0.2)] dark:border-violet-400/45 dark:text-violet-300"
                            >
                              <Sparkles className="h-3 w-3 shrink-0" />
                              <span className="font-mono tabular-nums">
                                72h Free Ad · {adWin.hms} left
                              </span>
                            </span>
                          )}
                          {adWin.status === 'pending' && !win.isExpired && (
                            <span
                              title="Customer came from Meta Ad — reply within 24h to activate 72h Free Window"
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/60 bg-amber-500/15 px-2.5 py-1 text-[10.5px] font-extrabold text-amber-700 dark:border-amber-400/40 dark:text-amber-300"
                            >
                              <Sparkles className="h-3 w-3 shrink-0" />
                              <span>Ad · 72h Pending</span>
                            </span>
                          )}
                        </span>
                      );
                    })()}
                    {detail.needsAttention && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[9.5px] font-extrabold text-red-600 dark:bg-red-500/20 dark:text-red-400">
                        <AlertTriangle className="h-3 w-3 animate-pulse" />
                        <span>Urgent</span>
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyPhone(detail.contact.phone)}
                      title="Click to copy phone number"
                      className="group inline-flex max-w-full items-center gap-1.5 rounded-md px-1 -ml-1 py-0.5 font-mono text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/15"
                    >
                      <span className="truncate">{detail.contact.phone}</span>
                      {copiedPhone ? (
                        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3 shrink-0 opacity-60 transition-opacity group-hover:opacity-100" />
                      )}
                    </button>
                    {typingByConv[detail.id] && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#00a884]/15 px-2 py-0.5 text-[10.5px] font-extrabold text-[#00a884] animate-pulse">
                        {typingByConv[detail.id].actorName} typing...
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {canWrite && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowTransferModal(true)}
                      title={user?.role === 'ADMIN' ? 'Assign Chat' : 'Transfer Chat'}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-bold text-slate-800 transition hover:bg-slate-100 dark:border-[#2a3942] dark:bg-[#182229] dark:text-white dark:hover:bg-[#111b21]"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      <span className="hidden xl:inline">
                        {user?.role === 'ADMIN' ? 'Assign' : 'Transfer'}
                      </span>
                    </button>

                    {(user?.role === 'TEAM_LEADER' || user?.role === 'ADMIN') &&
                      detail.assignedAgentId !== user.id && (
                        <button
                          type="button"
                          onClick={handleTakeover}
                          title="Takeover Chat"
                          className="inline-flex items-center gap-1 rounded-xl border border-amber-500/30 bg-amber-500/15 px-2 py-1.5 text-[11px] font-bold text-amber-600 hover:bg-amber-500/25 dark:text-amber-300"
                        >
                          <Crown className="h-3.5 w-3.5" />
                          <span className="hidden 2xl:inline">Takeover</span>
                        </button>
                      )}

                    {detail.status !== 'closed' && (
                      <button
                        type="button"
                        onClick={handleCloseChat}
                        title="Close Chat"
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 px-2 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-slate-200 dark:border-[#2a3942] dark:bg-[#182229] dark:text-slate-300 dark:hover:bg-[#111b21]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span className="hidden 2xl:inline">Close</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setMobileView('profile')}
                  title="Customer Profile & Notes"
                  className="inline-flex items-center gap-1 rounded-xl border border-[#00a884]/40 bg-[#00a884]/10 p-2 sm:px-2.5 sm:py-1.5 text-xs font-bold text-emerald-700 dark:text-[#00a884] lg:hidden"
                >
                  <User className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Profile</span>
                </button>

                {user?.role === 'ADMIN' && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteChatOpen(true)}
                    title="Delete Chat"
                    className="rounded-xl bg-red-500/15 p-1.5 text-red-500 hover:bg-red-500/25 dark:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Meta Permission Warning Banner if Meta API rejected Read/Send/Typing (e.g. Error #10) */}
            {metaSyncWarning && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/40 bg-red-500/10 px-4 py-2 text-[11px] font-semibold text-red-700 dark:text-red-300">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                  <span className="truncate">
                    WhatsApp Meta API blocked delivery/Blue Tick sync: {metaSyncWarning}
                  </span>
                </div>
                <a
                  href="/settings?tab=whatsapp"
                  className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1 text-[10.5px] font-extrabold text-white hover:bg-red-700"
                >
                  Check Meta Settings
                </a>
              </div>
            )}

            {/* In-Chat Assignment & Transfer History Banner / Timeline */}
            {detail.assignmentEvents.length > 0 && (
              <div className="border-b border-slate-200 bg-white/80 px-4 py-1.5 backdrop-blur-xs dark:border-[#222e35] dark:bg-[#111b21]/85">
                <div className="flex items-center gap-2 overflow-x-auto text-[11px]">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[#00a884]" />
                  <span className="shrink-0 font-bold text-slate-700 dark:text-[#e9edef]">
                    Assignment History:
                  </span>
                  {detail.assignmentEvents.map((ev, idx) => (
                    <span
                      key={ev.id}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-700 dark:border-[#2a3942] dark:bg-[#202c33] dark:text-[#e9edef]"
                    >
                      {idx > 0 && <span className="opacity-50">·</span>}
                      <strong>{ev.fromUserName || 'Queue'}</strong> →{' '}
                      <strong className="text-[#00a884]">{ev.toUserName || ev.eventType}</strong>
                      <span className="text-slate-500 dark:text-[#8696a0]">
                        ({ev.eventType.replace(/_/g, ' ')})
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Messages */}
            <div
              ref={messagesContainerRef}
              className="custom-scrollbar wa-chat-canvas min-h-0 flex-1 space-y-2.5 sm:space-y-3 overflow-x-hidden overflow-y-auto p-3 sm:p-5"
            >
              {detail.messages.map((m, idx) => {
                const isCustomer = m.senderType === 'customer';
                const isTL = m.senderType === 'team_leader';
                const prev = idx > 0 ? detail.messages[idx - 1] : null;
                const showDateDivider =
                  !prev || getLocalYmdKey(prev.createdAt) !== getLocalYmdKey(m.createdAt);
                const quotedMsg = m.replyToMessageId
                  ? detail.messages.find(
                      (x) => x.id === m.replyToMessageId || x.messageId === m.replyToMessageId,
                    )
                  : null;
                const groupedReactions = Array.from(
                  (m.reactions ?? []).reduce((acc, r) => {
                    acc.set(r.emoji, (acc.get(r.emoji) ?? 0) + 1);
                    return acc;
                  }, new Map<string, number>()),
                );
                const canInteractWithMessage =
                  canWrite &&
                  Boolean(detail.chatStartedAt) &&
                  detail.status !== 'closed' &&
                  !get24hWindowState(detail, nowMs).isExpired;

                return (
                  <React.Fragment key={m.id}>
                    {showDateDivider && (
                      <div className="my-2 flex justify-center">
                        <span className="rounded-full border border-slate-200 bg-white/95 px-3 py-0.5 text-[11px] font-bold text-slate-600 shadow-xs dark:border-[#2a3942] dark:bg-[#182229]/95 dark:text-[#8696a0]">
                          {formatWhatsAppDateDivider(m.createdAt)}
                        </span>
                      </div>
                    )}
                    <div
                      className={`group flex flex-col min-w-0 ${
                        isCustomer ? 'items-start' : 'items-end'
                      }`}
                    >
                      <div
                        className={`flex items-end gap-1.5 max-w-full ${
                          isCustomer ? 'flex-row' : 'flex-row-reverse'
                        }`}
                      >
                        <div
                          className={`relative min-w-0 max-w-[85%] sm:max-w-md md:max-w-lg overflow-hidden rounded-2xl px-3.5 py-2 sm:px-4 sm:py-2.5 text-sm shadow-xs ${
                            isCustomer
                              ? 'rounded-tl-xs border border-slate-200 bg-white text-[#1e293b] dark:border-[#2a3942] dark:bg-[#202c33] dark:text-white'
                              : isTL
                                ? 'rounded-tr-xs border border-amber-300 bg-amber-50 text-slate-900 dark:border-amber-500/40 dark:bg-amber-950/60 dark:text-white'
                                : 'rounded-tr-xs border border-[#bbf7d0] bg-[#d9fdd3] text-[#0f172a] dark:border-[#025144] dark:bg-[#005c4b] dark:text-white'
                          }`}
                        >
                          {quotedMsg && (
                            <div className="mb-1.5 rounded-lg border-l-4 border-[#00a884] bg-black/5 px-2.5 py-1.5 text-xs dark:bg-black/25">
                              <p className="text-[10px] font-extrabold text-[#00a884]">
                                {quotedMsg.senderType === 'customer'
                                  ? detail.contact.name || detail.contact.phone
                                  : quotedMsg.senderDisplayName || 'Team'}
                              </p>
                              <p className="line-clamp-2 text-[11px] opacity-80">
                                {quotedMsg.contentText || `[${quotedMsg.contentType}]`}
                              </p>
                            </div>
                          )}

                          {/* Show Team Leader name on TL replies in Agent chat */}
                          {(isTL || m.aiGenerated) && (
                            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                              {isTL && (
                                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-300">
                                  <UserCheck className="h-3 w-3" /> Team Leader: {m.senderDisplayName}
                                </span>
                              )}
                              {m.aiGenerated && (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                                  <Bot className="h-3 w-3" /> AI Reply
                                </span>
                              )}
                            </div>
                          )}

                          <MediaAttachmentBubble
                            message={m}
                            isCustomer={isCustomer}
                            onPreview={setPreviewMedia}
                          />
                          {m.contentText && !(m.mediaUrl && m.contentText === `[${m.contentType}]`) && (
                            <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                              {m.contentText}
                            </p>
                          )}
                          {m.interactivePayload && (
                            <div className="mt-2 space-y-1 border-t border-black/10 pt-2 dark:border-white/15">
                              {m.interactivePayload.type === 'cta_url' &&
                                Boolean((m.interactivePayload.action as { parameters?: { url?: string } })?.parameters?.url) && (
                                  <a
                                    href={String(
                                      (m.interactivePayload.action as { parameters?: { url?: string } })
                                        ?.parameters?.url,
                                    )}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center justify-center gap-1.5 rounded-xl bg-white/80 px-3 py-1.5 text-xs font-bold text-[#00a884] hover:bg-white dark:bg-black/25 dark:hover:bg-black/40"
                                  >
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                    <span>
                                      {String(
                                        (
                                          m.interactivePayload.action as {
                                            parameters?: { display_text?: string };
                                          }
                                        )?.parameters?.display_text || 'Open Link',
                                      )}
                                    </span>
                                  </a>
                                )}
                              {m.interactivePayload.type === 'button' &&
                                Array.isArray(
                                  (m.interactivePayload.action as { buttons?: unknown[] })?.buttons,
                                ) &&
                                (
                                  (
                                    m.interactivePayload.action as {
                                      buttons: Array<{ reply?: { id?: string; title?: string } }>;
                                    }
                                  ).buttons
                                ).map((btn, bIdx) => (
                                  <div
                                    key={btn.reply?.id || bIdx}
                                    className="flex items-center justify-center gap-1.5 rounded-xl bg-white/75 px-3 py-1.5 text-xs font-bold text-[#00a884] dark:bg-black/25"
                                  >
                                    <CornerUpLeft className="h-3 w-3 shrink-0" />
                                    <span>{btn.reply?.title || 'Option'}</span>
                                  </div>
                                ))}
                            </div>
                          )}
                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[10px] font-medium ${
                              isCustomer
                                ? 'text-slate-400 dark:text-[#8696a0]'
                                : isTL
                                  ? 'text-amber-700/80 dark:text-amber-200/80'
                                  : 'text-emerald-800/75 dark:text-[#a7f3d0]'
                            }`}
                          >
                            <span>{formatWhatsAppTime(m.createdAt)}</span>
                            {!isCustomer && (
                              <MessageStatusTicks status={m.status} errorTitle={m.errorTitle} />
                            )}
                          </div>
                          {!isCustomer && m.status === 'failed' && m.errorTitle && (
                            <p className="mt-1 break-words text-right text-[10px] text-red-600 dark:text-red-200/90 [overflow-wrap:anywhere]">
                              {m.errorTitle}
                            </p>
                          )}
                        </div>

                        {canInteractWithMessage && (
                          <div className="relative flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() =>
                                setReactionTargetId((prevId) => (prevId === m.id ? null : m.id))
                              }
                              title="React with emoji"
                              aria-label="React with emoji"
                              className="rounded-lg bg-white/90 p-1.5 text-slate-500 shadow-xs transition hover:bg-white hover:text-[#00a884] dark:bg-[#202c33]/90 dark:text-[#8696a0] dark:hover:bg-[#2a3942] dark:hover:text-[#00a884]"
                            >
                              <SmilePlus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReplyingTo(m);
                                setReactionTargetId(null);
                                composerInputRef.current?.focus();
                              }}
                              title="Reply to message"
                              aria-label="Reply to message"
                              className="rounded-lg bg-white/90 p-1.5 text-slate-500 shadow-xs transition hover:bg-white hover:text-[#00a884] dark:bg-[#202c33]/90 dark:text-[#8696a0] dark:hover:bg-[#2a3942] dark:hover:text-[#00a884]"
                            >
                              <Reply className="h-3.5 w-3.5" />
                            </button>

                            {reactionTargetId === m.id && (
                              <div
                                className={`absolute bottom-8 z-20 flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 shadow-lg dark:border-[#2a3942] dark:bg-[#202c33] ${
                                  isCustomer ? 'left-0' : 'right-0'
                                }`}
                              >
                                {WA_REACTION_EMOJIS.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => void handleReact(m.id, em)}
                                    className="rounded-full p-1 text-base leading-none transition-transform hover:scale-125 hover:bg-slate-100 dark:hover:bg-[#2a3942]"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {groupedReactions.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1 px-1">
                          {groupedReactions.map(([em, count]) => (
                            <button
                              key={em}
                              type="button"
                              disabled={!canInteractWithMessage}
                              onClick={() => canInteractWithMessage && void handleReact(m.id, em)}
                              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white/95 px-2 py-0.5 text-xs shadow-2xs transition hover:border-[#00a884] dark:border-[#2a3942] dark:bg-[#202c33]"
                            >
                              <span>{em}</span>
                              {count > 1 && (
                                <span className="text-[10px] font-bold text-slate-500 dark:text-[#8696a0]">
                                  {count}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </React.Fragment>
                );
              })}
              {typingByConv[detail.id] && (
                <div className="flex items-end justify-start">
                  <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-sm border border-[#00a884]/30 bg-white/95 px-3.5 py-2 text-xs font-bold text-[#00a884] shadow-xs dark:bg-[#202c33]">
                    <span>{typingByConv[detail.id].actorName} is typing</span>
                    <span className="inline-flex items-center gap-0.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#00a884] animate-bounce [animation-delay:0ms]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#00a884] animate-bounce [animation-delay:150ms]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#00a884] animate-bounce [animation-delay:300ms]" />
                    </span>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer (locked into Send Template when 24 hours are over!) */}
            {get24hWindowState(detail, nowMs).isExpired ? (
              <div className="flex flex-wrap items-center justify-between gap-3 shrink-0 border-t border-red-500/30 bg-red-50/90 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] dark:border-red-500/30 dark:bg-[#202c33]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-600 dark:text-red-400">
                    <Lock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    {(() => {
                      const adWin = get72hAdWindowState(detail, nowMs);
                      return adWin.status === 'active' ? (
                        <>
                          <p className="text-xs font-extrabold text-violet-700 dark:text-violet-300">
                            24 Hours Over · 72h Free Template Active ({adWin.hms} left)
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-[#8696a0]">
                            Normal messages need a new customer reply after 24h, but approved templates are free from Meta charges during your 72h Ad window.
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-xs font-extrabold text-red-700 dark:text-red-400">
                            24 Hours Over · Normal Reply Locked
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-[#8696a0]">
                            Send an approved template to start chatting again. When the customer replies, the 24-hour timer starts again.
                          </p>
                        </>
                      );
                    })()}
                  </div>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => void handleOpenTemplateModal()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#00a884] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f]"
                  >
                    <FileCheck2 className="h-4 w-4" />
                    Send Template
                  </button>
                )}
              </div>
            ) : (!detail.chatStartedAt || detail.status === 'closed') && canWrite ? (
              <div className="flex flex-wrap items-center justify-between gap-3 shrink-0 border-t border-slate-200 bg-white px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] dark:border-[#222e35] dark:bg-[#202c33]">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                    {detail.status === 'closed' ? 'This chat is closed' : 'Ready to start this chat?'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#8696a0]">
                    {detail.status === 'closed'
                      ? 'Within 24h · Click Start Chat to reopen and reply to this customer.'
                      : 'Click Start Chat to enter and reply to this customer.'}
                  </p>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    disabled={startingChat}
                    onClick={() => void handleStartChat()}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#00a884] px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {startingChat ? 'Starting...' : 'Start Chat'}
                  </button>
                )}
              </div>
            ) : canWrite ? (
              recording ? (
                <div className="flex flex-wrap shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-rose-50 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] dark:border-[#222e35] dark:bg-rose-950/30">
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-rose-600 dark:text-rose-400">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        recordingPaused ? 'bg-amber-500' : 'animate-pulse bg-rose-500'
                      }`}
                    />
                    <span>{recordingPaused ? 'Recording Paused' : 'Recording Voice...'}</span>
                    <span className="font-mono text-xs">{formatDuration(recordingSeconds)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleFinishVoiceRecord(true)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:text-red-500 dark:border-[#2a3942] dark:bg-[#111b21] dark:text-[#8696a0]"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleTogglePauseVoiceRecord}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3.5 py-2 text-xs font-bold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                    >
                      {recordingPaused ? (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" /> Resume
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 fill-current" /> Pause
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleFinishVoiceRecord(false)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a884] px-4 py-2 text-xs font-bold text-white hover:bg-[#008f6f]"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" /> Stop &amp; Listen
                    </button>
                  </div>
                </div>
              ) : recordedVoice ? (
                <div className="flex flex-wrap shrink-0 items-center justify-between gap-2.5 border-t border-slate-200 bg-slate-50 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] dark:border-[#222e35] dark:bg-[#202c33]">
                  <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
                    <button
                      type="button"
                      onClick={clearRecordedVoice}
                      title="Delete recording"
                      aria-label="Delete recording"
                      className="shrink-0 rounded-xl border border-slate-200 bg-white p-2.5 text-slate-500 transition hover:text-red-500 dark:border-[#2a3942] dark:bg-[#111b21] dark:text-[#8696a0]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                    <audio
                      controls
                      src={recordedVoice.url}
                      className="h-9 min-w-0 flex-1"
                    />
                    <span className="shrink-0 font-mono text-xs font-bold text-slate-600 dark:text-[#8696a0]">
                      {formatDuration(recordedVoice.duration)}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendRecordedVoice()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#00a884] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sending ? 'Sending...' : 'Send Voice'}
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleSend}
                  className="relative shrink-0 border-t border-slate-200 bg-white p-2 sm:p-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] dark:border-[#222e35] dark:bg-[#202c33]"
                >
                  {(showQuickMenu || composer.startsWith('/')) && quickReplies.length > 0 && (
                    <div className="mb-2 max-h-56 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-xl dark:border-[#2a3942] dark:bg-[#111b21]">
                      <div className="mb-1.5 flex items-center justify-between px-2 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                        <span className="flex items-center gap-1 text-[#00a884]">
                          <BookmarkCheck className="h-3 w-3" /> Saved Quick Replies
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowQuickMenu(false)}
                          className="text-slate-400 hover:text-slate-600 dark:hover:text-white"
                        >
                          Close
                        </button>
                      </div>
                      <div className="space-y-1">
                        {quickReplies
                          .filter((qr) => {
                            if (!composer.startsWith('/')) return true;
                            const q = composer.slice(1).trim().toLowerCase();
                            if (!q) return true;
                            return (
                              qr.title.toLowerCase().includes(q) ||
                              (qr.shortcut || '').toLowerCase().includes(q) ||
                              (qr.contentText || '').toLowerCase().includes(q)
                            );
                          })
                          .map((qr) => (
                            <button
                              key={qr.id}
                              type="button"
                              onClick={async () => {
                                const contactName = detail?.contact?.name || 'Customer';
                                const filled = (qr.contentText || '').replace(
                                  /\{\{\s*contact\.name\s*\}\}/gi,
                                  contactName,
                                );
                                if (qr.mediaUrl) {
                                  const lower = (qr.filename || qr.mediaUrl).toLowerCase();
                                  const mType = (qr.mediaType || '').toLowerCase();
                                  const kind =
                                    mType.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)$/.test(lower)
                                      ? 'image'
                                      : mType.startsWith('video/') || /\.(mp4|3gp|mov)$/.test(lower)
                                        ? 'video'
                                        : mType.startsWith('audio/') || /\.(mp3|ogg|opus|m4a|wav)$/.test(lower)
                                          ? 'audio'
                                          : 'document';
                                  if (detail) {
                                    setSending(true);
                                    try {
                                      await apiFetch('/api/whatsapp/send', {
                                        method: 'POST',
                                        body: JSON.stringify({
                                          conversationId: detail.id,
                                          contentType: kind,
                                          mediaUrl: qr.mediaUrl,
                                          filename: qr.filename || undefined,
                                          mimeType: qr.mediaType || undefined,
                                          contentText: filled || qr.filename || qr.title,
                                        }),
                                      });
                                      setComposer('');
                                      setShowQuickMenu(false);
                                      await loadDetail(detail.id);
                                      await loadList();
                                    } catch (err) {
                                      toast.error(err instanceof Error ? err.message : 'Quick reply send failed');
                                    } finally {
                                      setSending(false);
                                    }
                                    return;
                                  }
                                }
                                setComposer(filled);
                                setShowQuickMenu(false);
                              }}
                              className="flex w-full flex-col gap-0.5 rounded-xl px-2.5 py-2 text-left hover:bg-[#00a884]/10"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-slate-800 dark:text-white">
                                  {qr.title}
                                </span>
                                {qr.shortcut && (
                                  <span className="rounded bg-[#00a884]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00a884]">
                                    /{qr.shortcut}
                                  </span>
                                )}
                              </div>
                              {qr.contentText && (
                                <p className="line-clamp-2 text-[11px] text-slate-500 dark:text-[#8696a0]">
                                  {qr.contentText}
                                </p>
                              )}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  {replyingTo && (
                    <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border-l-4 border-[#00a884] bg-slate-50 px-3 py-2 dark:bg-[#111b21]">
                      <div className="min-w-0">
                        <p className="text-[10px] font-extrabold text-[#00a884]">
                          Replying to{' '}
                          {replyingTo.senderType === 'customer'
                            ? detail.contact.name || detail.contact.phone
                            : replyingTo.senderDisplayName || 'Team'}
                        </p>
                        <p className="truncate text-xs text-slate-600 dark:text-[#cbd5e1]">
                          {replyingTo.contentText || `[${replyingTo.contentType}]`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyingTo(null)}
                        aria-label="Cancel reply"
                        className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-[#202c33] dark:hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {showEmojiPicker && (
                    <div className="mb-2 max-h-60 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-xl dark:border-[#2a3942] dark:bg-[#111b21]">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#00a884]">
                          <Smile className="h-3.5 w-3.5" /> WhatsApp Emojis
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowEmojiPicker(false)}
                          className="text-xs font-bold text-slate-400 hover:text-slate-600 dark:hover:text-white"
                        >
                          Close
                        </button>
                      </div>
                      <div className="space-y-2.5">
                        {WA_EMOJI_GROUPS.map((grp) => (
                          <div key={grp.label}>
                            <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-[#8696a0]">
                              {grp.label}
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {grp.emojis.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  onClick={() => insertComposerEmoji(em)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-lg transition-transform hover:scale-110 hover:bg-slate-100 dark:hover:bg-[#202c33]"
                                >
                                  {em}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-1 sm:gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowEmojiPicker((v) => !v);
                        setShowQuickMenu(false);
                      }}
                      title="WhatsApp Emojis"
                      aria-label="WhatsApp Emojis"
                      className={`rounded-xl p-2 sm:p-2.5 transition-colors ${
                        showEmojiPicker
                          ? 'bg-[#00a884]/15 text-[#00a884]'
                          : 'text-slate-500 hover:bg-slate-100 hover:text-emerald-600 dark:text-[#8696a0] dark:hover:bg-[#111b21] dark:hover:text-[#00a884]'
                      }`}
                    >
                      <Smile className="h-4 w-4" />
                    </button>
                    <label
                      title="Attach image, video, audio, PDF or document"
                      className="cursor-pointer rounded-xl p-2 sm:p-2.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-emerald-600 dark:text-[#8696a0] dark:hover:bg-[#111b21] dark:hover:text-[#00a884]"
                    >
                      <Paperclip className="h-4 w-4" />
                      <input
                        type="file"
                        accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.json,.zip,.ogg,.opus,.amr,.3gp"
                        className="hidden"
                        onChange={handleUploadFile}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowQuickMenu((v) => !v)}
                      title="Saved Quick Replies (or type /)"
                      className={`rounded-xl p-2 sm:p-2.5 transition-colors ${
                        showQuickMenu
                          ? 'bg-[#00a884]/15 text-[#00a884]'
                          : 'text-slate-500 hover:bg-slate-100 hover:text-emerald-600 dark:text-[#8696a0] dark:hover:bg-[#111b21] dark:hover:text-[#00a884]'
                      }`}
                    >
                      <BookmarkCheck className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStartVoiceRecord()}
                      disabled={sending}
                      title="Record Voice Message"
                      className="rounded-xl p-2 sm:p-2.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-emerald-600 dark:text-[#8696a0] dark:hover:bg-[#111b21] dark:hover:text-[#00a884]"
                    >
                      <Mic className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleAiDraft}
                      disabled={aiDrafting}
                      title="Generate AI Draft"
                      className="rounded-xl p-2 sm:p-2.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-amber-600 dark:text-[#8696a0] dark:hover:bg-[#111b21] dark:hover:text-amber-400"
                    >
                      <Sparkles className="h-4 w-4" />
                    </button>
                    <input
                      ref={composerInputRef}
                      value={composer}
                      onChange={(e) => {
                        const val = e.target.value;
                        setComposer(val);
                        if (detail) notifyTyping(detail.id, val.trim().length > 0);
                      }}
                      placeholder="Type a message or / for quick replies..."
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 sm:px-4 py-2.5 sm:py-3 text-sm font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#00a884] dark:border-[#2a3942] dark:bg-[#111b21] dark:text-white dark:placeholder-[#8696a0]"
                    />
                    <button
                      type="submit"
                      disabled={sending || !composer.trim()}
                      className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#00a884] p-2.5 sm:p-3 text-sm font-bold text-white shadow-md transition-all hover:bg-[#008f6f] active:scale-95 disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>
                </form>
              )
            ) : (
              <div className="shrink-0 border-t border-slate-200 bg-slate-50 p-3 text-center text-xs text-slate-500 dark:border-[#222e35] dark:bg-[#202c33] dark:text-[#8696a0]">
                Read-only access enabled for Inbox.
              </div>
            )}
          </>
        )}
      </div>

      {/* Right Pane: Fixed Customer Profile & Notes on lg+, switchable full screen on mobile/tablet */}
      {detail && (
        <div
          className={`custom-scrollbar w-full lg:w-72 xl:w-80 shrink-0 flex-col space-y-4 overflow-y-auto border-l border-slate-200 bg-white p-4 sm:p-5 dark:border-[#222e35] dark:bg-[#111b21] ${
            mobileView === 'profile' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-[#222e35]">
            <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-[#00a884]">
              <User className="h-3.5 w-3.5" />
              Customer Profile
            </h3>
            <button
              type="button"
              onClick={() => setMobileView('chat')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-[#2a3942] dark:bg-[#202c33] dark:text-slate-200 lg:hidden"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Chat
            </button>
          </div>

          <div className="flex flex-col items-center space-y-1.5 py-2 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#00a884] text-xl font-black text-white shadow-sm">
              {getContactInitials(detail.contact.name, detail.contact.phone)}
            </div>
            <p className="pt-1 text-base font-extrabold text-slate-900 dark:text-white">
              {detail.contact.name || 'Unnamed Customer'}
            </p>
            <button
              type="button"
              onClick={() => void handleCopyPhone(detail.contact.phone)}
              title="Click to copy phone number"
              className="group inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 font-mono text-xs font-semibold text-slate-500 transition hover:bg-emerald-500/10 hover:text-emerald-700 dark:text-[#8696a0] dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
            >
              <span>{detail.contact.phone}</span>
              {copiedPhone ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0 opacity-65 transition-opacity group-hover:opacity-100" />
              )}
            </button>
            {detail.contact.email && (
              <p className="text-xs text-slate-600 dark:text-[#cbd5e1]">{detail.contact.email}</p>
            )}
            {detail.contact.company && (
              <p className="text-xs font-medium text-slate-500 dark:text-[#8696a0]">
                {detail.contact.company}
              </p>
            )}
          </div>

          {/* Pipeline & Deal Card */}
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-[#2a3942] dark:bg-[#202c33]">
            <p className="text-xs font-bold text-slate-600 dark:text-[#8696a0]">
              Ticket & Pipeline Status
            </p>
            <div className="rounded-xl border border-slate-300 bg-white p-2.5 text-xs font-bold text-slate-800 dark:border-[#2a3942] dark:bg-[#111b21] dark:text-white">
              {detail.contact.deals?.[0]?.stage?.name ||
                (detail.status === 'closed' ? 'Resolved / Closed' : 'Active Conversation')}
            </div>
            {detail.contact.deals && detail.contact.deals.length > 0 && (
              <div className="flex items-center justify-between pt-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-[#8696a0]">Deal Value</span>
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  {detail.contact.deals[0].currency} {detail.contact.deals[0].value.toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {/* Meta Ad Campaign & 72h Free-Entry Status */}
          {(detail.referralHeadline ||
            detail.referralSourceId ||
            detail.freeEntryPendingReferralAt ||
            detail.freeEntryExpiresAt) && (
            <div className="space-y-1.5 rounded-2xl border border-violet-500/30 bg-violet-500/10 p-3.5 dark:border-violet-400/25 dark:bg-violet-950/25">
              <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-violet-700 dark:text-violet-300">
                <Sparkles className="h-3.5 w-3.5" /> Meta Ad (72h Window)
              </p>
              {detail.referralHeadline && (
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  {detail.referralHeadline}
                </p>
              )}
              {detail.referralSourceId && (
                <p className="font-mono text-[11px] text-slate-600 dark:text-[#8696a0]">
                  Ad ID: {detail.referralSourceId}
                </p>
              )}
              {(() => {
                const adWin = get72hAdWindowState(detail, nowMs);
                return (
                  <p className="text-[11px] font-semibold text-violet-700 dark:text-violet-200">
                    {adWin.status === 'active'
                      ? `72h Free Window Active · ${adWin.hms} left (Zero Meta fees)`
                      : adWin.status === 'pending'
                        ? 'Reply within 24h to unlock the 72h free Ad window'
                        : '72h Ad window ended'}
                  </p>
                );
              })()}
            </div>
          )}

          {/* Tags & Segments */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-600 dark:text-[#8696a0]">Tags & Segments</p>
            {detail.contact.tags && detail.contact.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {detail.contact.tags.map((t) => (
                  <span
                    key={t.id}
                    className="rounded-full border border-emerald-600/40 bg-[#005c4b] px-2.5 py-1 text-[11px] font-bold text-emerald-100"
                  >
                    {t.name}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400 dark:text-[#8696a0]">No tags assigned</p>
            )}
          </div>

          {/* Internal Team Notes */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold text-slate-600 dark:text-[#8696a0]">
              Internal Team Notes
            </h4>
            {canWrite && (
              <form onSubmit={handleAddNote} className="space-y-2">
                <textarea
                  rows={5}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Write internal team note..."
                  className="min-h-[120px] w-full resize-y rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#00a884] dark:border-[#222e35] dark:bg-[#182229] dark:text-[#e9edef] dark:placeholder-[#8696a0]"
                />
                <button
                  type="submit"
                  disabled={!noteInput.trim()}
                  className="w-full rounded-xl bg-[#00a884] py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#008f6f] disabled:opacity-50"
                >
                  Save Note
                </button>
              </form>
            )}
            <div className="space-y-2">
              {detail.contact.notes.map((n) => (
                <div
                  key={n.id}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-[#2a3942] dark:bg-[#202c33] dark:text-[#e9edef]"
                >
                  <p className="whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere]">
                    {n.noteText}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-200/70 pt-1.5 text-[10px] dark:border-[#2a3942]">
                    <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-emerald-400">
                      <User className="h-3 w-3 shrink-0" />
                      {n.user?.fullName || 'Team Member'}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono font-medium text-slate-500 dark:text-[#8696a0]">
                      <Clock className="h-3 w-3 shrink-0" />
                      {formatNoteDate(n.createdAt)} · {formatWhatsAppTime(n.createdAt)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Transfer / Override Modal */}
      {showTransferModal && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="mk-card w-full max-w-md rounded-2xl p-6">
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-[var(--primary)]" />
              <h3 className="text-base font-bold">
                {user?.role === 'ADMIN' ? 'Assign / Override Chat' : 'Transfer Chat to Agent'}
              </h3>
            </div>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              {user?.role === 'ADMIN'
                ? 'Admin override bypasses the active chat limit if needed.'
                : 'Target agent must have an open slot in their active chat limit.'}
            </p>
            <select
              value={transferTarget}
              onChange={(e) => setTransferTarget(e.target.value)}
              className="mk-input mt-4 w-full rounded-xl px-3 py-2.5 text-sm"
            >
              <option value="">Select agent / team leader...</option>
              {candidates
                .filter(
                  (c) =>
                    c.id !== detail.assignedAgentId &&
                    !c.pendingAdminApproval &&
                    c.isActive !== false,
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.role.replace('_', ' ')}) {c.isOnline ? '· Online' : '· Offline'}
                  </option>
                ))}
            </select>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleTransfer}
                disabled={!transferTarget}
                className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                Confirm Assign
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Send Approved Template Modal (when 24 Hours Over) */}
      {showTemplateModal && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <div className="mk-card max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2">
                <FileCheck2 className="h-5 w-5 text-[#00a884]" />
                <div>
                  <h3 className="text-base font-extrabold">Send Approved Template</h3>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    To: {detail.contact.name || detail.contact.phone} ({detail.contact.phone})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--card-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {approvedTemplates.length === 0 ? (
              <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-500">
                <p className="font-bold">No approved templates found yet.</p>
                <p className="mt-1 opacity-90">
                  Go to Message Templates and submit or sync an approved template first.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSendTemplateReply} className="mt-4 space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                    Pick Template
                  </label>
                  <select
                    value={selectedTplId}
                    onChange={(e) => {
                      setSelectedTplId(e.target.value);
                      setTplParams([]);
                    }}
                    className="mk-input w-full rounded-xl px-3 py-2.5 text-xs font-semibold"
                  >
                    {approvedTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.language})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedModalTpl && (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--card-2)]/60 p-3 text-xs">
                    <p className="text-[10px] font-bold uppercase text-[var(--fg-muted)]">
                      Message Preview
                    </p>
                    <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                      {tplVarIndices.reduce(
                        (txt, num, idx) =>
                          txt.replaceAll(`{{${num}}}`, tplParams[idx]?.trim() || `{{${num}}}`),
                        selectedModalTpl.bodyText || '',
                      )}
                    </p>
                  </div>
                )}

                {tplVarIndices.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[var(--fg-muted)]">Fill Blank Words</p>
                    {tplVarIndices.map((num, idx) => (
                      <div key={num} className="flex items-center gap-1.5">
                        <input
                          value={tplParams[idx] || ''}
                          onChange={(e) => {
                            const next = [...tplParams];
                            next[idx] = e.target.value;
                            setTplParams(next);
                          }}
                          required
                          placeholder={`Word for {{${num}}}`}
                          className="mk-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...tplParams];
                            next[idx] = detail.contact.name || 'Customer';
                            setTplParams(next);
                          }}
                          className="mk-card-2 shrink-0 rounded-lg px-2.5 py-2 text-[10px] font-bold text-[#00a884]"
                        >
                          + Name
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowTemplateModal(false)}
                    className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={sendingTpl}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a884] px-4 py-2 text-xs font-extrabold text-white hover:bg-[#008f6f] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sendingTpl ? 'Sending...' : 'Send Template Now'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <MediaPreviewModal target={previewMedia} onClose={() => setPreviewMedia(null)} />

      <ConfirmDeleteModal
        open={confirmDeleteChatOpen && Boolean(detail)}
        title="Are you sure?"
        subtitle="Do you want to delete this chat conversation?"
        itemLabel={detail?.contact?.name || detail?.contact?.phone || 'Unnamed Customer'}
        itemSubLabel={detail?.contact?.phone || undefined}
        deletedSummary={[
          'This chat conversation and all messages inside it will be permanently deleted from Inbox.',
        ]}
        preservedSummary={[
          'Saved Contact details and phone number in Contacts will NOT be deleted.',
        ]}
        confirmLabel={deletingChat ? 'Deleting...' : 'Delete Chat'}
        cancelLabel="No, Cancel"
        loading={deletingChat}
        onCancel={() => !deletingChat && setConfirmDeleteChatOpen(false)}
        onConfirm={confirmDeleteChat}
      />
    </div>
  );
}

export function InboxWorkspace({ mode = 'primary' }: { mode?: InboxWorkspaceMode }) {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-slate-500">Loading inbox...</div>}>
      <InboxWorkspaceContent mode={mode} />
    </Suspense>
  );
}
