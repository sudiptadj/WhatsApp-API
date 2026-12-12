import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasModulePermission } from '@meadowkart/shared';
import {
  PERMISSION_KEY,
  ROLES_KEY,
  type RequestUserContext,
  type RequiredPermissionMeta,
} from '../decorators/auth.decorators';
import type { UserRole } from '@meadowkart/shared';

@Injectable()
export class AccessPolicyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: RequestUserContext }>();
    const user = req.user;
    if (!user) return true; // Public routes skip

    const allowedRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
      throw new ForbiddenException('Insufficient role privileges');
    }

    const perm = this.reflector.getAllAndOverride<RequiredPermissionMeta>(PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (perm) {
      const ok = hasModulePermission(
        user.role,
        user.permissions,
        perm.module,
        perm.access,
        Boolean(user.pendingAdminApproval),
      );
      if (!ok) {
        throw new ForbiddenException(
          `Missing ${perm.access.toUpperCase()} permission for ${perm.module}`,
        );
      }
    }

    return true;
  }
}
