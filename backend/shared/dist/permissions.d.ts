export type UserRole = 'ADMIN' | 'TEAM_LEADER' | 'AGENT';
export type LoginIdentifierType = 'USERNAME' | 'EMAIL';
export declare const PERMISSION_MODULES: readonly ["dashboard", "inbox", "closed_24h", "broadcast_inbox", "quick_send", "message_templates", "quick_replies", "media_library", "notifications", "contacts", "pipelines", "broadcasts", "automations", "flows", "ai_agents", "session_monitor", "round_robin_monitor", "create_agent", "audit_logs", "settings"];
export type PermissionModule = (typeof PERMISSION_MODULES)[number];
export type PermissionCategory = 'Messaging & Inboxes' | 'Templates, Media & Campaigns' | 'CRM & Automation' | 'Admin & Monitoring';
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
export declare const PERMISSION_MODULE_META: ReadonlyArray<PermissionModuleMeta>;
export declare const INBOX_ONLY_PERMISSIONS: PermissionMatrix;
export declare const DEFAULT_AGENT_PERMISSIONS: PermissionMatrix;
export declare const DEFAULT_TEAM_LEADER_PERMISSIONS: PermissionMatrix;
export declare function normalizePermissions(input: unknown): PermissionMatrix;
export declare function hasModulePermission(role: UserRole, permissions: PermissionMatrix | null | undefined, module: PermissionModule, access: PermissionAccess, pendingAdminApproval?: boolean): boolean;
