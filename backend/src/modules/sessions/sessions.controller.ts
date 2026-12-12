import { Controller, Get, Post, Param, Query, ForbiddenException } from '@nestjs/common';
import { SessionsService } from './sessions.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.service';

@Controller('api/sessions')
export class SessionsController {
  constructor(
    private readonly sessionsService: SessionsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Accessible to every authenticated user (Profile -> User Activities) */
  @Get('me')
  async myActivities(@CurrentUser() user: RequestUserContext) {
    return this.sessionsService.listMyActivities(user.userId);
  }

  @Post('activity')
  async heartbeat(@CurrentUser() user: RequestUserContext) {
    return this.sessionsService.touchActivity(user.sessionId);
  }

  @Get()
  @RequirePermission('session_monitor', 'read')
  async listSessions(
    @CurrentUser() user: RequestUserContext,
    @Query('userId') userId?: string,
    @Query('activeOnly') activeOnly?: string,
  ) {
    let groupUserIds: string[] | null = null;
    if (user.role === 'TEAM_LEADER') {
      const memberships = await this.prisma.agentGroupMember.findMany({
        where: { userId: user.userId },
        select: { groupId: true },
      });
      const groupIds = memberships.map((m) => m.groupId);
      const teamMembers = await this.prisma.agentGroupMember.findMany({
        where: { groupId: { in: groupIds } },
        select: { userId: true },
      });
      groupUserIds = Array.from(new Set([user.userId, ...teamMembers.map((m) => m.userId)]));
      if (userId && !groupUserIds.includes(userId)) {
        throw new ForbiddenException('User is outside your assigned groups');
      }
    }

    return this.sessionsService.listAccountSessions(user.accountId, {
      userId,
      groupUserIds,
      activeOnly: activeOnly === 'true',
    });
  }

  @Post(':sessionId/force-logout')
  @Roles('ADMIN', 'TEAM_LEADER')
  @RequirePermission('session_monitor', 'write')
  async forceLogout(
    @CurrentUser() user: RequestUserContext,
    @Param('sessionId') sessionId: string,
  ) {
    const target = await this.prisma.userSession.findUnique({
      where: { id: sessionId },
    });
    if (!target || target.accountId !== user.accountId) {
      throw new ForbiddenException('Session not found');
    }

    if (user.role === 'TEAM_LEADER') {
      const tlGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: user.userId },
        select: { groupId: true },
      });
      const shared = await this.prisma.agentGroupMember.findFirst({
        where: {
          groupId: { in: tlGroups.map((g) => g.groupId) },
          userId: target.userId,
        },
      });
      if (!shared) {
        throw new ForbiddenException('Cannot force logout an agent outside your group');
      }
    }

    const updated = await this.sessionsService.terminateSession(sessionId, 'FORCE_LOGOUT', {
      actorUserId: user.userId,
      actorUsername: user.identifier,
      actorRole: user.role,
    });
    return { ok: true, session: updated };
  }
}
