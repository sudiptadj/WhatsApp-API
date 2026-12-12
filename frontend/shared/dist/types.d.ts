import type { LoginIdentifierType, PermissionMatrix, UserRole } from './permissions';
export type LogoutReason = 'ACTIVE' | 'MANUAL_LOGOUT' | 'AUTO_LOGOUT_IDLE' | 'AUTO_LOGOUT_FIXED' | 'BROWSER_CLOSED' | 'FORCE_LOGOUT' | 'SECOND_LOGIN_ATTEMPT';
export type ConversationStatus = 'open' | 'pending' | 'closed';
export type MessageSenderType = 'customer' | 'agent' | 'team_leader' | 'bot';
export type MessageContentType = 'text' | 'image' | 'document' | 'audio' | 'video' | 'location' | 'template' | 'interactive';
export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
export type ThemeMode = 'dark' | 'light';
export type BrandTheme = 'meadow' | 'emerald' | 'cobalt' | 'violet' | 'amber';
export interface AuthUserDTO {
    id: string;
    accountId: string;
    accountName: string;
    fullName: string;
    identifierType: LoginIdentifierType;
    username: string | null;
    email: string | null;
    avatarUrl: string | null;
    role: UserRole;
    permissions: PermissionMatrix;
    maxDevices: number;
    roundRobinEnabled: boolean;
    notificationToneKey?: string;
    appearanceMode?: ThemeMode;
    appearanceTheme?: BrandTheme;
    pendingAdminApproval?: boolean;
    impersonatedByAdmin?: {
        id: string;
        fullName: string;
    } | null;
    isActive: boolean;
    defaultCurrency: string;
}
export interface SessionInfoDTO {
    id: string;
    userId: string;
    loginAt: string;
    lastActivityAt: string;
    fixedLogoutAt: string | null;
    logoutAt: string | null;
    logoutReason: LogoutReason;
    browser: string;
    os: string;
    deviceType: string;
    ipAddress: string;
    isActive: boolean;
    onlineDurationSeconds: number;
}
export interface AccountPolicyDTO {
    idleTimeoutMinutes: number;
    fixedLogoutMinutes: number | null;
    numberMaskingEnabled: boolean;
    maxActiveChatsEnabled: boolean;
    maxActiveChatsPerAgent: number;
    roundRobinTimeoutSeconds: number;
    defaultCurrency: string;
}
