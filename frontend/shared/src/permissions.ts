export type UserRole = 'ADMIN' | 'TEAM_LEADER' | 'AGENT';

export type LoginIdentifierType = 'USERNAME' | 'EMAIL';

export const PERMISSION_MODULES = [
  'dashboard',
  'inbox',
  'closed_24h',
  'broadcast_inbox',
  'quick_send',
  'message_templates',
  'quick_replies',
  'media_library',
  'notifications',
  'contacts',
  'pipelines',
  'broadcasts',
  'automations',
  'flows',
  'ai_agents',
  'session_monitor',
  'round_robin_monitor',
  'create_agent',
  'audit_logs',
  'settings',
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export type PermissionCategory =
  | 'Messaging & Inboxes'
  | 'Templates, Media & Campaigns'
  | 'CRM & Automation'
  | 'Admin & Monitoring';

export type PermissionAccess = 'read' | 'write' | 'import' | 'export';

export interface ModulePermission {
  read: boolean;
  write: boolean;
  import?: boolean;
  export?: boolean;
}

export type PermissionMatrix = Partial<Record<PermissionModule, ModulePermission>>;

export interface PermissionModuleMeta {
  key: PermissionModule;
  label: string;
  description: string;
  category: PermissionCategory;
  supportsWrite: boolean;
  supportsImport?: boolean;
  supportsExport?: boolean;
}

export const PERMISSION_MODULE_META: ReadonlyArray<PermissionModuleMeta> = [
  {
    key: 'inbox',
    label: 'Primary Inbox',
    description: 'View active chats, send replies/media, transfer & close conversations (Delete stays Admin-only)',
    category: 'Messaging & Inboxes',
    supportsWrite: true,
  },
  {
    key: 'closed_24h',
    label: '24h Closed Messages',
    description: 'View 24h expired closed chats & send approved templates (Agents: max 30 days, TL: max 60 days, Admin: unlimited)',
    category: 'Messaging & Inboxes',
    supportsWrite: true,
  },
  {
    key: 'broadcast_inbox',
    label: 'Broadcast Inbox',
    description: 'Inspect isolated mass-broadcast threads before reply & promote chats to Primary Inbox',
    category: 'Messaging & Inboxes',
    supportsWrite: true,
  },
  {
    key: 'quick_send',
    label: 'Quick Single Send',
    description: 'Compose & send 1:1 freeform messages, media attachments, interactive buttons, or Meta templates',
    category: 'Messaging & Inboxes',
    supportsWrite: true,
  },
  {
    key: 'notifications',
    label: 'Notifications',
    description: 'View incoming chat assignment alerts and mark notifications as read',
    category: 'Messaging & Inboxes',
    supportsWrite: true,
  },
  {
    key: 'message_templates',
    label: 'WhatsApp Message Templates',
    description: 'View Meta approval status by date, sync statuses, and submit new Meta templates (Delete stays Admin-only)',
    category: 'Templates, Media & Campaigns',
    supportsWrite: true,
  },
  {
    key: 'quick_replies',
    label: 'Saved Quick Replies',
    description: 'Use /shortcut canned responses in Inbox (Read) and create new Quick Reply templates (Write; Delete stays Admin-only)',
    category: 'Templates, Media & Campaigns',
    supportsWrite: true,
  },
  {
    key: 'media_library',
    label: 'Media Library & File Manager',
    description: 'Browse & pick shared library assets (Read) and upload new images, PDFs, videos & audio (Write; Delete stays Admin-only)',
    category: 'Templates, Media & Campaigns',
    supportsWrite: true,
  },
  {
    key: 'broadcasts',
    label: 'Broadcast Campaigns',
    description: 'View campaign analytics, audience filters, and launch or schedule bulk WhatsApp broadcasts',
    category: 'Templates, Media & Campaigns',
    supportsWrite: true,
  },
  {
    key: 'contacts',
    label: 'Contacts & Tags',
    description: 'View, create, and edit contacts (Admin can also grant Import/Export CSV; Delete stays Admin-only)',
    category: 'CRM & Automation',
    supportsWrite: true,
    supportsImport: true,
    supportsExport: true,
  },
  {
    key: 'pipelines',
    label: 'Sales Pipelines',
    description: 'Kanban deal board, stages, and deal value management',
    category: 'CRM & Automation',
    supportsWrite: true,
  },
  {
    key: 'automations',
    label: 'Automations',
    description: 'No-code trigger/action automation builder and execution logs',
    category: 'CRM & Automation',
    supportsWrite: true,
  },
  {
    key: 'flows',
    label: 'Visual Flows',
    description: 'Node-graph WhatsApp interactive flow builder and run logs',
    category: 'CRM & Automation',
    supportsWrite: true,
  },
  {
    key: 'ai_agents',
    label: 'AI Reply Assistant',
    description: 'AI playground, BYO provider setup, knowledge base, and usage stats',
    category: 'CRM & Automation',
    supportsWrite: true,
  },
  {
    key: 'dashboard',
    label: 'Dashboard Overview',
    description: 'KPI cards, message volume charts, team presence, and activity widgets',
    category: 'Admin & Monitoring',
    supportsWrite: false,
  },
  {
    key: 'session_monitor',
    label: 'Agent Session Monitor',
    description: 'Live agent sessions, browser/OS info, Browser Closed & Force Logout controls',
    category: 'Admin & Monitoring',
    supportsWrite: true,
  },
  {
    key: 'round_robin_monitor',
    label: 'Round-Robin Monitor',
    description: 'Queue status, Needs Attention alerts, and manual chat reassignment',
    category: 'Admin & Monitoring',
    supportsWrite: true,
  },
  {
    key: 'create_agent',
    label: 'Create Agent',
    description: 'Create basic Agent accounts (Name, Username/Email & Password only; Primary Inbox only until Admin approves)',
    category: 'Admin & Monitoring',
    supportsWrite: true,
  },
  {
    key: 'audit_logs',
    label: 'Audit Logs',
    description: 'Detailed system activity trail across all users, templates, media & modules',
    category: 'Admin & Monitoring',
    supportsWrite: false,
  },
  {
    key: 'settings',
    label: 'Workspace Settings',
    description: 'WhatsApp Cloud API config, Meta app credentials, custom fields, and API keys',
    category: 'Admin & Monitoring',
    supportsWrite: true,
  },
];

export const INBOX_ONLY_PERMISSIONS: PermissionMatrix = {
  dashboard: { read: true, write: false },
  inbox: { read: true, write: false },
};

export const DEFAULT_AGENT_PERMISSIONS: PermissionMatrix = {
  dashboard: { read: true, write: false },
  inbox: { read: true, write: true },
  quick_replies: { read: true, write: true },
  media_library: { read: true, write: true },
  notifications: { read: true, write: true },
  contacts: { read: true, write: true },
  pipelines: { read: true, write: true },
};

export const DEFAULT_TEAM_LEADER_PERMISSIONS: PermissionMatrix = {
  dashboard: { read: true, write: false },
  inbox: { read: true, write: true },
  closed_24h: { read: true, write: true },
  broadcast_inbox: { read: true, write: true },
  quick_send: { read: true, write: true },
  message_templates: { read: true, write: true },
  quick_replies: { read: true, write: true },
  media_library: { read: true, write: true },
  broadcasts: { read: true, write: true },
  notifications: { read: true, write: true },
  contacts: { read: true, write: true },
  pipelines: { read: true, write: true },
  session_monitor: { read: true, write: false },
  round_robin_monitor: { read: true, write: true },
};

export function normalizePermissions(input: unknown): PermissionMatrix {
  if (!input || typeof input !== 'object') return {};
  const record = input as Record<string, unknown>;
  const out: PermissionMatrix = {};
  for (const mod of PERMISSION_MODULES) {
    const val = record[mod];
    if (val && typeof val === 'object') {
      const p = val as { read?: unknown; write?: unknown; import?: unknown; export?: unknown };
      const write = Boolean(p.write);
      const importOk = mod === 'contacts' && Boolean(p.import);
      const exportOk = mod === 'contacts' && Boolean(p.export);
      // Write / Import / Export always imply Read so a user can open the module
      const read = Boolean(p.read) || write || importOk || exportOk;
      if (read || write || importOk || exportOk) {
        out[mod] = {
          read,
          write,
          ...(mod === 'contacts' && (p.import !== undefined || importOk) ? { import: importOk } : {}),
          ...(mod === 'contacts' && (p.export !== undefined || exportOk) ? { export: exportOk } : {}),
        };
      }
    }
  }
  return out;
}

export function hasModulePermission(
  role: UserRole,
  permissions: PermissionMatrix | null | undefined,
  module: PermissionModule,
  access: PermissionAccess,
  pendingAdminApproval = false,
): boolean {
  if (role === 'ADMIN') return true;
  if (pendingAdminApproval) {
    if (access !== 'read') return false;
    return module === 'dashboard' || module === 'inbox';
  }
  const entry = permissions?.[module];
  if (!entry) return false;
  if (access === 'import') return Boolean(entry.import);
  if (access === 'export') return Boolean(entry.export);
  return access === 'write'
    ? Boolean(entry.write)
    : Boolean(entry.read || entry.write || entry.import || entry.export);
}
