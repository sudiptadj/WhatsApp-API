'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookmarkCheck,
  Clock,
  FileCheck2,
  FolderOpen,
  GitBranch,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  MonitorCheck,
  Moon,
  MoreVertical,
  Palette,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Timer,
  User,
  UserPlus,
  Users,
  UsersRound,
  Volume2,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { useAuthSession } from '@/providers/auth-session-provider';
import { useTheme } from '@/lib/theme';
import { apiFetch, formatDuration } from '@/lib/api';
import type { PermissionModule } from '@meadowkart/shared';

interface NavEntry {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  module?: PermissionModule;
  adminOrMonitor?: boolean;
  nonAdminOnly?: boolean;
  tlOnly?: boolean;
  accent?: 'amber-pulse' | 'purple';
}

interface NavSection {
  title?: string;
  isAdminControl?: boolean;
  items: NavEntry[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, module: 'dashboard' },
    ],
  },
  {
    title: 'MESSAGING',
    items: [
      { href: '/inbox', label: 'Inbox', icon: MessageCircle, module: 'inbox' },
      { href: '/closed-24h', label: '24h Closed Messages', icon: Timer, module: 'closed_24h' },
      { href: '/broadcast-inbox', label: 'Broadcast Inbox', icon: Radio, module: 'broadcast_inbox' },
      { href: '/quick-send', label: 'Quick Single Send', icon: Zap, module: 'quick_send' },
      { href: '/templates', label: 'Message Templates', icon: FileCheck2, module: 'message_templates' },
      { href: '/quick-replies', label: 'Saved Quick Replies', icon: BookmarkCheck, module: 'quick_replies' },
      { href: '/file-manager', label: 'Media Library', icon: FolderOpen, module: 'media_library' },
      { href: '/notifications', label: 'Notifications', icon: Bell, module: 'notifications' },
      { href: '/notification-tones', label: 'Notification Tone', icon: Volume2 },
    ],
  },
  {
    title: 'AUDIENCE & CRM',
    items: [
      { href: '/contacts', label: 'Contacts', icon: Users, module: 'contacts' },
      { href: '/pipelines', label: 'Pipelines', icon: GitBranch, module: 'pipelines' },
    ],
  },
  {
    title: 'CAMPAIGNS & AUTOMATION',
    items: [
      { href: '/broadcasts', label: 'Broadcasts', icon: Radio, module: 'broadcasts' },
      { href: '/automations', label: 'Automations', icon: Zap, module: 'automations' },
      { href: '/flows', label: 'Visual Flows', icon: Workflow, module: 'flows' },
    ],
  },
  {
    title: 'ACCOUNT',
    items: [
      { href: '/profile', label: 'Profile & Activities', icon: Activity },
      { href: '/appearance', label: 'Appearance', icon: Palette },
    ],
  },
  {
    title: 'ADMIN CONTROL',
    isAdminControl: true,
    items: [
      {
        href: '/sessions',
        label: 'Agent Live Monitor',
        icon: MonitorCheck,
        module: 'session_monitor',
        accent: 'amber-pulse',
      },
      { href: '/team', label: 'Team & Groups', icon: UsersRound, adminOrMonitor: true },
      { href: '/my-team', label: 'Team Agents & Security', icon: UsersRound, tlOnly: true },
      { href: '/create-agent', label: 'Create Agent', icon: UserPlus, module: 'create_agent', nonAdminOnly: true },
      {
        href: '/agents',
        label: 'AI Agents',
        icon: Sparkles,
        module: 'ai_agents',
        accent: 'purple',
      },
      { href: '/audit-logs', label: 'Audit Logs', icon: History, module: 'audit_logs' },
      { href: '/settings', label: 'Meta API & Settings', icon: Settings, module: 'settings' },
    ],
  },
];

const ROUTE_MODULE_MAP: Array<{ prefix: string; module: PermissionModule }> = [
  { prefix: '/dashboard', module: 'dashboard' },
  { prefix: '/inbox', module: 'inbox' },
  { prefix: '/closed-24h', module: 'closed_24h' },
  { prefix: '/broadcast-inbox', module: 'broadcast_inbox' },
  { prefix: '/quick-send', module: 'quick_send' },
  { prefix: '/templates', module: 'message_templates' },
  { prefix: '/quick-replies', module: 'quick_replies' },
  { prefix: '/file-manager', module: 'media_library' },
  { prefix: '/notifications', module: 'notifications' },
  { prefix: '/contacts', module: 'contacts' },
  { prefix: '/pipelines', module: 'pipelines' },
  { prefix: '/broadcasts', module: 'broadcasts' },
  { prefix: '/automations', module: 'automations' },
  { prefix: '/flows', module: 'flows' },
  { prefix: '/sessions', module: 'session_monitor' },
  { prefix: '/create-agent', module: 'create_agent' },
  { prefix: '/agents', module: 'ai_agents' },
  { prefix: '/audit-logs', module: 'audit_logs' },
  { prefix: '/settings', module: 'settings' },
];

interface SidebarContentProps {
  pathname: string;
  homeHref: string;
  user: {
    fullName: string;
    role: string;
    impersonatedByAdmin?: { id: string; fullName: string } | null;
  };
  roleBadgeColor: string;
  isPendingInboxOnly: boolean;
  isItemVisible: (item: NavEntry) => boolean;
  pendingCount: number;
  needsAttentionCount: number;
  broadcastInboxCount: number;
  onToggleDesktopSidebar?: () => void;
  onCloseMobile: () => void;
  onLogout: () => void;
}

function SidebarContent({
  pathname,
  homeHref,
  user,
  roleBadgeColor,
  isPendingInboxOnly,
  isItemVisible,
  pendingCount,
  needsAttentionCount,
  broadcastInboxCount,
  onToggleDesktopSidebar,
  onCloseMobile,
  onLogout,
}: SidebarContentProps) {
  return (
    <div className="flex h-full select-none flex-col justify-between border-r border-[var(--border)] bg-[var(--sidebar)]">
      {/* Brand Header */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
        <Link href={homeHref} className="flex items-center gap-3">
          <img
            src="/brand/meadow-logo.jpg"
            alt="MeadowKart"
            className="h-9 w-9 rounded-xl object-cover shadow-sm ring-1 ring-[var(--accent-gold)]/70"
          />
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-black tracking-tight text-[var(--fg)]">MeadowKart</span>
              <span className="rounded bg-[#00a884] px-1.5 py-0.5 text-[9px] font-black uppercase text-white">
                CRM
              </span>
            </div>
            <p className="text-[10px] font-bold tracking-wide text-[var(--fg-muted)]">
              CLOUD API · APP.MEADOWKART.COM
            </p>
          </div>
        </Link>
        {onToggleDesktopSidebar && (
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            title="Collapse sidebar menu"
            aria-label="Collapse sidebar menu"
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-[var(--fg-muted)] transition hover:bg-[var(--card-2)] hover:text-[var(--fg)] lg:flex"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--card-2)] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Grouped Bold Navigation */}
      <nav className="custom-scrollbar flex-1 space-y-4 overflow-y-auto p-3.5">
        {NAV_SECTIONS.map((section, idx) => {
          const visibleItems = section.items.filter(isItemVisible);
          if (visibleItems.length === 0) return null;

          return (
            <div
              key={section.title || `section-${idx}`}
              className={
                section.isAdminControl ? 'border-t border-[var(--border)] pt-3 space-y-1' : 'space-y-1'
              }
            >
              {section.title && (
                <p
                  className={`mb-1.5 mt-1 px-3.5 text-xs font-black uppercase tracking-wider ${
                    section.isAdminControl ? 'text-amber-400' : 'text-[#00a884]'
                  }`}
                >
                  {section.title}
                </p>
              )}

              {visibleItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);

                let itemClasses =
                  'font-extrabold text-[var(--fg)] hover:bg-emerald-500/10 dark:hover:bg-[#202c33] hover:text-[#00a884]';
                if (active) {
                  itemClasses =
                    'bg-[#00a884] text-white font-black border border-[#00c59b] shadow-lg shadow-emerald-500/30';
                } else if (item.accent === 'amber-pulse') {
                  itemClasses =
                    'font-extrabold bg-amber-500/10 dark:bg-amber-950/40 text-amber-600 dark:text-amber-300 hover:bg-amber-500/20';
                } else if (item.accent === 'purple') {
                  itemClasses =
                    'font-extrabold bg-purple-500/10 dark:bg-purple-950/40 text-purple-600 dark:text-purple-300 hover:bg-purple-500/20';
                }

                return (
                  <div
                    key={item.href}
                    className={`group flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13.5px] tracking-wide transition-colors ${itemClasses}`}
                  >
                    <Link
                      href={item.href}
                      onClick={onCloseMobile}
                      className="flex min-w-0 flex-1 items-center gap-3"
                    >
                      <Icon className="h-5 w-5 shrink-0" strokeWidth={2.2} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                    {item.href === '/inbox' && (pendingCount > 0 || needsAttentionCount > 0) && (
                      <div className="ml-auto flex shrink-0 items-center gap-1">
                        {pendingCount > 0 && (
                          <Link
                            href="/inbox?filter=unread"
                            onClick={onCloseMobile}
                            title={`${pendingCount} unread (not started) chat(s)`}
                            className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1.5 text-[10px] font-black tabular-nums text-slate-950 shadow-xs"
                          >
                            {pendingCount}
                          </Link>
                        )}
                        {needsAttentionCount > 0 && (
                          <Link
                            href="/inbox?filter=needs_attention"
                            onClick={onCloseMobile}
                            title={`${needsAttentionCount} chat(s) in Needs Attention`}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-black text-white shadow-xs shadow-red-600/40"
                          >
                            <AlertTriangle className="h-2.5 w-2.5 animate-pulse" />
                            {needsAttentionCount}
                          </Link>
                        )}
                      </div>
                    )}
                    {item.href === '/broadcast-inbox' && broadcastInboxCount > 0 && (
                      <Link
                        href="/broadcast-inbox"
                        onClick={onCloseMobile}
                        title={`${broadcastInboxCount} broadcast thread(s) awaiting reply`}
                        className="ml-auto inline-flex shrink-0 items-center rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-500"
                      >
                        {broadcastInboxCount}
                      </Link>
                    )}
                    {item.accent === 'amber-pulse' && !active && (
                      <span className="ml-auto h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-emerald-400" />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Footer User Strip */}
      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--sidebar)] p-3.5">
        <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--card-2)]/70 p-2.5">
          <Link
            href={isPendingInboxOnly ? '/inbox' : '/profile'}
            className="flex min-w-0 items-center gap-2.5"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#00a884] text-xs font-black text-white shadow-sm">
              {user.fullName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-extrabold text-[var(--fg)]">{user.fullName}</p>
              <div className="flex flex-wrap items-center gap-1">
                <span
                  className={`inline-block rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${roleBadgeColor}`}
                >
                  {user.role.replace('_', ' ')}
                </span>
                {isPendingInboxOnly && (
                  <span className="inline-block rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-400">
                    Pending Approval
                  </span>
                )}
                {user.impersonatedByAdmin && (
                  <span className="inline-block rounded-md border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-violet-300">
                    Admin Preview
                  </span>
                )}
              </div>
            </div>
          </Link>
          <button
            type="button"
            onClick={onLogout}
            title={user.impersonatedByAdmin ? 'Logout & Return to Admin Portal' : 'Sign out'}
            className="rounded-lg p-2 text-[var(--fg-muted)] transition hover:bg-red-500/15 hover:text-red-400"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, socket, socketConnected, countdownSeconds, can, logout } = useAuthSession();
  const { mode, toggleMode } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [needsAttentionCount, setNeedsAttentionCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [broadcastInboxCount, setBroadcastInboxCount] = useState(0);

  useEffect(() => {
    try {
      if (window.localStorage.getItem('mk_sidebar_collapsed') === '1') {
        setSidebarCollapsed(true);
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleDesktopSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('mk_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const loadInboxSummary = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{
        needsAttentionCount: number;
        pendingCount?: number;
        unreadCount?: number;
        broadcastInboxCount?: number;
      }>('/api/inbox/summary');
      setNeedsAttentionCount(res.needsAttentionCount || 0);
      setPendingCount(res.pendingCount ?? res.unreadCount ?? 0);
      setBroadcastInboxCount(res.broadcastInboxCount || 0);
    } catch {
      // ignore if user lacks inbox permission
    }
  }, [user]);

  useEffect(() => {
    void loadInboxSummary();
  }, [loadInboxSummary, pathname]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => void loadInboxSummary();
    socket.on('message:new', refresh);
    socket.on('conversation:updated', refresh);
    socket.on('conversation:assigned', refresh);
    socket.on('conversation:unassigned', refresh);
    socket.on('conversation:deleted', refresh);
    socket.on('conversation:promoted', refresh);
    socket.on('broadcast_inbox:updated', refresh);
    return () => {
      socket.off('message:new', refresh);
      socket.off('conversation:updated', refresh);
      socket.off('conversation:assigned', refresh);
      socket.off('conversation:unassigned', refresh);
      socket.off('conversation:deleted', refresh);
      socket.off('conversation:promoted', refresh);
      socket.off('broadcast_inbox:updated', refresh);
    };
  }, [socket, loadInboxSummary]);

  useEffect(() => {
    if (loading || !user || user.role === 'ADMIN') return;
    if (user.pendingAdminApproval) {
      const allowedPendingPaths = ['/dashboard', '/inbox', '/profile'];
      const isAllowed = allowedPendingPaths.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
      );
      if (!isAllowed) {
        router.replace('/dashboard');
      }
      return;
    }
    if (pathname.startsWith('/my-team')) {
      if (user.role !== 'TEAM_LEADER') {
        router.replace(can('dashboard', 'read') ? '/dashboard' : '/inbox');
      }
      return;
    }
    if (pathname.startsWith('/team')) {
      if (user.role === 'TEAM_LEADER') {
        router.replace('/my-team');
      } else if (can('create_agent', 'read')) {
        router.replace('/create-agent');
      } else {
        router.replace(can('dashboard', 'read') ? '/dashboard' : '/inbox');
      }
      return;
    }
    const matched = ROUTE_MODULE_MAP.find(
      (r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`),
    );
    if (matched && !can(matched.module, 'read')) {
      router.replace(can('dashboard', 'read') ? '/dashboard' : '/inbox');
    }
  }, [loading, user, pathname, can, router]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--bg)]">
        <div className="flex flex-col items-center gap-4">
          <img
            src="/brand/meadow-logo.jpg"
            alt="MeadowKart"
            className="h-14 w-14 rounded-2xl object-cover shadow-lg ring-2 ring-[var(--accent-gold)]"
          />
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#00a884] border-t-transparent" />
          <p className="text-xs font-bold tracking-wide text-[var(--fg-muted)]">
            Loading MeadowKart Workspace...
          </p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const isPendingInboxOnly = user.role !== 'ADMIN' && Boolean(user.pendingAdminApproval);
  const homeHref = isPendingInboxOnly ? '/dashboard' : can('dashboard', 'read') ? '/dashboard' : '/inbox';

  const isItemVisible = (item: NavEntry) => {
    if (user.role === 'ADMIN') return !item.nonAdminOnly && !item.tlOnly;
    if (isPendingInboxOnly) {
      return (
        item.href === '/dashboard' ||
        item.href === '/inbox' ||
        item.href === '/profile'
      );
    }
    if (item.tlOnly) return user.role === 'TEAM_LEADER';
    if (item.adminOrMonitor) return false;
    if (!item.module) return true;
    return can(item.module, 'read');
  };

  const roleBadgeColor =
    user.role === 'ADMIN'
      ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
      : user.role === 'TEAM_LEADER'
        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
        : 'border-sky-500/40 bg-sky-500/15 text-sky-400';

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[var(--bg)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 overflow-hidden transition-all duration-200 lg:block ${
          sidebarCollapsed ? 'w-0' : 'w-[280px]'
        }`}
      >
        <div className="h-full w-[280px]">
          <SidebarContent
            pathname={pathname}
            homeHref={homeHref}
            user={user}
            roleBadgeColor={roleBadgeColor}
            isPendingInboxOnly={isPendingInboxOnly}
            isItemVisible={isItemVisible}
            pendingCount={pendingCount}
            needsAttentionCount={needsAttentionCount}
            broadcastInboxCount={broadcastInboxCount}
            onToggleDesktopSidebar={toggleDesktopSidebar}
            onCloseMobile={() => setMobileOpen(false)}
            onLogout={() => void logout()}
          />
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 h-full w-[280px] max-w-[85vw] shadow-2xl">
            <SidebarContent
              pathname={pathname}
              homeHref={homeHref}
              user={user}
              roleBadgeColor={roleBadgeColor}
              isPendingInboxOnly={isPendingInboxOnly}
              isItemVisible={isItemVisible}
              pendingCount={pendingCount}
              needsAttentionCount={needsAttentionCount}
              broadcastInboxCount={broadcastInboxCount}
              onCloseMobile={() => setMobileOpen(false)}
              onLogout={() => void logout()}
            />
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Glass Header */}
        <header className="flex h-14 sm:h-16 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--sidebar)]/95 px-3 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--fg-muted)] hover:bg-[var(--card-2)] lg:hidden"
            >
              <Menu className="h-5 w-5" />
              {needsAttentionCount > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 animate-ping rounded-full bg-red-500" />
              )}
            </button>
            <Link href={homeHref} className="flex min-w-0 items-center gap-2 lg:hidden">
              <img
                src="/brand/meadow-logo.jpg"
                alt="MeadowKart"
                className="h-7 w-7 shrink-0 rounded-lg object-cover ring-1 ring-[#00a884]/60"
              />
              <span className="truncate text-sm font-black tracking-tight text-[var(--fg)]">
                MeadowKart
              </span>
            </Link>
            <div className="hidden items-center gap-2 lg:flex">
              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={toggleDesktopSidebar}
                  title="Open sidebar menu"
                  aria-label="Open sidebar menu"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--card-2)] text-[var(--fg-muted)] transition hover:border-[#00a884] hover:text-[#00a884]"
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              )}
              <ShieldCheck className="h-4 w-4 text-[#00a884]" />
              <span className="text-xs font-bold text-[var(--fg-muted)]">
                Workspace: <strong className="font-extrabold text-[var(--fg)]">{user.accountName}</strong>
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            {/* Live Auto-Logout Countdown Timer in Header */}
            {countdownSeconds !== null && (
              <div
                title="Time remaining before automatic logout (Idle or Fixed Session Limit)"
                className={`flex items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] sm:px-3 sm:text-xs font-bold tabular-nums ${
                  countdownSeconds <= 300
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                    : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--fg)]'
                }`}
              >
                <Clock className="h-3.5 w-3.5 text-[#00a884]" />
                <span className="hidden md:inline text-[var(--fg-muted)]">Auto Logout:</span>
                <span>{formatDuration(countdownSeconds)}</span>
              </div>
            )}

            {/* Realtime Socket Indicator */}
            <div
              className={`hidden items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold sm:flex ${
                socketConnected
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  socketConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {socketConnected ? 'Live' : 'Syncing'}
            </div>

            {/* Dark / Light Theme Switch */}
            <button
              type="button"
              onClick={toggleMode}
              title={`Switch to ${mode === 'dark' ? 'Light' : 'Dark'} Mode`}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-2.5 sm:px-3 text-xs font-bold text-[var(--fg)] transition hover:border-[#00a884]"
            >
              {mode === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
                  <span className="hidden md:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-[#00a884]" />
                  <span className="hidden md:inline">Dark</span>
                </>
              )}
            </button>

            <Link
              href="/profile"
              className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-2.5 sm:px-3 text-xs font-bold text-[var(--fg)] transition hover:border-[#00a884]"
            >
              <User className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Profile</span>
            </Link>

            {user.impersonatedByAdmin && (
              <button
                type="button"
                onClick={() => void logout()}
                title={`Exit ${user.fullName}'s portal and return to ${user.impersonatedByAdmin.fullName}'s Admin Portal`}
                className="flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500 px-2.5 sm:px-3 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Back to Admin</span>
              </button>
            )}
          </div>
        </header>

        {isPendingInboxOnly && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-700 dark:text-amber-300 sm:px-6">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 shrink-0 text-amber-500" />
              <span>
                Waiting for Admin Approval · Read-Only Preview (No messages will enter Inbox &amp; actions stay disabled until Admin approves)
              </span>
            </div>
            <Link
              href="/dashboard"
              className="rounded-lg border border-amber-500/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-extrabold hover:bg-amber-500/30"
            >
              Approval Status
            </Link>
          </div>
        )}

        <main
          className={
            pathname.startsWith('/inbox') || pathname.startsWith('/closed-24h')
              ? 'custom-scrollbar flex min-h-0 flex-1 flex-col overflow-hidden'
              : 'custom-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-6'
          }
        >
          {children}
        </main>

        {/* Mobile Bottom Quick Navigation Bar (hidden on desktop and inside full-screen /inbox chat) */}
        {!pathname.startsWith('/inbox') && !pathname.startsWith('/closed-24h') && (
          <nav className="flex shrink-0 items-center justify-around border-t border-[var(--border)] bg-[var(--sidebar)]/95 px-2 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
            {can('dashboard', 'read') && (
              <Link
                href="/dashboard"
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] font-bold transition ${
                  pathname.startsWith('/dashboard')
                    ? 'text-[#00a884]'
                    : 'text-[var(--fg-muted)]'
                }`}
              >
                <LayoutDashboard className="h-4 w-4" />
                <span>Home</span>
              </Link>
            )}
            {can('inbox', 'read') && (
              <Link
                href="/inbox"
                className="relative flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] font-bold text-[var(--fg-muted)] transition hover:text-[#00a884]"
              >
                <MessageCircle className="h-4 w-4" />
                <span>Inbox</span>
                {(needsAttentionCount > 0 || pendingCount > 0) && (
                  <span
                    className={`absolute right-[22%] top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-black ${
                      needsAttentionCount > 0
                        ? 'bg-red-600 text-white'
                        : 'bg-amber-400 text-slate-950'
                    }`}
                  >
                    {needsAttentionCount > 0 ? needsAttentionCount : pendingCount}
                  </span>
                )}
              </Link>
            )}
            {can('contacts', 'read') && (
              <Link
                href="/contacts"
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] font-bold transition ${
                  pathname.startsWith('/contacts')
                    ? 'text-[#00a884]'
                    : 'text-[var(--fg-muted)]'
                }`}
              >
                <Users className="h-4 w-4" />
                <span>Contacts</span>
              </Link>
            )}
            {!isPendingInboxOnly && (
              <Link
                href="/appearance"
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] font-bold transition ${
                  pathname.startsWith('/appearance')
                    ? 'text-[#00a884]'
                    : 'text-[var(--fg-muted)]'
                }`}
              >
                <Palette className="h-4 w-4" />
                <span>Theme</span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] font-bold text-[var(--fg-muted)] transition hover:text-[#00a884]"
            >
              <Menu className="h-4 w-4" />
              <span>Menu</span>
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
