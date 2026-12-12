import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { LoginAuditEventType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { verifyPassword, hashPassword } from '../../common/crypto/password.util';
import { parseUserAgent } from '../../common/utils/user-agent.util';
import { SessionsService } from '../sessions/sessions.service';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';
import type { RequestUserContext } from '../../common/decorators/auth.decorators';
import { INBOX_ONLY_PERMISSIONS, normalizePermissions } from '@meadowkart/shared';

const PASSWORD_EXPIRY_MS = 15 * 24 * 60 * 60 * 1000; // 15 days (360 hours)
const TEMP_SUSPENSION_MS = 10 * 60 * 1000; // 10 minutes
const PASSWORD_HISTORY_LIMIT = 3;

const ERR_INVALID_CREDENTIALS =
  'Invalid credentials. Please check your username and password and try again.';
const ERR_TIER1_SUSPENDED =
  'Too many failed login attempts. Your account has been temporarily suspended for 10 minutes.';
const ERR_PERM_SUSPENDED =
  'Your account has been permanently suspended due to multiple failed login attempts. Please contact your Team Leader or Admin to reset your account.';
const MSG_PASSWORD_EXPIRED =
  'Your password has expired. Please create a new password to continue.';
const ERR_PASSWORD_REUSED =
  'This password was used recently. For security reasons, please create a new password.';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly sessionsService: SessionsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private async recordLoginAudit(params: {
    accountId: string;
    userId: string;
    ipAddress: string;
    deviceInfo: string;
    eventType: LoginAuditEventType;
    actorUserId?: string;
    details?: string;
  }) {
    await this.prisma.loginAuditLog.create({
      data: {
        accountId: params.accountId,
        userId: params.userId,
        ipAddress: params.ipAddress,
        deviceInfo: params.deviceInfo,
        eventType: params.eventType,
        actorUserId: params.actorUserId ?? null,
        details: params.details ?? null,
      },
    });
  }

  private async ensurePasswordHistoryAndValidate(
    user: { id: string; role: string; passwordHash: string },
    newPassword: string,
  ): Promise<string> {
    if (user.role !== 'ADMIN') {
      const recent = await this.prisma.passwordHistory.findMany({
        where: { userId: user.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: PASSWORD_HISTORY_LIMIT,
      });

      const hashesToCheck =
        recent.length > 0 ? recent.map((h) => h.passwordHash) : [user.passwordHash];

      for (const oldHash of hashesToCheck) {
        if (verifyPassword(newPassword, oldHash)) {
          throw new BadRequestException(ERR_PASSWORD_REUSED);
        }
      }

      // Backfill initial current password hash if history table was empty for an older user
      if (recent.length === 0 && user.passwordHash) {
        await this.prisma.passwordHistory.create({
          data: {
            userId: user.id,
            passwordHash: user.passwordHash,
            createdAt: new Date(Date.now() - 1000),
          },
        });
      }
    }

    const newHash = hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHash,
          passwordChangedAt: new Date(),
        },
      });

      if (user.role !== 'ADMIN') {
        await tx.passwordHistory.create({
          data: { userId: user.id, passwordHash: newHash },
        });
        const allHistories = await tx.passwordHistory.findMany({
          where: { userId: user.id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        if (allHistories.length > PASSWORD_HISTORY_LIMIT) {
          const toDeleteIds = allHistories.slice(PASSWORD_HISTORY_LIMIT).map((h) => h.id);
          await tx.passwordHistory.deleteMany({ where: { id: { in: toDeleteIds } } });
        }
      }
    });

    return newHash;
  }

  private async createAuthenticatedSessionResponse(
    user: Parameters<AuthService['serializeUser']>[0] & {
      passwordHash: string;
      account: {
        idleTimeoutMinutes: number;
        fixedLogoutMinutes: number | null;
        numberMaskingEnabled: boolean;
        maxActiveChatsEnabled: boolean;
        maxActiveChatsPerAgent: number;
        roundRobinTimeoutSeconds: number;
        defaultCurrency: string;
        siteUrl: string;
        name: string;
      };
    },
    meta: { userAgent: string; ipAddress: string },
    parsedUa: ReturnType<typeof parseUserAgent>,
    now: Date,
  ) {
    const fixedLogoutAt =
      user.account.fixedLogoutMinutes && user.account.fixedLogoutMinutes > 0
        ? new Date(now.getTime() + user.account.fixedLogoutMinutes * 60_000)
        : null;

    // Enforce concurrent device limit (default 1, configurable 1..5 by Admin)
    const activeSessions = await this.prisma.userSession.findMany({
      where: { userId: user.id, isActive: true },
      orderBy: { loginAt: 'asc' },
    });

    const limit = Math.min(Math.max(user.maxDevices || 1, 1), 5);
    let evictedCount = 0;
    const evictedSessions: Array<{ id: string; browser: string; os: string; ipAddress: string }> =
      [];

    const newSession = await this.prisma.userSession.create({
      data: {
        userId: user.id,
        accountId: user.accountId,
        deviceType: parsedUa.deviceType,
        browser: parsedUa.browser,
        os: parsedUa.os,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent.slice(0, 500),
        loginAt: now,
        lastActivityAt: now,
        fixedLogoutAt,
        logoutReason: 'ACTIVE',
        isActive: true,
      },
    });

    if (activeSessions.length >= limit) {
      const toEvictCount = activeSessions.length - limit + 1;
      const toEvict = activeSessions.slice(0, toEvictCount);
      for (const old of toEvict) {
        await this.sessionsService.terminateSession(old.id, 'SECOND_LOGIN_ATTEMPT', {
          evictedBySessionId: newSession.id,
          actorUserId: user.id,
          actorUsername: user.username ?? user.email ?? user.id,
          actorRole: user.role,
        });
        evictedCount += 1;
        evictedSessions.push({
          id: old.id,
          browser: old.browser,
          os: old.os,
          ipAddress: old.ipAddress,
        });
      }
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        sid: newSession.id,
        aid: user.accountId,
        role: user.role,
      },
      {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
        expiresIn: '24h',
      },
    );

    const deviceInfo = `${parsedUa.browser} · ${parsedUa.os} (${parsedUa.deviceType})`;
    await Promise.all([
      this.recordLoginAudit({
        accountId: user.accountId,
        userId: user.id,
        ipAddress: meta.ipAddress,
        deviceInfo,
        eventType: 'LOGIN_SUCCESS',
      }),
      this.audit.log({
        accountId: user.accountId,
        actorUserId: user.id,
        actorUsername: user.username ?? user.email ?? user.id,
        actorRole: user.role,
        action: evictedCount > 0 ? 'USER_LOGIN_SECOND_DEVICE' : 'USER_LOGIN',
        category: 'SESSION',
        targetType: 'UserSession',
        targetId: newSession.id,
        metadata: {
          secondLoginAttempt: evictedCount > 0,
          evictedSessions,
          browser: parsedUa.browser,
          os: parsedUa.os,
          deviceType: parsedUa.deviceType,
          ipAddress: meta.ipAddress,
        },
        ipAddress: meta.ipAddress,
        browser: parsedUa.browser,
        os: parsedUa.os,
        deviceType: parsedUa.deviceType,
        sessionId: newSession.id,
      }),
    ]);

    // Notify Admin Live Session Monitor (no popup notification, just live dashboard update)
    this.realtime.emitToAccount(user.accountId, 'session:updated', {
      sessionId: newSession.id,
      userId: user.id,
      isActive: true,
      secondLoginAttempt: evictedCount > 0,
    });

    return {
      accessToken,
      user: this.serializeUser(user),
      session: {
        id: newSession.id,
        loginAt: newSession.loginAt.toISOString(),
        lastActivityAt: newSession.lastActivityAt.toISOString(),
        fixedLogoutAt: newSession.fixedLogoutAt?.toISOString() ?? null,
        browser: newSession.browser,
        os: newSession.os,
        deviceType: newSession.deviceType,
        ipAddress: newSession.ipAddress,
      },
      policy: this.serializePolicy(user.account),
    };
  }

  async login(
    identifierRaw: string,
    password: string,
    meta: { userAgent: string; ipAddress: string },
  ) {
    const identifier = identifierRaw.trim();
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { username: { equals: identifier, mode: 'insensitive' } },
          { email: { equals: identifier, mode: 'insensitive' } },
        ],
      },
      include: { account: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException(ERR_INVALID_CREDENTIALS);
    }

    const parsedUa = parseUserAgent(meta.userAgent);
    const deviceInfo = `${parsedUa.browser} · ${parsedUa.os} (${parsedUa.deviceType})`;
    const now = new Date();
    const isExemptAdmin = user.role === 'ADMIN';

    // Check suspension status for TL / Agent before checking password
    if (!isExemptAdmin) {
      if (user.accountStatus === 'Perm_Suspended') {
        throw new ForbiddenException(ERR_PERM_SUSPENDED);
      }
      if (user.accountStatus === 'Temp_Suspended') {
        if (user.suspendedUntil && now <= user.suspendedUntil) {
          const remainingMins = Math.max(
            1,
            Math.ceil((user.suspendedUntil.getTime() - now.getTime()) / 60_000),
          );
          throw new ForbiddenException(
            `Your account is temporarily suspended. Please try again after ${remainingMins} minutes.`,
          );
        }
      }
    }

    const passwordValid = verifyPassword(password, user.passwordHash);
    if (!passwordValid) {
      await this.recordLoginAudit({
        accountId: user.accountId,
        userId: user.id,
        ipAddress: meta.ipAddress,
        deviceInfo,
        eventType: 'FAILED_PASSWORD',
      });

      if (isExemptAdmin) {
        throw new UnauthorizedException(ERR_INVALID_CREDENTIALS);
      }

      const nextFailed = user.failedAttemptsCount + 1;

      if (user.lockoutTier === 0) {
        if (nextFailed >= 3) {
          const suspendedUntil = new Date(now.getTime() + TEMP_SUSPENSION_MS);
          await this.prisma.user.update({
            where: { id: user.id },
            data: {
              accountStatus: 'Temp_Suspended',
              suspendedUntil,
              lockoutTier: 1,
              failedAttemptsCount: 0,
            },
          });
          await this.recordLoginAudit({
            accountId: user.accountId,
            userId: user.id,
            ipAddress: meta.ipAddress,
            deviceInfo,
            eventType: 'TEMP_SUSPENDED',
            details: '3 consecutive failed password attempts (10-minute temporary suspension)',
          });
          throw new ForbiddenException(ERR_TIER1_SUSPENDED);
        }

        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            accountStatus: 'Active',
            failedAttemptsCount: nextFailed,
          },
        });
        throw new UnauthorizedException(ERR_INVALID_CREDENTIALS);
      }

      // Post-cooldown Tier 2 (lockoutTier >= 1)
      if (nextFailed >= 3) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            accountStatus: 'Perm_Suspended',
            suspendedUntil: null,
            failedAttemptsCount: 0,
          },
        });
        await this.recordLoginAudit({
          accountId: user.accountId,
          userId: user.id,
          ipAddress: meta.ipAddress,
          deviceInfo,
          eventType: 'PERM_SUSPENDED',
          details: '3 consecutive post-cooldown failed password attempts (permanent suspension)',
        });
        throw new ForbiddenException(ERR_PERM_SUSPENDED);
      }

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          accountStatus: 'Active',
          suspendedUntil: null,
          failedAttemptsCount: nextFailed,
        },
      });
      throw new UnauthorizedException(ERR_INVALID_CREDENTIALS);
    }

    // Password is valid -> reset any prior failed attempts / tier
    if (
      user.failedAttemptsCount > 0 ||
      user.lockoutTier > 0 ||
      user.accountStatus !== 'Active' ||
      user.suspendedUntil !== null
    ) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedAttemptsCount: 0,
          lockoutTier: 0,
          suspendedUntil: null,
          accountStatus: 'Active',
        },
      });
    }

    // 15-day Auto-Expiration Check for TL and Agent only
    if (!isExemptAdmin) {
      const passwordAgeMs = now.getTime() - user.passwordChangedAt.getTime();
      if (passwordAgeMs > PASSWORD_EXPIRY_MS) {
        const resetToken = await this.jwtService.signAsync(
          {
            sub: user.id,
            aid: user.accountId,
            purpose: 'EXPIRED_PASSWORD_RESET',
          },
          {
            secret:
              process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
            expiresIn: '15m',
          },
        );
        return {
          requiresPasswordReset: true as const,
          message: MSG_PASSWORD_EXPIRED,
          resetToken,
          user: {
            id: user.id,
            fullName: user.fullName,
            role: user.role,
            identifier: user.username || user.email || user.id,
          },
        };
      }
    }

    return this.createAuthenticatedSessionResponse(user, meta, parsedUa, now);
  }

  async resetExpiredPassword(
    resetToken: string,
    newPassword: string,
    meta: { userAgent: string; ipAddress: string },
  ) {
    let payload: { sub: string; aid: string; purpose?: string };
    try {
      payload = await this.jwtService.verifyAsync(resetToken, {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
      });
    } catch {
      throw new UnauthorizedException(
        'Password reset session expired. Please sign in again to continue.',
      );
    }

    if (payload.purpose !== 'EXPIRED_PASSWORD_RESET') {
      throw new UnauthorizedException('Invalid password reset token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { account: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is inactive');
    }
    if (user.role !== 'ADMIN' && user.accountStatus === 'Perm_Suspended') {
      throw new ForbiddenException(ERR_PERM_SUSPENDED);
    }

    await this.ensurePasswordHistoryAndValidate(user, newPassword);

    await this.audit.log({
      accountId: user.accountId,
      actorUserId: user.id,
      actorUsername: user.username ?? user.email ?? user.id,
      actorRole: user.role,
      action: 'PASSWORD_RESET_EXPIRED',
      category: 'SECURITY',
      targetType: 'User',
      targetId: user.id,
      ipAddress: meta.ipAddress,
    });

    const refreshed = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { account: true },
    });

    const parsedUa = parseUserAgent(meta.userAgent);
    return this.createAuthenticatedSessionResponse(refreshed, meta, parsedUa, new Date());
  }

  async getMe(
    userId: string,
    sessionId: string,
    impersonatingFromAdmin?: { userId: string; fullName: string; identifier: string } | null,
  ) {
    const [user, session] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        include: { account: true },
      }),
      this.prisma.userSession.findUnique({ where: { id: sessionId } }),
    ]);

    if (!user || !session || !session.isActive) {
      throw new UnauthorizedException('Session inactive');
    }

    return {
      user: {
        ...this.serializeUser(user),
        impersonatedByAdmin: impersonatingFromAdmin
          ? { id: impersonatingFromAdmin.userId, fullName: impersonatingFromAdmin.fullName }
          : null,
      },
      session: {
        id: session.id,
        loginAt: session.loginAt.toISOString(),
        lastActivityAt: session.lastActivityAt.toISOString(),
        fixedLogoutAt: session.fixedLogoutAt?.toISOString() ?? null,
        browser: session.browser,
        os: session.os,
        deviceType: session.deviceType,
        ipAddress: session.ipAddress,
      },
      policy: this.serializePolicy(user.account),
    };
  }

  async switchToUserPortal(caller: RequestUserContext, targetUserId: string) {
    if (caller.role !== 'ADMIN' || caller.impersonatingFromAdmin) {
      throw new ForbiddenException('Only signed-in Admin accounts can switch into user portals');
    }
    if (targetUserId === caller.userId) {
      throw new BadRequestException('You are already viewing the Admin portal');
    }

    const [targetUser, adminSession] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: targetUserId },
        include: { account: true },
      }),
      this.prisma.userSession.findUnique({ where: { id: caller.sessionId } }),
    ]);

    if (!targetUser || targetUser.accountId !== caller.accountId) {
      throw new BadRequestException('Target team member not found');
    }
    if (!targetUser.isActive) {
      throw new BadRequestException('Target team member account is inactive');
    }
    if (targetUser.role === 'ADMIN') {
      throw new BadRequestException('Portal switch is available for Agent and Team Leader accounts');
    }
    if (!adminSession || !adminSession.isActive) {
      throw new UnauthorizedException('Admin session is inactive');
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: targetUser.id,
        sid: adminSession.id,
        aid: caller.accountId,
        role: targetUser.role,
        impBy: caller.userId,
      },
      {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
        expiresIn: '24h',
      },
    );

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: 'ADMIN',
      action: 'ADMIN_SWITCHED_TO_USER_PORTAL',
      category: 'ADMIN',
      targetType: 'User',
      targetId: targetUser.id,
      metadata: {
        targetFullName: targetUser.fullName,
        targetRole: targetUser.role,
        targetUsername: targetUser.username ?? targetUser.email,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return {
      accessToken,
      user: {
        ...this.serializeUser(targetUser),
        impersonatedByAdmin: { id: caller.userId, fullName: caller.fullName },
      },
      session: {
        id: adminSession.id,
        loginAt: adminSession.loginAt.toISOString(),
        lastActivityAt: adminSession.lastActivityAt.toISOString(),
        fixedLogoutAt: adminSession.fixedLogoutAt?.toISOString() ?? null,
        browser: adminSession.browser,
        os: adminSession.os,
        deviceType: adminSession.deviceType,
        ipAddress: adminSession.ipAddress,
      },
      policy: this.serializePolicy(targetUser.account),
    };
  }

  async exitUserPortal(caller: RequestUserContext) {
    if (!caller.impersonatingFromAdmin) {
      throw new BadRequestException('Not currently inside a switched user portal');
    }

    const [adminUser, adminSession] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: caller.impersonatingFromAdmin.userId },
        include: { account: true },
      }),
      this.prisma.userSession.findUnique({ where: { id: caller.sessionId } }),
    ]);

    if (!adminUser || !adminUser.isActive || adminUser.role !== 'ADMIN') {
      throw new UnauthorizedException('Original Admin account is unavailable');
    }
    if (!adminSession || !adminSession.isActive) {
      throw new UnauthorizedException('Admin session is inactive');
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: adminUser.id,
        sid: adminSession.id,
        aid: adminUser.accountId,
        role: adminUser.role,
      },
      {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
        expiresIn: '24h',
      },
    );

    await this.audit.log({
      accountId: adminUser.accountId,
      actorUserId: adminUser.id,
      actorUsername: adminUser.username ?? adminUser.email ?? adminUser.id,
      actorRole: 'ADMIN',
      action: 'ADMIN_EXITED_USER_PORTAL',
      category: 'ADMIN',
      targetType: 'User',
      targetId: caller.userId,
      metadata: {
        exitedUserFullName: caller.fullName,
        exitedUserRole: caller.role,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: adminSession.id,
    });

    return {
      ok: true,
      returnedToAdmin: true,
      accessToken,
      user: {
        ...this.serializeUser(adminUser),
        impersonatedByAdmin: null,
      },
      session: {
        id: adminSession.id,
        loginAt: adminSession.loginAt.toISOString(),
        lastActivityAt: adminSession.lastActivityAt.toISOString(),
        fixedLogoutAt: adminSession.fixedLogoutAt?.toISOString() ?? null,
        browser: adminSession.browser,
        os: adminSession.os,
        deviceType: adminSession.deviceType,
        ipAddress: adminSession.ipAddress,
      },
      policy: this.serializePolicy(adminUser.account),
    };
  }

  async changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    meta: { sessionId: string; ipAddress: string; browser: string; os: string; deviceType: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');
    if (user.role !== 'ADMIN' && user.pendingAdminApproval) {
      throw new ForbiddenException('Account is waiting for Admin approval (read-only mode)');
    }

    if (!verifyPassword(currentPassword, user.passwordHash)) {
      throw new BadRequestException('Current password is incorrect');
    }

    await this.ensurePasswordHistoryAndValidate(user, newPassword);

    await this.audit.log({
      accountId: user.accountId,
      actorUserId: user.id,
      actorUsername: user.username ?? user.email ?? user.id,
      actorRole: user.role,
      action: 'PASSWORD_CHANGED_SELF',
      category: 'SECURITY',
      targetType: 'User',
      targetId: user.id,
      ipAddress: meta.ipAddress,
      browser: meta.browser,
      os: meta.os,
      deviceType: meta.deviceType,
      sessionId: meta.sessionId,
    });

    return { ok: true };
  }

  async updateOwnAppearance(
    userId: string,
    input: { mode?: 'dark' | 'light'; theme?: 'meadow' | 'emerald' | 'cobalt' | 'violet' | 'amber' },
  ) {
    const data: Record<string, string> = {};
    if (input.mode === 'dark' || input.mode === 'light') {
      data.appearanceMode = input.mode;
    }
    if (
      input.theme === 'meadow' ||
      input.theme === 'emerald' ||
      input.theme === 'cobalt' ||
      input.theme === 'violet' ||
      input.theme === 'amber'
    ) {
      data.appearanceTheme = input.theme;
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('mode or theme is required');
    }

    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, pendingAdminApproval: true },
    });
    if (actor && actor.role !== 'ADMIN' && actor.pendingAdminApproval) {
      throw new ForbiddenException('Account is waiting for Admin approval (read-only mode)');
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data,
      select: { appearanceMode: true, appearanceTheme: true },
    });

    const mode = updated.appearanceMode === 'light' ? 'light' : 'dark';
    const validThemes = ['meadow', 'emerald', 'cobalt', 'violet', 'amber'] as const;
    const theme = validThemes.includes(updated.appearanceTheme as (typeof validThemes)[number])
      ? (updated.appearanceTheme as (typeof validThemes)[number])
      : 'meadow';

    this.realtime.emitToUser(userId, 'appearance:updated', { mode, theme });
    return { ok: true, mode, theme };
  }

  serializeUser(user: {
    id: string;
    accountId: string;
    fullName: string;
    identifierType: string;
    username: string | null;
    email: string | null;
    avatarUrl: string | null;
    role: string;
    permissions: unknown;
    maxDevices: number;
    roundRobinEnabled: boolean;
    notificationToneKey?: string;
    appearanceMode?: string;
    appearanceTheme?: string;
    pendingAdminApproval?: boolean;
    isActive: boolean;
    account?: { name: string; defaultCurrency: string };
  }) {
    const validThemes = ['meadow', 'emerald', 'cobalt', 'violet', 'amber'] as const;
    const appearanceTheme = validThemes.includes(
      user.appearanceTheme as (typeof validThemes)[number],
    )
      ? (user.appearanceTheme as (typeof validThemes)[number])
      : 'meadow';
    const pendingAdminApproval = user.role !== 'ADMIN' && Boolean(user.pendingAdminApproval);
    return {
      id: user.id,
      accountId: user.accountId,
      accountName: user.account?.name ?? 'MeadowKart',
      fullName: user.fullName,
      identifierType: user.identifierType,
      username: user.username,
      email: user.email,
      avatarUrl: user.avatarUrl,
      role: user.role,
      permissions: pendingAdminApproval
        ? INBOX_ONLY_PERMISSIONS
        : normalizePermissions(user.permissions),
      maxDevices: user.maxDevices,
      roundRobinEnabled: user.roundRobinEnabled,
      notificationToneKey: user.notificationToneKey ?? 'builtin:chime',
      appearanceMode: user.appearanceMode === 'light' ? ('light' as const) : ('dark' as const),
      appearanceTheme,
      pendingAdminApproval,
      isActive: user.isActive,
      defaultCurrency: user.account?.defaultCurrency ?? 'INR',
    };
  }

  serializePolicy(account: {
    idleTimeoutMinutes: number;
    fixedLogoutMinutes: number | null;
    numberMaskingEnabled: boolean;
    maxActiveChatsEnabled: boolean;
    maxActiveChatsPerAgent: number;
    roundRobinTimeoutSeconds: number;
    defaultCurrency: string;
    siteUrl: string;
    name: string;
  }) {
    return {
      name: account.name,
      siteUrl: account.siteUrl,
      idleTimeoutMinutes: account.idleTimeoutMinutes,
      fixedLogoutMinutes: account.fixedLogoutMinutes,
      numberMaskingEnabled: account.numberMaskingEnabled,
      maxActiveChatsEnabled: account.maxActiveChatsEnabled,
      maxActiveChatsPerAgent: account.maxActiveChatsPerAgent,
      roundRobinTimeoutSeconds: account.roundRobinTimeoutSeconds,
      defaultCurrency: account.defaultCurrency,
    };
  }
}
