import { Injectable, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { LogoutReason } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';
import { EventBusService } from '../../common/events/events.module';

@Injectable()
export class SessionsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly events: EventBusService,
  ) {}

  onModuleInit() {
    this.events.on<{ sessionId: string }>('session.browser_closed_candidate', async ({ sessionId }) => {
      if (this.realtime.hasActiveSocketForSession(sessionId)) return;
      await this.terminateSession(sessionId, 'BROWSER_CLOSED');
    });
  }

  async terminateSession(
    sessionId: string,
    reason: Exclude<LogoutReason, 'ACTIVE'>,
    opts?: { evictedBySessionId?: string; actorUserId?: string; actorUsername?: string; actorRole?: string },
  ) {
    const session = await this.prisma.userSession.findUnique({
      where: { id: sessionId },
      include: { user: true },
    });
    if (!session || !session.isActive) return null;

    const now = new Date();
    const updated = await this.prisma.userSession.update({
      where: { id: sessionId },
      data: {
        isActive: false,
        logoutAt: now,
        logoutReason: reason,
        evictedBySessionId: opts?.evictedBySessionId ?? null,
      },
    });

    const isSilent = reason === 'AUTO_LOGOUT_IDLE' || reason === 'AUTO_LOGOUT_FIXED';
    this.realtime.emitToSession(sessionId, 'session:terminated', {
      sessionId,
      reason,
      silent: isSilent,
    });

    // Notify Admin Live Session Monitor
    this.realtime.emitToAccount(session.accountId, 'session:updated', {
      sessionId,
      userId: session.userId,
      reason,
      isActive: false,
    });

    const actionMap: Record<string, string> = {
      MANUAL_LOGOUT: 'USER_MANUAL_LOGOUT',
      AUTO_LOGOUT_IDLE: 'USER_AUTO_LOGOUT_IDLE',
      AUTO_LOGOUT_FIXED: 'USER_AUTO_LOGOUT_FIXED',
      BROWSER_CLOSED: 'USER_BROWSER_CLOSED',
      FORCE_LOGOUT: 'ADMIN_FORCE_LOGOUT',
      SECOND_LOGIN_ATTEMPT: 'SECOND_LOGIN_ATTEMPT_EVICTED',
    };

    await this.audit.log({
      accountId: session.accountId,
      actorUserId: opts?.actorUserId ?? session.userId,
      actorUsername: opts?.actorUsername ?? session.user.username ?? session.user.email ?? session.user.id,
      actorRole: opts?.actorRole ?? session.user.role,
      action: actionMap[reason] ?? reason,
      category: 'SESSION',
      targetType: 'UserSession',
      targetId: session.id,
      metadata: {
        targetUserId: session.userId,
        targetUsername: session.user.username ?? session.user.email,
        reason,
        browser: session.browser,
        os: session.os,
        deviceType: session.deviceType,
        ipAddress: session.ipAddress,
        onlineSeconds: Math.max(0, Math.round((now.getTime() - session.loginAt.getTime()) / 1000)),
      },
      ipAddress: session.ipAddress,
      browser: session.browser,
      os: session.os,
      deviceType: session.deviceType,
      sessionId: session.id,
    });

    // Check if this user still has any active sessions left; if none, trigger offline failover
    const remaining = await this.prisma.userSession.count({
      where: { userId: session.userId, isActive: true },
    });
    if (remaining === 0) {
      this.events.emit('agent.offline', {
        userId: session.userId,
        accountId: session.accountId,
        reason,
      });
    }

    return updated;
  }

  async touchActivity(sessionId: string) {
    const session = await this.prisma.userSession.findUnique({
      where: { id: sessionId },
      include: { account: true },
    });
    if (!session || !session.isActive) {
      return { active: false };
    }
    const now = new Date();
    if (session.fixedLogoutAt && now >= session.fixedLogoutAt) {
      await this.terminateSession(sessionId, 'AUTO_LOGOUT_FIXED');
      return { active: false, reason: 'AUTO_LOGOUT_FIXED' };
    }
    const updated = await this.prisma.userSession.update({
      where: { id: sessionId },
      data: { lastActivityAt: now },
    });
    return {
      active: true,
      lastActivityAt: updated.lastActivityAt.toISOString(),
      fixedLogoutAt: updated.fixedLogoutAt?.toISOString() ?? null,
      idleTimeoutMinutes: session.account.idleTimeoutMinutes,
    };
  }

  /** Every 10s, sweep sessions that exceeded Fixed-Time or Idle Auto-Logout */
  @Cron('*/10 * * * * *')
  async sweepExpiredSessions() {
    const now = new Date();

    const activeSessions = await this.prisma.userSession.findMany({
      where: { isActive: true },
      include: { account: true },
    });

    for (const s of activeSessions) {
      if (s.fixedLogoutAt && now >= s.fixedLogoutAt) {
        await this.terminateSession(s.id, 'AUTO_LOGOUT_FIXED');
        continue;
      }
      const idleMs = (s.account.idleTimeoutMinutes || 60) * 60_000;
      if (now.getTime() - s.lastActivityAt.getTime() >= idleMs) {
        await this.terminateSession(s.id, 'AUTO_LOGOUT_IDLE');
      }
    }
  }

  async listAccountSessions(
    accountId: string,
    opts: { userId?: string; groupUserIds?: string[] | null; activeOnly?: boolean },
  ) {
    const where: Record<string, unknown> = { accountId };
    if (opts.activeOnly) where.isActive = true;
    if (opts.userId) {
      where.userId = opts.userId;
    } else if (opts.groupUserIds) {
      where.userId = { in: opts.groupUserIds };
    }

    const rows = await this.prisma.userSession.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            username: true,
            email: true,
            role: true,
            maxDevices: true,
          },
        },
      },
      orderBy: [{ isActive: 'desc' }, { loginAt: 'desc' }],
      take: 200,
    });

    const now = Date.now();
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      user: r.user,
      loginAt: r.loginAt.toISOString(),
      lastActivityAt: r.lastActivityAt.toISOString(),
      fixedLogoutAt: r.fixedLogoutAt?.toISOString() ?? null,
      logoutAt: r.logoutAt?.toISOString() ?? null,
      logoutReason: r.logoutReason,
      browser: r.browser,
      os: r.os,
      deviceType: r.deviceType,
      ipAddress: r.ipAddress,
      isActive: r.isActive,
      onlineDurationSeconds: Math.max(
        0,
        Math.round(((r.logoutAt ? r.logoutAt.getTime() : now) - r.loginAt.getTime()) / 1000),
      ),
    }));
  }

  async listMyActivities(userId: string) {
    const rows = await this.prisma.userSession.findMany({
      where: { userId },
      orderBy: { loginAt: 'desc' },
      take: 100,
    });

    const now = Date.now();
    let totalOnlineSeconds = 0;
    const sessions = rows.map((r) => {
      const duration = Math.max(
        0,
        Math.round(((r.logoutAt ? r.logoutAt.getTime() : now) - r.loginAt.getTime()) / 1000),
      );
      totalOnlineSeconds += duration;
      return {
        id: r.id,
        loginAt: r.loginAt.toISOString(),
        lastActivityAt: r.lastActivityAt.toISOString(),
        fixedLogoutAt: r.fixedLogoutAt?.toISOString() ?? null,
        logoutAt: r.logoutAt?.toISOString() ?? null,
        logoutReason: r.logoutReason,
        browser: r.browser,
        os: r.os,
        deviceType: r.deviceType,
        ipAddress: r.ipAddress,
        isActive: r.isActive,
        onlineDurationSeconds: duration,
      };
    });

    return { totalOnlineSeconds, sessions };
  }
}
