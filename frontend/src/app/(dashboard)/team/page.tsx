'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  Bell,
  BookmarkCheck,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Download,
  Eye,
  FileCheck2,
  FolderOpen,
  GitBranch,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  Lock,
  MessageCircle,
  MonitorCheck,
  PenLine,
  Radio,
  RotateCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Timer,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UsersRound,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_AGENT_PERMISSIONS,
  DEFAULT_TEAM_LEADER_PERMISSIONS,
  PERMISSION_MODULE_META,
  type LoginIdentifierType,
  type PermissionCategory,
  type PermissionMatrix,
  type PermissionModule,
  type PermissionModuleMeta,
  type UserRole,
} from '@meadowkart/shared';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  AccountStatusBadge,
  SecurityLogsPanel,
  type LoginAuditLogItem,
  type SecurityStatusSummary,
} from '@/components/security-logs-panel';
import { ConfirmDeleteModal } from '@/components/confirm-delete-modal';
import { toast } from 'sonner';

interface UserRow {
  id: string;
  fullName: string;
  identifierType: LoginIdentifierType;
  username: string | null;
  email: string | null;
  role: UserRole;
  permissions: PermissionMatrix;
  maxDevices: number;
  roundRobinEnabled: boolean;
  pendingAdminApproval?: boolean;
  createdByUserId?: string | null;
  createdByName?: string | null;
  approvedAt?: string | null;
  accountStatus?: 'Active' | 'Temp_Suspended' | 'Perm_Suspended';
  failedAttemptsCount?: number;
  lockoutTier?: number;
  suspendedUntil?: string | null;
  passwordChangedAt?: string;
  totalFailedAttempts?: number;
  isActive: boolean;
  isOnline: boolean;
  activeChatsCount: number;
  groups: Array<{ id: string; name: string; roleInGroup: string }>;
}

interface SecurityModalData {
  user: SecurityStatusSummary & {
    id: string;
    fullName: string;
    username: string | null;
    email: string | null;
  };
  totalFailedAttempts: number;
  logs: LoginAuditLogItem[];
}

interface GroupRow {
  id: string;
  name: string;
  description: string | null;
  members: Array<{
    userId: string;
    roleInGroup: 'TEAM_LEADER' | 'AGENT';
    user: { id: string; fullName: string; role: string };
  }>;
}

const MODULE_ICONS: Record<PermissionModule, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  inbox: MessageCircle,
  closed_24h: Timer,
  broadcast_inbox: Radio,
  quick_send: Zap,
  message_templates: FileCheck2,
  quick_replies: BookmarkCheck,
  media_library: FolderOpen,
  notifications: Bell,
  contacts: Users,
  pipelines: GitBranch,
  broadcasts: Radio,
  automations: Workflow,
  flows: Bot,
  ai_agents: Sparkles,
  session_monitor: MonitorCheck,
  round_robin_monitor: RotateCw,
  create_agent: UserPlus,
  audit_logs: History,
  settings: Settings,
};

const CATEGORY_ORDER: PermissionCategory[] = [
  'Messaging & Inboxes',
  'Templates, Media & Campaigns',
  'CRM & Automation',
  'Admin & Monitoring',
];

function countEnabledModules(perms: PermissionMatrix | undefined | null): number {
  if (!perms) return 0;
  return PERMISSION_MODULE_META.filter((m) => Boolean(perms[m.key]?.read || perms[m.key]?.write)).length;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'U';
}

export default function TeamPage() {
  const { user: caller, socket, switchToUserPortal } = useAuthSession();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [tab, setTab] = useState<'users' | 'groups' | 'security'>('users');
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [allSecurityLogs, setAllSecurityLogs] = useState<LoginAuditLogItem[]>([]);
  const [allFailedTotal, setAllFailedTotal] = useState(0);
  const [activityModal, setActivityModal] = useState<SecurityModalData | null>(null);

  // Create/Edit User modal
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [fullName, setFullName] = useState('');
  const [identifierType, setIdentifierType] = useState<LoginIdentifierType>('USERNAME');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('AGENT');
  const [maxDevices, setMaxDevices] = useState(1);
  const [roundRobinEnabled, setRoundRobinEnabled] = useState(true);
  const [permissions, setPermissions] = useState<PermissionMatrix>(DEFAULT_AGENT_PERMISSIONS);
  const [moduleSearch, setModuleSearch] = useState('');
  const [savingUser, setSavingUser] = useState(false);

  // Password reset modal
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');

  // Group modal
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<GroupRow | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupMembers, setGroupMembers] = useState<
    Array<{ userId: string; roleInGroup: 'TEAM_LEADER' | 'AGENT' }>
  >([]);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<GroupRow | null>(null);
  const [deletingGroup, setDeletingGroup] = useState(false);
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserRow | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);
  const [switchingUserId, setSwitchingUserId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [u, g] = await Promise.all([
        apiFetch<UserRow[]>('/api/users'),
        apiFetch<GroupRow[]>('/api/groups'),
      ]);
      setUsers(u);
      setGroups(g);
    } catch {
      // ignore
    }
  }, []);

  const loadAllSecurityLogs = useCallback(async () => {
    try {
      const res = await apiFetch<{
        failedCountsByUserId: Record<string, number>;
        logs: LoginAuditLogItem[];
      }>('/api/users/security-logs/all');
      setAllSecurityLogs(res.logs);
      const sum = Object.values(res.failedCountsByUserId || {}).reduce((acc, n) => acc + n, 0);
      setAllFailedTotal(sum);
    } catch {
      // ignore
    }
  }, []);

  const handleViewUserActivities = async (u: UserRow) => {
    try {
      const res = await apiFetch<SecurityModalData>(`/api/users/${u.id}/security-logs`);
      setActivityModal(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load activities');
    }
  };

  const handleUnlockAccount = async (u: UserRow) => {
    try {
      await apiFetch(`/api/users/${u.id}/unlock`, { method: 'PATCH' });
      toast.success(`${u.fullName} unlocked and reset to Active`);
      await loadAll();
      if (tab === 'security') await loadAllSecurityLogs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unlock failed');
    }
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => void loadAll();
    socket.on('team:agent_pending_approval', refresh);
    socket.on('team:agent_approved', refresh);
    socket.on('team:updated', refresh);
    return () => {
      socket.off('team:agent_pending_approval', refresh);
      socket.off('team:agent_approved', refresh);
      socket.off('team:updated', refresh);
    };
  }, [socket, loadAll]);

  const pendingApprovals = useMemo(
    () => users.filter((u) => Boolean(u.pendingAdminApproval)),
    [users],
  );

  const stats = useMemo(() => {
    const online = users.filter((u) => u.isOnline).length;
    const admins = users.filter((u) => u.role === 'ADMIN').length;
    const tls = users.filter((u) => u.role === 'TEAM_LEADER').length;
    const agents = users.filter((u) => u.role === 'AGENT').length;
    return { total: users.length, online, admins, tls, agents };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, roleFilter]);

  const groupedModules = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    const map = new Map<PermissionCategory, PermissionModuleMeta[]>();
    for (const cat of CATEGORY_ORDER) {
      map.set(cat, []);
    }
    for (const mod of PERMISSION_MODULE_META) {
      if (
        q &&
        !mod.label.toLowerCase().includes(q) &&
        !mod.description.toLowerCase().includes(q) &&
        !mod.key.toLowerCase().includes(q)
      ) {
        continue;
      }
      const list = map.get(mod.category) ?? [];
      list.push(mod);
      map.set(mod.category, list);
    }
    return CATEGORY_ORDER.map((category) => ({
      category,
      modules: map.get(category) ?? [],
    })).filter((g) => g.modules.length > 0);
  }, [moduleSearch]);

  const handleSwitchPortal = async (u: UserRow) => {
    if (!caller || caller.role !== 'ADMIN' || caller.impersonatedByAdmin) return;
    setSwitchingUserId(u.id);
    try {
      await switchToUserPortal(u.id);
      toast.success(
        `Switched into ${u.fullName}'s ${u.role === 'TEAM_LEADER' ? 'Team Leader' : 'Agent'} Portal`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to switch portal');
    } finally {
      setSwitchingUserId(null);
    }
  };

  const openCreateUser = () => {
    setEditingUser(null);
    setFullName('');
    setIdentifierType('USERNAME');
    setUsername('');
    setEmail('');
    setPassword('');
    setRole('AGENT');
    setMaxDevices(1);
    setRoundRobinEnabled(true);
    setPermissions({ ...DEFAULT_AGENT_PERMISSIONS });
    setModuleSearch('');
    setShowUserModal(true);
  };

  const openEditUser = (u: UserRow) => {
    setEditingUser(u);
    setFullName(u.fullName);
    setIdentifierType(u.identifierType);
    setUsername(u.username || '');
    setEmail(u.email || '');
    setPassword('');
    setRole(u.role);
    setMaxDevices(u.maxDevices);
    setRoundRobinEnabled(u.roundRobinEnabled);
    setPermissions(
      u.pendingAdminApproval
        ? u.role === 'TEAM_LEADER'
          ? { ...DEFAULT_TEAM_LEADER_PERMISSIONS }
          : { ...DEFAULT_AGENT_PERMISSIONS }
        : u.permissions || {},
    );
    setModuleSearch('');
    setShowUserModal(true);
  };

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    if (!editingUser) {
      setPermissions(
        nextRole === 'ADMIN'
          ? {}
          : nextRole === 'TEAM_LEADER'
            ? { ...DEFAULT_TEAM_LEADER_PERMISSIONS }
            : { ...DEFAULT_AGENT_PERMISSIONS },
      );
      setRoundRobinEnabled(nextRole === 'AGENT');
    }
  };

  const toggleModuleEnabled = (mod: PermissionModuleMeta, checked: boolean) => {
    setPermissions((prev) => {
      const next = { ...prev };
      if (!checked) {
        delete next[mod.key];
      } else {
        next[mod.key] = {
          read: true,
          write: mod.supportsWrite,
          ...(mod.supportsImport ? { import: prev[mod.key]?.import ?? false } : {}),
          ...(mod.supportsExport ? { export: prev[mod.key]?.export ?? false } : {}),
        };
      }
      return next;
    });
  };

  const toggleModuleAccess = (
    mod: PermissionModuleMeta,
    field: 'read' | 'write' | 'import' | 'export',
    checked: boolean,
  ) => {
    setPermissions((prev) => {
      const current = prev[mod.key] ?? { read: false, write: false };
      const next = { ...prev };
      if (field === 'write') {
        if (!mod.supportsWrite) return next;
        next[mod.key] = { ...current, read: checked ? true : current.read, write: checked };
      } else if (field === 'import') {
        if (!mod.supportsImport) return next;
        next[mod.key] = { ...current, read: checked ? true : current.read, import: checked };
      } else if (field === 'export') {
        if (!mod.supportsExport) return next;
        next[mod.key] = { ...current, read: checked ? true : current.read, export: checked };
      } else {
        if (!checked) {
          delete next[mod.key];
        } else {
          next[mod.key] = { ...current, read: true, write: current.write };
        }
      }
      return next;
    });
  };

  const applyPreset = (preset: 'default' | 'read_only' | 'full' | 'clear') => {
    if (preset === 'clear') {
      setPermissions({});
      return;
    }
    if (preset === 'default') {
      setPermissions(
        role === 'TEAM_LEADER'
          ? { ...DEFAULT_TEAM_LEADER_PERMISSIONS }
          : { ...DEFAULT_AGENT_PERMISSIONS },
      );
      return;
    }
    const next: PermissionMatrix = {};
    for (const m of PERMISSION_MODULE_META) {
      next[m.key] = {
        read: true,
        write: preset === 'full' ? m.supportsWrite : false,
        ...(m.supportsImport ? { import: preset === 'full' } : {}),
        ...(m.supportsExport ? { export: preset === 'full' } : {}),
      };
    }
    setPermissions(next);
  };

  const setCategoryAccess = (category: PermissionCategory, enable: boolean) => {
    setPermissions((prev) => {
      const next = { ...prev };
      for (const m of PERMISSION_MODULE_META) {
        if (m.category !== category) continue;
        if (!enable) {
          delete next[m.key];
        } else {
          next[m.key] = { read: true, write: m.supportsWrite };
        }
      }
      return next;
    });
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    try {
      if (editingUser) {
        await apiFetch(`/api/users/${editingUser.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName,
            role,
            maxDevices,
            roundRobinEnabled,
            permissions,
            ...(editingUser.pendingAdminApproval ? { pendingAdminApproval: false } : {}),
          }),
        });
        toast.success(
          editingUser.pendingAdminApproval
            ? `${editingUser.fullName} approved and feature access unlocked live`
            : 'User & module permissions updated live',
        );
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            identifierType,
            username: identifierType === 'USERNAME' ? username : undefined,
            email: identifierType === 'EMAIL' ? email : undefined,
            password,
            role,
            maxDevices,
            roundRobinEnabled,
            permissions,
          }),
        });
        toast.success('User account created with custom access permissions');
      }
      setShowUserModal(false);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save user');
    } finally {
      setSavingUser(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiFetch(`/api/users/${resetTarget.id}/password`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword: resetPasswordVal }),
      });
      toast.success(`Password updated for ${resetTarget.fullName}`);
      setResetTarget(null);
      setResetPasswordVal('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Reset failed');
    }
  };

  const handleQuickApprove = async (u: UserRow) => {
    const defaultPerms =
      u.role === 'TEAM_LEADER' ? DEFAULT_TEAM_LEADER_PERMISSIONS : DEFAULT_AGENT_PERMISSIONS;
    try {
      await apiFetch(`/api/users/${u.id}/approve`, {
        method: 'PATCH',
        body: JSON.stringify({ permissions: defaultPerms }),
      });
      toast.success(
        `${u.fullName} approved! Full default ${u.role === 'TEAM_LEADER' ? 'Team Leader' : 'Agent'} features are now active.`,
      );
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Approval failed');
    }
  };

  const confirmDeleteUser = async () => {
    if (!deleteUserTarget) return;
    setDeletingUser(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        preservedToAdminCount?: number;
        reroutedActive24hCount?: number;
      }>(`/api/users/${deleteUserTarget.id}`, { method: 'DELETE' });
      const totalMoved = (res.preservedToAdminCount ?? 0) + (res.reroutedActive24hCount ?? 0);
      toast.success(
        totalMoved > 0
          ? `${deleteUserTarget.fullName} deleted · ${totalMoved} chat(s) safely preserved & reassigned`
          : `${deleteUserTarget.fullName} deleted`,
      );
      setDeleteUserTarget(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingUser(false);
    }
  };

  const openCreateGroup = () => {
    setEditingGroup(null);
    setGroupName('');
    setGroupDesc('');
    setGroupMembers([]);
    setShowGroupModal(true);
  };

  const openEditGroup = (g: GroupRow) => {
    setEditingGroup(g);
    setGroupName(g.name);
    setGroupDesc(g.description || '');
    setGroupMembers(g.members.map((m) => ({ userId: m.userId, roleInGroup: m.roleInGroup })));
    setShowGroupModal(true);
  };

  const confirmDeleteGroup = async () => {
    if (!deleteGroupTarget) return;
    setDeletingGroup(true);
    try {
      await apiFetch(`/api/groups/${deleteGroupTarget.id}`, { method: 'DELETE' });
      toast.success(`Group "${deleteGroupTarget.name}" deleted`);
      if (editingGroup?.id === deleteGroupTarget.id) {
        setShowGroupModal(false);
        setEditingGroup(null);
      }
      setDeleteGroupTarget(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Group delete failed');
    } finally {
      setDeletingGroup(false);
    }
  };

  const toggleGroupMember = (u: UserRow) => {
    setGroupMembers((prev) => {
      const exists = prev.find((m) => m.userId === u.id);
      if (exists) return prev.filter((m) => m.userId !== u.id);
      return [
        ...prev,
        {
          userId: u.id,
          roleInGroup: u.role === 'TEAM_LEADER' ? 'TEAM_LEADER' : 'AGENT',
        },
      ];
    });
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingGroup) {
        await apiFetch(`/api/groups/${editingGroup.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: groupName, description: groupDesc, members: groupMembers }),
        });
        toast.success('Group updated');
      } else {
        await apiFetch('/api/groups', {
          method: 'POST',
          body: JSON.stringify({ name: groupName, description: groupDesc, members: groupMembers }),
        });
        toast.success('Group created');
      }
      setShowGroupModal(false);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Group save failed');
    }
  };

  if (caller?.role !== 'ADMIN') {
    return (
      <div className="mk-card rounded-2xl p-8 text-center text-sm text-[var(--fg-muted)]">
        Team &amp; Permission administration is restricted to Admin accounts.
      </div>
    );
  }

  const activePermissionCount = countEnabledModules(permissions);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Premium Header Banner */}
      <div className="mk-card relative overflow-hidden rounded-2xl border border-[#00a884]/25 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#00a884]/40 bg-[#00a884]/15 text-[#00a884] shadow-sm shadow-emerald-500/10">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                  Team, Permissions &amp; Groups
                </h1>
                <span className="rounded-full border border-[#00a884]/40 bg-[#00a884]/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#00a884]">
                  {PERMISSION_MODULE_META.length} Modules Guarded
                </span>
              </div>
              <p className="mt-0.5 text-xs sm:text-sm text-[var(--fg-muted)]">
                Configure granular Read &amp; Write module access across every workspace feature, assign device limits (1–5), and organize agent groups.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={openCreateGroup}
              className="mk-card-2 inline-flex items-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold transition hover:border-[#00a884]"
            >
              <Layers className="h-4 w-4 text-[#00a884]" />
              New Group
            </button>
            <button
              type="button"
              onClick={openCreateUser}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00a884] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm shadow-emerald-500/20 transition hover:bg-[#008f6f]"
            >
              <UserPlus className="h-4 w-4" />
              Create User / Agent
            </button>
          </div>
        </div>
      </div>

      {/* Team Overview KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Total Accounts</span>
            <UsersRound className="h-4 w-4 text-[#00a884]" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums">{stats.total}</p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
            {stats.admins} Admin · {stats.tls} TL · {stats.agents} Agent
          </p>
        </div>

        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Online Right Now</span>
            <Activity className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 flex items-center gap-2 text-2xl font-extrabold tabular-nums text-emerald-500">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            {stats.online}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">Live authenticated sessions</p>
        </div>

        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Controlled Modules</span>
            <Shield className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-amber-500">
            {PERMISSION_MODULE_META.length}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">Read &amp; Write matrix per user</p>
        </div>

        <div className="mk-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-muted)]">
            <span>Agent Groups</span>
            <Layers className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-sky-500">{groups.length}</p>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">Supervised team clusters</p>
        </div>
      </div>

      {/* Pending Admin Approvals Queue */}
      {pendingApprovals.length > 0 && (
        <div className="mk-card rounded-2xl border border-amber-500/40 bg-amber-500/[0.05] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-amber-500">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-[var(--fg)]">
                  Pending Admin Approvals ({pendingApprovals.length})
                </h2>
                <p className="text-[11px] text-[var(--fg-muted)]">
                  Created by authorized team members. Read-only mode (no incoming messages) until approved.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            {pendingApprovals.map((u) => (
              <div
                key={u.id}
                className="mk-card-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 px-4 py-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold text-[var(--fg)]">{u.fullName}</span>
                    <span className="rounded-md bg-[var(--card)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                      {u.username || u.email}
                    </span>
                    <span className="rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-400">
                      {u.role.replace('_', ' ')}
                    </span>
                    <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-500">
                      Read-Only · Pending Approval
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    Created by: <strong className="text-[var(--fg)]">{u.createdByName || 'Authorized User'}</strong>
                    {u.email ? ` · ${u.email}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditUser(u)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#00a884]/50 bg-[#00a884]/15 px-3 py-1.5 text-[11px] font-extrabold text-[#00a884] transition hover:bg-[#00a884]/25"
                  >
                    <Shield className="h-3.5 w-3.5" />
                    Review &amp; Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickApprove(u)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#00a884] px-3 py-1.5 text-[11px] font-extrabold text-white transition hover:bg-[#008f6f]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Quick Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteUserTarget(u)}
                    title="Reject & Delete"
                    className="rounded-xl bg-red-500/15 p-1.5 text-red-400 hover:bg-red-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tabs + Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              tab === 'users'
                ? 'bg-[#00a884] text-white shadow-xs'
                : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
            }`}
          >
            <UsersRound className="h-4 w-4" />
            Users &amp; Permissions ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('groups')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              tab === 'groups'
                ? 'bg-[#00a884] text-white shadow-xs'
                : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
            }`}
          >
            <Layers className="h-4 w-4" />
            Agent Groups ({groups.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('security');
              void loadAllSecurityLogs();
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              tab === 'security'
                ? 'bg-[#00a884] text-white shadow-xs'
                : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
            }`}
          >
            <ShieldAlert className="h-4 w-4" />
            Login &amp; Security Logs
          </button>
        </div>

        {tab === 'users' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[210px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
              <input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search member or login ID..."
                className="mk-input w-full rounded-xl py-2 pl-8 pr-3 text-xs"
              />
            </div>
            <div className="flex rounded-xl border border-[var(--border)] bg-[var(--card)] p-0.5 text-[11px] font-bold">
              {(['ALL', 'ADMIN', 'TEAM_LEADER', 'AGENT'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRoleFilter(r)}
                  className={`rounded-lg px-2.5 py-1.5 transition ${
                    roleFilter === r
                      ? 'bg-[#00a884] text-white'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {r === 'ALL' ? 'All' : r === 'TEAM_LEADER' ? 'TL' : r === 'ADMIN' ? 'Admin' : 'Agent'}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {tab === 'users' ? (
        <div className="mk-card overflow-hidden rounded-2xl border border-[var(--border)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--card-2)]/70 text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-3.5">Member</th>
                  <th className="px-4 py-3.5">Login ID</th>
                  <th className="px-4 py-3.5">Role</th>
                  <th className="px-4 py-3.5">Feature Access</th>
                  <th className="px-4 py-3.5">Devices · Chats</th>
                  <th className="px-4 py-3.5">Groups</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredUsers.map((u) => {
                  const modCount = countEnabledModules(u.permissions);
                  const activeMods = PERMISSION_MODULE_META.filter((m) =>
                    Boolean(u.permissions?.[m.key]?.read || u.permissions?.[m.key]?.write),
                  );
                  const roleStyle =
                    u.role === 'ADMIN'
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-500'
                      : u.role === 'TEAM_LEADER'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                        : 'border-sky-500/40 bg-sky-500/15 text-sky-400';

                  return (
                    <tr key={u.id} className="transition hover:bg-[var(--card-2)]/40">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#00a884]/15 text-xs font-black text-[#00a884]">
                            {getInitials(u.fullName)}
                            <span
                              title={u.isOnline ? 'Online' : 'Offline'}
                              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--card)] ${
                                u.isOnline ? 'bg-emerald-400' : 'bg-slate-500'
                              }`}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="font-extrabold text-[var(--fg)]">{u.fullName}</p>
                            <p className="text-[10px] text-[var(--fg-muted)]">
                              {u.isOnline ? 'Online now' : 'Offline'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[11px]">
                        <span className="mr-1.5 rounded-md bg-[var(--card-2)] px-1.5 py-0.5 text-[9.5px] font-bold text-[var(--fg-muted)]">
                          {u.identifierType}
                        </span>
                        {u.username || u.email}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="space-y-1">
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-black uppercase ${roleStyle}`}
                          >
                            {u.role === 'ADMIN' && <Crown className="h-3 w-3" />}
                            {u.role.replace('_', ' ')}
                          </span>
                          {u.role !== 'ADMIN' && (
                            <div className="flex flex-wrap items-center gap-1">
                              <AccountStatusBadge status={u.accountStatus || 'Active'} />
                              {(u.totalFailedAttempts ?? 0) > 0 && (
                                <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-red-400">
                                  {u.totalFailedAttempts} failed
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    <td className="px-4 py-3.5">
                        {u.role === 'ADMIN' ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10.5px] font-bold text-amber-500">
                            <ShieldCheck className="h-3 w-3" /> Full Access ({PERMISSION_MODULE_META.length}/{PERMISSION_MODULE_META.length})
                          </span>
                        ) : u.pendingAdminApproval ? (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-extrabold text-amber-500">
                              <Clock className="h-3 w-3" /> Pending Approval (Read-Only)
                            </span>
                            {u.createdByName && (
                              <p className="text-[10px] text-[var(--fg-muted)]">
                                By {u.createdByName}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#00a884]/15 px-2 py-0.5 text-[10.5px] font-extrabold text-[#00a884]">
                              {modCount} / {PERMISSION_MODULE_META.length} Modules
                            </span>
                            <div className="flex max-w-[230px] flex-wrap gap-1">
                              {activeMods.slice(0, 3).map((m) => (
                                <span
                                  key={m.key}
                                  className="rounded bg-[var(--card-2)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--fg-muted)]"
                                >
                                  {m.label}
                                </span>
                              ))}
                              {activeMods.length > 3 && (
                                <span className="rounded bg-[var(--card-2)] px-1.5 py-0.5 text-[9.5px] font-bold text-[#00a884]">
                                  +{activeMods.length - 3} more
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums text-[11px] font-semibold">
                        <span>{u.maxDevices} dev</span>
                        <span className="mx-1 opacity-40">·</span>
                        <span>{u.activeChatsCount} chats</span>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {u.groups.length === 0 ? (
                            <span className="text-[10.5px] text-[var(--fg-muted)]">—</span>
                          ) : (
                            u.groups.map((g) => (
                              <span
                                key={g.id}
                                className="rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--primary)]"
                              >
                                {g.name}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {u.role !== 'ADMIN' &&
                            (u.accountStatus === 'Temp_Suspended' ||
                              u.accountStatus === 'Perm_Suspended') && (
                              <button
                                type="button"
                                onClick={() => void handleUnlockAccount(u)}
                                className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-2.5 py-1.5 text-[11px] font-extrabold text-slate-950 transition hover:bg-amber-400"
                              >
                                <Unlock className="h-3 w-3" /> Unlock / Reset Account
                              </button>
                            )}
                          {u.pendingAdminApproval && (
                            <button
                              type="button"
                              onClick={() => void handleQuickApprove(u)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#00a884] px-2.5 py-1.5 text-[11px] font-extrabold text-white transition hover:bg-[#008f6f]"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Approve
                            </button>
                          )}
                          {caller?.role === 'ADMIN' &&
                            !caller.impersonatedByAdmin &&
                            u.role !== 'ADMIN' &&
                            u.isActive && (
                              <button
                                type="button"
                                disabled={switchingUserId === u.id}
                                onClick={() => void handleSwitchPortal(u)}
                                title={`Switch into ${u.fullName}'s ${u.role === 'TEAM_LEADER' ? 'Team Leader' : 'Agent'} Portal without signing in`}
                                className="inline-flex items-center gap-1 rounded-xl border border-violet-500/40 bg-violet-500/15 px-2.5 py-1.5 text-[11px] font-extrabold text-violet-400 transition hover:bg-violet-500/25 disabled:opacity-50"
                              >
                                <ArrowRightLeft className="h-3 w-3" />
                                {switchingUserId === u.id ? 'Switching...' : 'Open Portal'}
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => void handleViewUserActivities(u)}
                            title="View Login & Security Logs"
                            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-2.5 py-1.5 text-[11px] font-bold transition hover:border-sky-400 hover:text-sky-400"
                          >
                            <Activity className="h-3 w-3" /> Activities
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditUser(u)}
                            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card-2)] px-3 py-1.5 text-[11px] font-bold transition hover:border-[#00a884] hover:text-[#00a884]"
                          >
                            <Shield className="h-3 w-3" /> {u.pendingAdminApproval ? 'Review' : 'Edit / Access'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setResetTarget(u)}
                            title="Reset Password"
                            className="mk-card-2 rounded-xl p-1.5 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          {u.id !== caller.id && (
                            <button
                              type="button"
                              onClick={() => setDeleteUserTarget(u)}
                              title="Delete account"
                              className="rounded-xl bg-red-500/15 p-1.5 text-red-400 hover:bg-red-500/25"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'groups' ? (
        <div className="grid gap-4 md:grid-cols-2">
          {groups.map((g) => (
            <div key={g.id} className="mk-card rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-extrabold">{g.name}</h3>
                  {g.description && (
                    <p className="mt-0.5 text-xs text-[var(--fg-muted)]">{g.description}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEditGroup(g)}
                    className="mk-card-2 rounded-xl px-3 py-1.5 text-xs font-bold hover:border-[#00a884]"
                  >
                    Edit Group
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteGroupTarget(g)}
                    title="Delete group"
                    aria-label="Delete group"
                    className="inline-flex items-center gap-1 rounded-xl bg-red-500/15 px-2.5 py-1.5 text-xs font-bold text-red-400 transition hover:bg-red-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {g.members.length === 0 ? (
                  <p className="text-xs text-[var(--fg-muted)]">No members assigned yet.</p>
                ) : (
                  g.members.map((m) => (
                    <span
                      key={m.userId}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold ${
                        m.roleInGroup === 'TEAM_LEADER'
                          ? 'border border-amber-500/30 bg-amber-500/15 text-amber-500'
                          : 'bg-[var(--card-2)] text-[var(--fg)]'
                      }`}
                    >
                      {m.user.fullName}{' '}
                      <span className="opacity-70">
                        ({m.roleInGroup === 'TEAM_LEADER' ? 'TL' : 'Agent'})
                      </span>
                    </span>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <SecurityLogsPanel
          totalFailedAttempts={allFailedTotal}
          logs={allSecurityLogs}
          showUserColumn={true}
          emptyText="No account-wide login & security events recorded yet."
        />
      )}

      {/* User Login & Security Activities Modal */}
      {activityModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-xs">
          <div className="mk-card my-auto flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#00a884]/30 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--card-2)]/60 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#00a884]/15 text-[#00a884]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold">
                    Login &amp; Security Activities · {activityModal.user.fullName}
                  </h2>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    {activityModal.user.username || activityModal.user.email} ·{' '}
                    {activityModal.user.role?.replace('_', ' ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActivityModal(null)}
                className="rounded-xl p-2 text-[var(--fg-muted)] hover:bg-[var(--card)] hover:text-[var(--fg)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <SecurityLogsPanel
                totalFailedAttempts={activityModal.totalFailedAttempts}
                summary={activityModal.user}
                logs={activityModal.logs}
              />
            </div>
          </div>
        </div>
      )}

      {/* Premium Create / Edit User & Module Access Matrix Modal */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-3 sm:p-5 backdrop-blur-xs">
          <div className="mk-card my-auto flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#00a884]/30 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--card-2)]/60 px-5 py-4 sm:px-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#00a884]/15 text-[#00a884]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold">
                    {editingUser?.pendingAdminApproval
                      ? `Approve ${editingUser.role === 'TEAM_LEADER' ? 'Team Leader' : 'Agent'} · ${editingUser.fullName}`
                      : editingUser
                        ? `Manage Access · ${editingUser.fullName}`
                        : 'Create Team Account & Access'}
                  </h2>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    {editingUser?.pendingAdminApproval
                      ? 'This account is currently in Read-Only mode (no incoming messages). Choose modules below and click Approve to unlock full access immediately.'
                      : 'Toggle any feature module and fine-tune Read / Write permissions — changes sync live.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="rounded-xl p-2 text-[var(--fg-muted)] hover:bg-[var(--card)] hover:text-[var(--fg)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
              {/* Identity + Role Selector Cards */}
              <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/30 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
                      Full Name
                    </label>
                    <input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Riya Sen"
                      required
                      className="mk-input w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[var(--fg-muted)]">
                      Account Role
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        { id: 'AGENT' as const, label: 'Agent', Icon: UserCheck },
                        { id: 'TEAM_LEADER' as const, label: 'Team Leader', Icon: Shield },
                        { id: 'ADMIN' as const, label: 'Admin', Icon: Crown },
                      ]).map(({ id, label, Icon }) => {
                        const active = role === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => handleRoleChange(id)}
                            className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-extrabold transition ${
                              active
                                ? id === 'ADMIN'
                                  ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                                  : 'border-[#00a884] bg-[#00a884] text-white shadow-xs'
                                : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {!editingUser && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                        Login ID Type
                      </label>
                      <select
                        value={identifierType}
                        onChange={(e) => setIdentifierType(e.target.value as LoginIdentifierType)}
                        className="mk-input w-full rounded-xl px-3 py-2.5 text-xs font-semibold"
                      >
                        <option value="USERNAME">Username</option>
                        <option value="EMAIL">Email ID</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                        {identifierType === 'USERNAME' ? 'Custom Username' : 'Email ID'}
                      </label>
                      {identifierType === 'USERNAME' ? (
                        <input
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="e.g. agent_01"
                          required
                          className="mk-input w-full rounded-xl px-3 py-2.5 text-xs font-mono"
                        />
                      ) : (
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="agent@meadowkart.com"
                          required
                          className="mk-input w-full rounded-xl px-3 py-2.5 text-xs font-mono"
                        />
                      )}
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                        Password
                      </label>
                      <input
                        type="password"
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        required
                        className="mk-input w-full rounded-xl px-3 py-2.5 text-xs"
                      />
                    </div>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                      Concurrent Device Limit (1–5)
                    </label>
                    <select
                      value={maxDevices}
                      onChange={(e) => setMaxDevices(Number(e.target.value))}
                      className="mk-input w-full rounded-xl px-3 py-2.5 text-xs font-semibold"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n} Concurrent Device{n > 1 ? 's' : ''} {n === 1 ? '(Single Session)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => setRoundRobinEnabled((v) => !v)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-bold transition ${
                        roundRobinEnabled
                          ? 'border-[#00a884]/50 bg-[#00a884]/10 text-[#00a884]'
                          : 'mk-card text-[var(--fg-muted)]'
                      }`}
                    >
                      <span>Round-Robin Chat Routing</span>
                      <span
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                          roundRobinEnabled ? 'bg-[#00a884]' : 'bg-slate-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
                            roundRobinEnabled ? 'translate-x-4.5' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Premium Module Permissions Matrix */}
              {role === 'ADMIN' ? (
                <div className="flex items-center gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-500">
                  <Crown className="h-5 w-5 shrink-0" />
                  <div>
                    <p className="font-extrabold">Full Administrator Privileges Enabled</p>
                    <p className="mt-0.5 text-[11px] opacity-90">
                      Admin accounts automatically have Read, Write, Export, and Delete permissions across all {PERMISSION_MODULE_META.length} CRM modules.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/20 p-4 sm:p-5">
                  {/* Studio Control Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-extrabold">
                          Feature Access &amp; Read / Write Matrix
                        </h3>
                        <span className="rounded-full bg-[#00a884]/15 px-2.5 py-0.5 text-[10.5px] font-black text-[#00a884]">
                          {activePermissionCount} / {PERMISSION_MODULE_META.length} Active
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                        Every feature has independent Read &amp; Write controls (Contacts also has Import &amp; Export CSV permissions). Delete stays Admin-only.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyPreset('default')}
                        className="mk-card-2 rounded-lg px-2.5 py-1.5 text-[11px] font-bold hover:border-[#00a884]"
                      >
                        Role Default
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset('read_only')}
                        className="mk-card-2 rounded-lg px-2.5 py-1.5 text-[11px] font-bold text-emerald-500 hover:border-emerald-500"
                      >
                        All Read-Only
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset('full')}
                        className="rounded-lg bg-[#00a884]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#00a884] hover:bg-[#00a884]/25"
                      >
                        Full R+W
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset('clear')}
                        className="rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[11px] font-bold text-red-400 hover:bg-red-500/20"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {/* Module Filter */}
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    <input
                      value={moduleSearch}
                      onChange={(e) => setModuleSearch(e.target.value)}
                      placeholder="Filter feature modules (e.g. Broadcast Inbox, Quick Send, Media Library, Quick Replies)..."
                      className="mk-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
                    />
                  </div>

                  {/* Categorized Feature Cards */}
                  <div className="space-y-5">
                    {groupedModules.map((group) => (
                      <div key={group.category} className="space-y-2.5">
                        <div className="flex items-center justify-between px-1">
                          <h4 className="text-[11px] font-black uppercase tracking-wider text-[var(--fg-muted)]">
                            {group.category}
                          </h4>
                          <div className="flex items-center gap-2 text-[10.5px] font-bold">
                            <button
                              type="button"
                              onClick={() => setCategoryAccess(group.category, true)}
                              className="text-[#00a884] hover:underline"
                            >
                              Enable Group
                            </button>
                            <span className="opacity-30">|</span>
                            <button
                              type="button"
                              onClick={() => setCategoryAccess(group.category, false)}
                              className="text-[var(--fg-muted)] hover:text-red-400 hover:underline"
                            >
                              Disable
                            </button>
                          </div>
                        </div>

                        <div className="grid gap-2.5 sm:grid-cols-2">
                          {group.modules.map((mod) => {
                            const Icon = MODULE_ICONS[mod.key] || Shield;
                            const entry = permissions[mod.key];
                            const hasRead = Boolean(entry?.read);
                            const hasWrite = Boolean(entry?.write);
                            const hasImport = Boolean(entry?.import);
                            const hasExport = Boolean(entry?.export);
                            const enabled = hasRead || hasWrite || hasImport || hasExport;

                            return (
                              <div
                                key={mod.key}
                                className={`flex flex-col justify-between gap-3 rounded-2xl border p-3.5 transition ${
                                  enabled
                                    ? 'border-[#00a884]/45 bg-[#00a884]/[0.06] shadow-2xs'
                                    : 'border-[var(--border)] bg-[var(--card)]/70 opacity-85 hover:opacity-100'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="flex items-start gap-2.5 min-w-0">
                                    <div
                                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition ${
                                        enabled
                                          ? 'bg-[#00a884] text-white shadow-xs'
                                          : 'bg-[var(--card-2)] text-[var(--fg-muted)]'
                                      }`}
                                    >
                                      <Icon className="h-4 w-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-xs font-extrabold text-[var(--fg)]">
                                        {mod.label}
                                      </p>
                                      <p className="mt-0.5 text-[10.5px] leading-snug text-[var(--fg-muted)]">
                                        {mod.description}
                                      </p>
                                    </div>
                                  </div>

                                  {/* Animated Toggle Switch */}
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={enabled}
                                    onClick={() => toggleModuleEnabled(mod, !enabled)}
                                    className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                                      enabled ? 'bg-[#00a884]' : 'bg-slate-600/70'
                                    }`}
                                    title={enabled ? 'Disable module' : 'Enable module'}
                                  >
                                    <span
                                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                                        enabled ? 'translate-x-4.5' : 'translate-x-1'
                                      }`}
                                    />
                                  </button>
                                </div>

                                {/* Segmented Read / Write (+ Import / Export for Contacts) Pills */}
                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2.5">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
                                    {enabled ? 'Permissions' : 'Disabled'}
                                  </span>

                                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => toggleModuleAccess(mod, 'read', !hasRead)}
                                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-extrabold transition ${
                                        hasRead
                                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-500'
                                          : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                                      }`}
                                    >
                                      {hasRead ? <Check className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                                      Read
                                    </button>

                                    {mod.supportsWrite ? (
                                      <button
                                        type="button"
                                        onClick={() => toggleModuleAccess(mod, 'write', !hasWrite)}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-extrabold transition ${
                                          hasWrite
                                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                                            : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                                        }`}
                                      >
                                        {hasWrite ? <Check className="h-3 w-3" /> : <PenLine className="h-3 w-3" />}
                                        Write
                                      </button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--card-2)]/60 px-2 py-1 text-[10px] font-semibold text-[var(--fg-muted)]">
                                        <Lock className="h-2.5 w-2.5" /> Read-Only
                                      </span>
                                    )}

                                    {mod.supportsImport && (
                                      <button
                                        type="button"
                                        onClick={() => toggleModuleAccess(mod, 'import', !hasImport)}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-extrabold transition ${
                                          hasImport
                                            ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                                            : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                                        }`}
                                      >
                                        {hasImport ? <Check className="h-3 w-3" /> : <Upload className="h-3 w-3" />}
                                        Import
                                      </button>
                                    )}

                                    {mod.supportsExport && (
                                      <button
                                        type="button"
                                        onClick={() => toggleModuleAccess(mod, 'export', !hasExport)}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-extrabold transition ${
                                          hasExport
                                            ? 'border-violet-500/50 bg-violet-500/15 text-violet-400'
                                            : 'border-[var(--border)] bg-[var(--card-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                                        }`}
                                      >
                                        {hasExport ? <Check className="h-3 w-3" /> : <Download className="h-3 w-3" />}
                                        Export
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Modal Footer */}
              <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-4">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="mk-card-2 rounded-xl px-4 py-2.5 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#00a884] px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#008f6f] disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {savingUser
                    ? 'Saving...'
                    : editingUser?.pendingAdminApproval
                      ? 'Approve Agent & Unlock Access'
                      : editingUser
                        ? 'Save Changes & Sync Live'
                        : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Password Reset Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card w-full max-w-sm rounded-2xl p-6">
            <h3 className="text-base font-extrabold">Reset Password: {resetTarget.fullName}</h3>
            <form onSubmit={handleResetPassword} className="mt-4 space-y-4">
              <input
                type="password"
                minLength={6}
                value={resetPasswordVal}
                onChange={(e) => setResetPasswordVal(e.target.value)}
                placeholder="New password (min 6 chars)"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#00a884] px-4 py-2 text-xs font-extrabold text-white"
                >
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Group Modal */}
      {showGroupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 sm:p-6">
            <h3 className="text-base font-extrabold">
              {editingGroup ? `Edit Group: ${editingGroup.name}` : 'Create Agent Group'}
            </h3>
            <form onSubmit={handleSaveGroup} className="mt-4 space-y-4">
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Group name (e.g. Sales Team A)"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <input
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Description (optional)"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-[var(--border)] p-3">
                <p className="text-xs font-bold text-[var(--fg-muted)]">
                  Select Agents &amp; Team Leaders (Agents can join multiple groups)
                </p>
                {users
                  .filter((u) => u.role !== 'ADMIN')
                  .map((u) => {
                    const checked = groupMembers.some((m) => m.userId === u.id);
                    return (
                      <label
                        key={u.id}
                        className="mk-card-2 flex cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-xs"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleGroupMember(u)}
                            className="h-4 w-4 accent-[#00a884]"
                          />
                          <strong>{u.fullName}</strong>
                        </span>
                        <span className="text-[10px] text-[var(--fg-muted)]">
                          {u.role.replace('_', ' ')}
                        </span>
                      </label>
                    );
                  })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {editingGroup ? (
                  <button
                    type="button"
                    onClick={() => setDeleteGroupTarget(editingGroup)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-500/15 px-3.5 py-2 text-xs font-bold text-red-400 transition hover:bg-red-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Group
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowGroupModal(false)}
                    className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-[#00a884] px-4 py-2 text-xs font-extrabold text-white"
                  >
                    Save Group
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Custom Delete Agent / Team Member Confirmation Modal */}
      <ConfirmDeleteModal
        open={Boolean(deleteUserTarget)}
        title="Are you sure?"
        subtitle="Do you want to delete this team member?"
        itemLabel={deleteUserTarget?.fullName}
        itemSubLabel={
          deleteUserTarget
            ? `${deleteUserTarget.role.replace('_', ' ')}${
                deleteUserTarget.username
                  ? ` · @${deleteUserTarget.username}`
                  : deleteUserTarget.email
                    ? ` · ${deleteUserTarget.email}`
                    : ''
              }`
            : undefined
        }
        deletedSummary={[
          'This agent/member account, CRM login access, and active sessions are permanently deleted.',
          'They will be removed from all call groups and Round-Robin routing.',
        ]}
        preservedSummary={[
          'NO chats or customer messages under this agent will EVER be deleted.',
          'Closed or 24h Closed chats move automatically to Admin.',
          'Active open chats (< 24h window) stay open for Admin and re-route to remaining online agents.',
        ]}
        confirmLabel={deletingUser ? 'Deleting...' : 'Delete Member'}
        cancelLabel="No, Cancel"
        loading={deletingUser}
        onCancel={() => !deletingUser && setDeleteUserTarget(null)}
        onConfirm={confirmDeleteUser}
      />

      {/* Custom Delete Group Confirmation Modal */}
      <ConfirmDeleteModal
        open={Boolean(deleteGroupTarget)}
        title="Are you sure? Delete this group?"
        subtitle="Only this call group will be removed."
        itemLabel={deleteGroupTarget?.name}
        deletedSummary={['Only this group and its routing grouping will be deleted.']}
        preservedSummary={[
          'Agents and Team Leaders in this group will NOT be deleted. Their accounts and chats remain safe.',
        ]}
        confirmLabel={deletingGroup ? 'Deleting...' : 'Yes, Delete'}
        cancelLabel="No"
        loading={deletingGroup}
        onCancel={() => !deletingGroup && setDeleteGroupTarget(null)}
        onConfirm={confirmDeleteGroup}
      />
    </div>
  );
}
