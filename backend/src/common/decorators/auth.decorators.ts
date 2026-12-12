import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionAccess, PermissionModule, UserRole } from '@meadowkart/shared';

export interface RequestUserContext {
  userId: string;
  accountId: string;
  sessionId: string;
  role: UserRole;
  fullName: string;
  identifier: string;
  permissions: Record<string, { read: boolean; write: boolean; import?: boolean; export?: boolean }>;
  pendingAdminApproval?: boolean;
  ipAddress: string;
  browser: string;
  os: string;
  deviceType: string;
  impersonatingFromAdmin?: { userId: string; fullName: string; identifier: string } | null;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestUserContext => {
    const req = ctx.switchToHttp().getRequest();
    return req.user;
  },
);

export const ROLES_KEY = 'meadowkart_roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const PERMISSION_KEY = 'meadowkart_permission';
export interface RequiredPermissionMeta {
  module: PermissionModule;
  access: PermissionAccess;
}
export const RequirePermission = (module: PermissionModule, access: PermissionAccess) =>
  SetMetadata(PERMISSION_KEY, { module, access } satisfies RequiredPermissionMeta);

export const PUBLIC_KEY = 'meadowkart_public';
export const Public = () => SetMetadata(PUBLIC_KEY, true);
