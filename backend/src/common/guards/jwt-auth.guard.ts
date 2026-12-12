import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { INBOX_ONLY_PERMISSIONS } from '@meadowkart/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { PUBLIC_KEY, type RequestUserContext } from '../decorators/auth.decorators';
import { parseUserAgent } from '../utils/user-agent.util';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request & { user?: RequestUserContext }>();
    const token = this.extractToken(req);
    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    let payload: { sub: string; sid: string; aid: string; role: string; impBy?: string };
    try {
      payload = await this.jwtService.verifyAsync(token, {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired session token');
    }

    const session = await this.prisma.userSession.findUnique({
      where: { id: payload.sid },
      include: {
        user: true,
        account: true,
      },
    });

    if (!session || !session.isActive || !session.user || !session.user.isActive) {
      throw new UnauthorizedException('Session has ended');
    }

    const now = new Date();
    // Enforce Fixed-Time Auto-Logout from login timestamp
    if (session.fixedLogoutAt && now >= session.fixedLogoutAt) {
      await this.prisma.userSession.update({
        where: { id: session.id },
        data: { isActive: false, logoutAt: now, logoutReason: 'AUTO_LOGOUT_FIXED' },
      });
      throw new UnauthorizedException('Session expired (fixed duration)');
    }

    // Enforce Inactivity Auto-Logout
    const idleMs = (session.account.idleTimeoutMinutes || 60) * 60_000;
    if (now.getTime() - session.lastActivityAt.getTime() >= idleMs) {
      await this.prisma.userSession.update({
        where: { id: session.id },
        data: { isActive: false, logoutAt: now, logoutReason: 'AUTO_LOGOUT_IDLE' },
      });
      throw new UnauthorizedException('Session expired (inactivity)');
    }

    const ua = parseUserAgent(req.headers['user-agent']);
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      'unknown';

    let effectiveUser = session.user;
    let impersonatingFromAdmin: RequestUserContext['impersonatingFromAdmin'] = null;

    if (payload.impBy) {
      if (session.userId !== payload.impBy || session.user.role !== 'ADMIN') {
        throw new UnauthorizedException('Invalid admin portal switch session');
      }
      const targetUser = await this.prisma.user.findUnique({
        where: { id: payload.sub },
      });
      if (!targetUser || !targetUser.isActive || targetUser.accountId !== session.accountId) {
        throw new UnauthorizedException('Switched user account is no longer available');
      }
      effectiveUser = targetUser;
      impersonatingFromAdmin = {
        userId: session.user.id,
        fullName: session.user.fullName,
        identifier: session.user.username || session.user.email || session.user.id,
      };
    }

    const isPendingAdminApproval =
      effectiveUser.role !== 'ADMIN' && Boolean(effectiveUser.pendingAdminApproval);
    const effectivePerms = isPendingAdminApproval
      ? INBOX_ONLY_PERMISSIONS
      : ((effectiveUser.permissions as Record<string, { read: boolean; write: boolean }>) ?? {});

    req.user = {
      userId: effectiveUser.id,
      accountId: session.accountId,
      sessionId: session.id,
      role: effectiveUser.role,
      fullName: effectiveUser.fullName,
      identifier: effectiveUser.username || effectiveUser.email || effectiveUser.id,
      permissions: effectivePerms as Record<string, { read: boolean; write: boolean }>,
      pendingAdminApproval: isPendingAdminApproval,
      ipAddress: ip,
      browser: ua.browser,
      os: ua.os,
      deviceType: ua.deviceType,
      impersonatingFromAdmin,
    };

    return true;
  }

  private extractToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    const cookieToken = req.cookies?.['mk_access_token'];
    if (typeof cookieToken === 'string' && cookieToken.length > 0) {
      return cookieToken;
    }
    return null;
  }
}
