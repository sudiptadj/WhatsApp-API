import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Body,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { Prisma } from '@prisma/client';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { hashPassword } from '../../common/crypto/password.util';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';
import { SessionsService } from '../sessions/sessions.service';
import { RoutingService } from '../routing/routing.service';
import {
  DEFAULT_AGENT_PERMISSIONS,
  DEFAULT_TEAM_LEADER_PERMISSIONS,
  INBOX_ONLY_PERMISSIONS,
  normalizePermissions,
} from '@meadowkart/shared';
import {
  AdminResetPasswordDto,
  ApproveAgentDto,
  CreateDelegatedAgentDto,
  CreateUserDto,
  UpdateAccountPolicyDto,
  UpdateUserDto,
} from './dto/users.dto';

@Controller('api/users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly sessionsService: SessionsService,
    @Optional() private readonly routingService?: RoutingService,
  ) {}

  @Get()
  async list(@CurrentUser() caller: RequestUserContext) {
    let where: Record<string, unknown> = { accountId: caller.accountId };

    if (caller.role === 'TEAM_LEADER') {
      const myGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: caller.userId },
        select: { groupId: true },
      });
      const groupMembers = await this.prisma.agentGroupMember.findMany({
        where: { groupId: { in: myGroups.map((g) => g.groupId) } },
        select: { userId: true },
      });
      const createdByMe = await this.prisma.user.findMany({
        where: {
          accountId: caller.accountId,
          createdByUserId: caller.userId,
          role: { in: ['AGENT', 'TEAM_LEADER'] },
        },
        select: { id: true },
      });
      const ids = Array.from(
        new Set([
          caller.userId,
          ...groupMembers.map((m) => m.userId),
          ...createdByMe.map((c) => c.id),
        ]),
      );
      where = { accountId: caller.accountId, id: { in: ids } };
    }

    const [users, failedCounts] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: {
          sessions: { where: { isActive: true }, select: { id: true } },
          groupMemberships: {
            include: { group: { select: { id: true, name: true } } },
          },
          assignedConversations: {
            where: { status: { not: 'closed' } },
            select: { id: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      caller.role === 'AGENT'
        ? Promise.resolve([])
        : this.prisma.loginAuditLog.groupBy({
            by: ['userId'],
            where: { accountId: caller.accountId, eventType: 'FAILED_PASSWORD' },
            _count: { _all: true },
          }),
    ]);

    // For AGENTS, return only transfer-picker directory (no sensitive admin metadata)
    if (caller.role === 'AGENT') {
      return users
        .filter(
          (u) =>
            u.isActive &&
            !u.pendingAdminApproval &&
            (u.role === 'AGENT' || u.role === 'TEAM_LEADER'),
        )
        .map((u) => ({
          id: u.id,
          fullName: u.fullName,
          role: u.role,
          isOnline: u.sessions.length > 0,
        }));
    }

    const userNameById = new Map(users.map((u) => [u.id, u.fullName]));
    const failedCountByUserId = new Map<string, number>();
    for (const row of failedCounts) {
      failedCountByUserId.set(row.userId, row._count._all);
    }

    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      identifierType: u.identifierType,
      username: u.username,
      email: u.email,
      avatarUrl: u.avatarUrl,
      role: u.role,
      permissions:
        u.role !== 'ADMIN' && u.pendingAdminApproval
          ? INBOX_ONLY_PERMISSIONS
          : normalizePermissions(u.permissions),
      maxDevices: u.maxDevices,
      roundRobinEnabled: u.roundRobinEnabled,
      pendingAdminApproval: Boolean(u.pendingAdminApproval),
      createdByUserId: u.createdByUserId ?? null,
      createdByName: u.createdByUserId ? userNameById.get(u.createdByUserId) ?? null : null,
      approvedAt: u.approvedAt?.toISOString() ?? null,
      accountStatus: u.accountStatus,
      failedAttemptsCount: u.failedAttemptsCount,
      lockoutTier: u.lockoutTier,
      suspendedUntil: u.suspendedUntil?.toISOString() ?? null,
      passwordChangedAt: u.passwordChangedAt.toISOString(),
      totalFailedAttempts: failedCountByUserId.get(u.id) ?? 0,
      isActive: u.isActive,
      isOnline: u.sessions.length > 0,
      activeSessionsCount: u.sessions.length,
      activeChatsCount: u.assignedConversations.length,
      groups: u.groupMemberships.map((m) => ({
        id: m.group.id,
        name: m.group.name,
        roleInGroup: m.roleInGroup,
      })),
      createdAt: u.createdAt.toISOString(),
    }));
  }

  private async assertCanManageTargetSecurity(
    caller: RequestUserContext,
    targetId: string,
    requireAgentForTl = false,
  ) {
    const target = await this.prisma.user.findUnique({ where: { id: targetId } });
    if (!target || target.accountId !== caller.accountId) {
      throw new NotFoundException('User not found');
    }

    if (caller.role === 'ADMIN') return target;

    if (caller.role === 'TEAM_LEADER') {
      if (target.id === caller.userId && !requireAgentForTl) {
        return target;
      }
      if (target.role !== 'AGENT') {
        throw new ForbiddenException('Team Leaders can only manage Agents assigned under them');
      }
      if (target.createdByUserId === caller.userId) {
        return target;
      }
      const myGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: caller.userId },
        select: { groupId: true },
      });
      if (myGroups.length > 0) {
        const shared = await this.prisma.agentGroupMember.findFirst({
          where: {
            userId: target.id,
            groupId: { in: myGroups.map((g) => g.groupId) },
          },
        });
        if (shared) return target;
      }
      throw new ForbiddenException('Agent is not assigned under your team');
    }

    throw new ForbiddenException('Insufficient role privileges');
  }

  private async recordInitialPasswordHistory(userId: string, role: string, passwordHash: string) {
    if (role === 'ADMIN') return;
    await this.prisma.passwordHistory.create({
      data: { userId, passwordHash },
    });
    const all = await this.prisma.passwordHistory.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    if (all.length > 3) {
      await this.prisma.passwordHistory.deleteMany({
        where: { id: { in: all.slice(3).map((x) => x.id) } },
      });
    }
  }

  @Get('me/security-logs')
  async mySecurityLogs(@CurrentUser() caller: RequestUserContext) {
    const [me, totalFailedAttempts, logs] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: caller.userId },
        select: {
          id: true,
          role: true,
          accountStatus: true,
          failedAttemptsCount: true,
          lockoutTier: true,
          suspendedUntil: true,
          passwordChangedAt: true,
        },
      }),
      this.prisma.loginAuditLog.count({
        where: { userId: caller.userId, eventType: 'FAILED_PASSWORD' },
      }),
      this.prisma.loginAuditLog.findMany({
        where: { userId: caller.userId },
        orderBy: { timestamp: 'desc' },
        take: 200,
      }),
    ]);

    return {
      user: {
        id: me.id,
        role: me.role,
        accountStatus: me.accountStatus,
        failedAttemptsCount: me.failedAttemptsCount,
        lockoutTier: me.lockoutTier,
        suspendedUntil: me.suspendedUntil?.toISOString() ?? null,
        passwordChangedAt: me.passwordChangedAt.toISOString(),
      },
      totalFailedAttempts,
      logs: logs.map((l) => ({
        id: l.id,
        userId: l.userId,
        timestamp: l.timestamp.toISOString(),
        ipAddress: l.ipAddress,
        deviceInfo: l.deviceInfo,
        eventType: l.eventType,
        details: l.details,
      })),
    };
  }

  @Get('security-logs/all')
  @Roles('ADMIN')
  async allAccountSecurityLogs(@CurrentUser() caller: RequestUserContext) {
    const [logs, failedCounts] = await Promise.all([
      this.prisma.loginAuditLog.findMany({
        where: { accountId: caller.accountId },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              username: true,
              email: true,
              role: true,
              accountStatus: true,
            },
          },
        },
        orderBy: { timestamp: 'desc' },
        take: 300,
      }),
      this.prisma.loginAuditLog.groupBy({
        by: ['userId'],
        where: { accountId: caller.accountId, eventType: 'FAILED_PASSWORD' },
        _count: { _all: true },
      }),
    ]);

    const failedMap: Record<string, number> = {};
    for (const row of failedCounts) {
      failedMap[row.userId] = row._count._all;
    }

    return {
      failedCountsByUserId: failedMap,
      logs: logs.map((l) => ({
        id: l.id,
        userId: l.userId,
        timestamp: l.timestamp.toISOString(),
        ipAddress: l.ipAddress,
        deviceInfo: l.deviceInfo,
        eventType: l.eventType,
        details: l.details,
        user: l.user,
      })),
    };
  }

  @Get(':id/security-logs')
  @Roles('ADMIN', 'TEAM_LEADER')
  async getUserSecurityLogs(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
  ) {
    const target = await this.assertCanManageTargetSecurity(caller, id, false);
    const [totalFailedAttempts, logs] = await Promise.all([
      this.prisma.loginAuditLog.count({
        where: { userId: target.id, eventType: 'FAILED_PASSWORD' },
      }),
      this.prisma.loginAuditLog.findMany({
        where: { userId: target.id },
        orderBy: { timestamp: 'desc' },
        take: 200,
      }),
    ]);

    return {
      user: {
        id: target.id,
        fullName: target.fullName,
        username: target.username,
        email: target.email,
        role: target.role,
        accountStatus: target.accountStatus,
        failedAttemptsCount: target.failedAttemptsCount,
        lockoutTier: target.lockoutTier,
        suspendedUntil: target.suspendedUntil?.toISOString() ?? null,
        passwordChangedAt: target.passwordChangedAt.toISOString(),
      },
      totalFailedAttempts,
      logs: logs.map((l) => ({
        id: l.id,
        userId: l.userId,
        timestamp: l.timestamp.toISOString(),
        ipAddress: l.ipAddress,
        deviceInfo: l.deviceInfo,
        eventType: l.eventType,
        details: l.details,
      })),
    };
  }

  @Patch(':id/unlock')
  @Roles('ADMIN', 'TEAM_LEADER')
  async unlockAccount(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const target = await this.assertCanManageTargetSecurity(caller, id, true);
    if (target.role === 'ADMIN') {
      throw new BadRequestException('Admin accounts do not use lockout suspension');
    }

    const updated = await this.prisma.user.update({
      where: { id: target.id },
      data: {
        accountStatus: 'Active',
        failedAttemptsCount: 0,
        lockoutTier: 0,
        suspendedUntil: null,
      },
    });

    await Promise.all([
      this.prisma.loginAuditLog.create({
        data: {
          accountId: caller.accountId,
          userId: target.id,
          ipAddress: caller.ipAddress,
          deviceInfo: `${caller.browser} · ${caller.os} (${caller.deviceType})`,
          eventType: 'ACCOUNT_UNLOCKED',
          actorUserId: caller.userId,
          details: `Account unlocked/reset by ${caller.fullName} (${caller.role})`,
        },
      }),
      this.audit.log({
        accountId: caller.accountId,
        actorUserId: caller.userId,
        actorUsername: caller.identifier,
        actorRole: caller.role,
        action:
          caller.role === 'ADMIN' ? 'ACCOUNT_UNLOCKED_BY_ADMIN' : 'ACCOUNT_UNLOCKED_BY_TL',
        category: 'SECURITY',
        targetType: 'User',
        targetId: target.id,
        previousValue: {
          accountStatus: target.accountStatus,
          failedAttemptsCount: target.failedAttemptsCount,
          lockoutTier: target.lockoutTier,
        },
        newValue: {
          accountStatus: 'Active',
          failedAttemptsCount: 0,
          lockoutTier: 0,
          suspendedUntil: null,
        },
        ipAddress: caller.ipAddress,
        browser: caller.browser,
        os: caller.os,
        deviceType: caller.deviceType,
        sessionId: caller.sessionId,
      }),
    ]);

    return {
      ok: true,
      id: updated.id,
      accountStatus: updated.accountStatus,
      failedAttemptsCount: updated.failedAttemptsCount,
      lockoutTier: updated.lockoutTier,
      suspendedUntil: null,
    };
  }

  @Get('created-agents')
  @RequirePermission('create_agent', 'read')
  async listCreatedAgents(@CurrentUser() caller: RequestUserContext) {
    const rows = await this.prisma.user.findMany({
      where: {
        accountId: caller.accountId,
        createdByUserId: caller.userId,
        role: { in: ['AGENT', 'TEAM_LEADER'] },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      role: u.role,
      identifierType: u.identifierType,
      username: u.username,
      email: u.email,
      pendingAdminApproval: Boolean(u.pendingAdminApproval),
      isActive: u.isActive,
      createdAt: u.createdAt.toISOString(),
      approvedAt: u.approvedAt?.toISOString() ?? null,
    }));
  }

  @Post('delegated-agent')
  @RequirePermission('create_agent', 'write')
  async createDelegatedAgent(
    @CurrentUser() caller: RequestUserContext,
    @Body() dto: CreateDelegatedAgentDto,
  ) {
    const targetRole: 'AGENT' | 'TEAM_LEADER' =
      dto.role === 'TEAM_LEADER' ? 'TEAM_LEADER' : 'AGENT';
    const identifierType = dto.identifierType;
    const username = dto.username?.trim() || null;
    const email = dto.email?.trim().toLowerCase() || null;

    if (identifierType === 'USERNAME' && !username) {
      throw new BadRequestException('Username is required when Login ID Type is Username');
    }
    if (identifierType === 'EMAIL' && !email) {
      throw new BadRequestException('Email ID is required when Login ID Type is Email ID');
    }

    if (username) {
      const dup = await this.prisma.user.findFirst({
        where: { username: { equals: username, mode: 'insensitive' } },
      });
      if (dup) throw new ConflictException('Username is already taken');
    }
    if (email) {
      const dup = await this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
      });
      if (dup) throw new ConflictException('Email is already taken');
    }

    const pwHash = hashPassword(dto.password);
    const created = await this.prisma.user.create({
      data: {
        accountId: caller.accountId,
        fullName: dto.fullName.trim(),
        identifierType,
        username,
        email,
        passwordHash: pwHash,
        passwordChangedAt: new Date(),
        role: targetRole,
        permissions: INBOX_ONLY_PERMISSIONS as unknown as Prisma.InputJsonValue,
        maxDevices: 1,
        roundRobinEnabled: targetRole === 'AGENT',
        pendingAdminApproval: true,
        appearanceMode: 'dark',
        appearanceTheme: 'meadow',
        isActive: true,
        createdByUserId: caller.userId,
      },
    });
    await this.recordInitialPasswordHistory(created.id, created.role, pwHash);

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action:
        targetRole === 'TEAM_LEADER'
          ? 'TEAM_LEADER_CREATED_PENDING_APPROVAL'
          : 'AGENT_CREATED_PENDING_APPROVAL',
      category: 'TEAM',
      targetType: 'User',
      targetId: created.id,
      newValue: {
        fullName: created.fullName,
        role: created.role,
        identifierType: created.identifierType,
        username: created.username,
        email: created.email,
        pendingAdminApproval: true,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'team:agent_pending_approval', {
      id: created.id,
      fullName: created.fullName,
      role: created.role,
      createdByUserId: caller.userId,
      createdByName: caller.fullName,
    });

    const roleLabel = targetRole === 'TEAM_LEADER' ? 'Team Leader' : 'Agent';
    return {
      id: created.id,
      fullName: created.fullName,
      identifierType: created.identifierType,
      username: created.username,
      email: created.email,
      role: created.role,
      pendingAdminApproval: true,
      isActive: created.isActive,
      createdAt: created.createdAt.toISOString(),
      message: `${roleLabel} created successfully. Waiting for Admin approval.`,
    };
  }

  @Post()
  @Roles('ADMIN')
  async create(@CurrentUser() caller: RequestUserContext, @Body() dto: CreateUserDto) {
    const identifierType = dto.identifierType;
    const username = dto.username?.trim() || null;
    const email = dto.email?.trim().toLowerCase() || null;

    if (identifierType === 'USERNAME' && !username) {
      throw new BadRequestException('Username is required when identifierType is USERNAME');
    }
    if (identifierType === 'EMAIL' && !email) {
      throw new BadRequestException('Email is required when identifierType is EMAIL');
    }

    if (username) {
      const dup = await this.prisma.user.findFirst({
        where: { username: { equals: username, mode: 'insensitive' } },
      });
      if (dup) throw new ConflictException('Username is already taken');
    }
    if (email) {
      const dup = await this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
      });
      if (dup) throw new ConflictException('Email is already taken');
    }

    const defaultPerms =
      dto.role === 'ADMIN'
        ? {}
        : dto.role === 'TEAM_LEADER'
          ? DEFAULT_TEAM_LEADER_PERMISSIONS
          : DEFAULT_AGENT_PERMISSIONS;

    const permissions = dto.permissions ? normalizePermissions(dto.permissions) : defaultPerms;

    const pwHash = hashPassword(dto.password);
    const created = await this.prisma.user.create({
      data: {
        accountId: caller.accountId,
        fullName: dto.fullName.trim(),
        identifierType,
        username,
        email,
        passwordHash: pwHash,
        passwordChangedAt: new Date(),
        role: dto.role,
        permissions: permissions as unknown as Prisma.InputJsonValue,
        maxDevices: dto.maxDevices ?? 1,
        roundRobinEnabled: dto.roundRobinEnabled ?? dto.role === 'AGENT',
        appearanceMode: 'dark',
        appearanceTheme: 'meadow',
        isActive: true,
        createdByUserId: caller.userId,
      },
    });
    await this.recordInitialPasswordHistory(created.id, created.role, pwHash);

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'USER_CREATED',
      category: 'ADMIN',
      targetType: 'User',
      targetId: created.id,
      newValue: {
        fullName: created.fullName,
        role: created.role,
        identifierType: created.identifierType,
        username: created.username,
        email: created.email,
        maxDevices: created.maxDevices,
        permissions,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return {
      id: created.id,
      fullName: created.fullName,
      identifierType: created.identifierType,
      username: created.username,
      email: created.email,
      role: created.role,
      permissions: normalizePermissions(created.permissions),
      maxDevices: created.maxDevices,
      roundRobinEnabled: created.roundRobinEnabled,
      isActive: created.isActive,
    };
  }

  @Patch(':id')
  @Roles('ADMIN')
  async update(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('User not found');
    }

    const nextPerms =
      dto.permissions !== undefined
        ? normalizePermissions(dto.permissions)
        : normalizePermissions(existing.permissions);

    const approveNow = dto.pendingAdminApproval === false && existing.pendingAdminApproval;
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.permissions !== undefined
          ? { permissions: nextPerms as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.maxDevices !== undefined ? { maxDevices: dto.maxDevices } : {}),
        ...(dto.roundRobinEnabled !== undefined ? { roundRobinEnabled: dto.roundRobinEnabled } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(approveNow
          ? {
              pendingAdminApproval: false,
              approvedByUserId: caller.userId,
              approvedAt: new Date(),
            }
          : {}),
      },
    });

    // If user was deactivated, terminate all active sessions
    if (dto.isActive === false) {
      const sessions = await this.prisma.userSession.findMany({
        where: { userId: id, isActive: true },
      });
      for (const s of sessions) {
        await this.sessionsService.terminateSession(s.id, 'FORCE_LOGOUT', {
          actorUserId: caller.userId,
          actorUsername: caller.identifier,
          actorRole: caller.role,
        });
      }
    } else {
      const effectiveNextPerms =
        updated.role !== 'ADMIN' && updated.pendingAdminApproval
          ? INBOX_ONLY_PERMISSIONS
          : nextPerms;
      // Live update permissions & role on user's open sessions
      this.realtime.emitToUser(id, 'permissions:updated', {
        role: updated.role,
        permissions: effectiveNextPerms,
        maxDevices: updated.maxDevices,
        pendingAdminApproval: Boolean(updated.pendingAdminApproval),
      });
      if (approveNow) {
        this.realtime.emitToAccount(caller.accountId, 'team:agent_approved', { id: updated.id });
      }
    }

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'USER_UPDATED',
      category: 'ADMIN',
      targetType: 'User',
      targetId: id,
      previousValue: {
        role: existing.role,
        maxDevices: existing.maxDevices,
        isActive: existing.isActive,
        permissions: existing.permissions,
      },
      newValue: {
        role: updated.role,
        maxDevices: updated.maxDevices,
        isActive: updated.isActive,
        permissions: nextPerms,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return {
      id: updated.id,
      fullName: updated.fullName,
      role: updated.role,
      permissions:
        updated.role !== 'ADMIN' && updated.pendingAdminApproval
          ? INBOX_ONLY_PERMISSIONS
          : nextPerms,
      maxDevices: updated.maxDevices,
      roundRobinEnabled: updated.roundRobinEnabled,
      pendingAdminApproval: Boolean(updated.pendingAdminApproval),
      isActive: updated.isActive,
    };
  }

  @Patch(':id/approve')
  @Roles('ADMIN')
  async approvePendingAgent(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() dto: ApproveAgentDto,
  ) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('User not found');
    }

    const roleDefaultPerms =
      existing.role === 'TEAM_LEADER'
        ? DEFAULT_TEAM_LEADER_PERMISSIONS
        : DEFAULT_AGENT_PERMISSIONS;
    const nextPerms = dto.permissions
      ? normalizePermissions(dto.permissions)
      : roleDefaultPerms;

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        pendingAdminApproval: false,
        approvedByUserId: caller.userId,
        approvedAt: new Date(),
        permissions: nextPerms as unknown as Prisma.InputJsonValue,
        ...(dto.maxDevices !== undefined ? { maxDevices: dto.maxDevices } : {}),
        ...(dto.roundRobinEnabled !== undefined ? { roundRobinEnabled: dto.roundRobinEnabled } : {}),
      },
    });

    this.realtime.emitToUser(id, 'permissions:updated', {
      role: updated.role,
      permissions: nextPerms,
      maxDevices: updated.maxDevices,
      pendingAdminApproval: false,
    });
    this.realtime.emitToAccount(caller.accountId, 'team:agent_approved', {
      id: updated.id,
      fullName: updated.fullName,
    });

    if (updated.role === 'AGENT' && updated.roundRobinEnabled) {
      void this.routingService?.drainWaitingQueue(caller.accountId).catch(() => undefined);
    }

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'AGENT_APPROVED_BY_ADMIN',
      category: 'ADMIN',
      targetType: 'User',
      targetId: id,
      previousValue: {
        pendingAdminApproval: existing.pendingAdminApproval,
        permissions: existing.permissions,
      },
      newValue: {
        pendingAdminApproval: false,
        permissions: nextPerms,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return {
      id: updated.id,
      fullName: updated.fullName,
      role: updated.role,
      permissions: nextPerms,
      pendingAdminApproval: false,
      approvedAt: updated.approvedAt?.toISOString() ?? null,
    };
  }

  @Patch(':id/password')
  @Roles('ADMIN')
  async resetPassword(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() dto: AdminResetPasswordDto,
  ) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('User not found');
    }

    const newHash = hashPassword(dto.newPassword);
    await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash: newHash,
        passwordChangedAt: new Date(),
      },
    });
    await this.recordInitialPasswordHistory(existing.id, existing.role, newHash);

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'USER_PASSWORD_RESET_BY_ADMIN',
      category: 'SECURITY',
      targetType: 'User',
      targetId: id,
      metadata: { targetUsername: existing.username ?? existing.email },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return { ok: true };
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    if (id === caller.userId) {
      throw new BadRequestException('Cannot delete your own admin account');
    }
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('User not found');
    }

    const sessions = await this.prisma.userSession.findMany({
      where: { userId: id, isActive: true },
    });
    for (const s of sessions) {
      await this.sessionsService.terminateSession(s.id, 'FORCE_LOGOUT', {
        actorUserId: caller.userId,
        actorUsername: caller.identifier,
        actorRole: caller.role,
      });
    }

    // Mandatory rule: deleting an agent/user MUST NEVER delete any chats or messages.
    // Partition currently assigned conversations BEFORE deleting the user:
    //  - Active (< 24h open window) open chats -> visible to Admin AND re-routed across remaining online agents.
    //  - Closed or 24h-closed/expired chats -> assigned directly to Admin.
    const assignedConversations = await this.prisma.conversation.findMany({
      where: {
        accountId: caller.accountId,
        assignedAgentId: id,
      },
      select: {
        id: true,
        status: true,
        windowExpiresAt: true,
        lastCustomerMessageAt: true,
      },
    });

    const nowMs = Date.now();
    const active24hConvs: typeof assignedConversations = [];
    const adminPreservedConvs: typeof assignedConversations = [];

    for (const conv of assignedConversations) {
      const expMs = conv.windowExpiresAt
        ? new Date(conv.windowExpiresAt).getTime()
        : conv.lastCustomerMessageAt
          ? new Date(conv.lastCustomerMessageAt).getTime() + 24 * 60 * 60 * 1000
          : NaN;
      const is24hClosed = Number.isNaN(expMs) || expMs <= nowMs;

      if (conv.status !== 'closed' && !is24hClosed) {
        active24hConvs.push(conv);
      } else {
        adminPreservedConvs.push(conv);
      }
    }

    if (adminPreservedConvs.length > 0) {
      const adminPreservedIds = adminPreservedConvs.map((c) => c.id);
      await this.prisma.conversation.updateMany({
        where: { id: { in: adminPreservedIds }, accountId: caller.accountId },
        data: {
          assignedAgentId: caller.userId,
          chatStartedAt: null,
          chatStartedById: null,
          chatStartedByName: null,
          roundRobinActive: false,
          roundRobinRotateAt: null,
        },
      });

      for (const conv of adminPreservedConvs) {
        if (this.routingService) {
          await this.routingService.recordTimelineEvent({
            conversationId: conv.id,
            accountId: caller.accountId,
            eventType: 'AGENT_DELETED_TO_ADMIN',
            fromUserId: id,
            fromUserName: existing.fullName,
            toUserId: caller.userId,
            toUserName: caller.fullName,
            actorUserId: caller.userId,
            actorName: caller.fullName,
            note: `Agent ${existing.fullName} removed — chat preserved and transferred to Admin (${caller.fullName})`,
          });
        }
        this.realtime.emitToAccount(caller.accountId, 'conversation:updated', {
          conversationId: conv.id,
        });
      }
    }

    for (const conv of active24hConvs) {
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: {
          assignedAgentId: null,
          chatStartedAt: null,
          chatStartedById: null,
          chatStartedByName: null,
          roundRobinActive: true,
          roundRobinRotateAt: null,
          roundRobinCycleCount: 0,
          roundRobinAttemptedIds: [],
          needsAttention: false,
        },
      });

      if (this.routingService) {
        await this.routingService.recordTimelineEvent({
          conversationId: conv.id,
          accountId: caller.accountId,
          eventType: 'AGENT_DELETED_REROUTED',
          fromUserId: id,
          fromUserName: existing.fullName,
          actorUserId: caller.userId,
          actorName: caller.fullName,
          note: `Agent ${existing.fullName} removed — active 24h chat kept open for Admin & re-routed to remaining agents`,
        });
        await this.routingService.assignNextEligibleAgent(
          caller.accountId,
          conv.id,
          'ROUND_ROBIN_ROTATED',
          { excludeUserId: id },
        );
      } else {
        this.realtime.emitToAccount(caller.accountId, 'conversation:updated', {
          conversationId: conv.id,
        });
      }
    }

    await this.prisma.user.delete({ where: { id } });

    this.realtime.emitToAccount(caller.accountId, 'team:updated', {
      deletedUserId: id,
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'USER_DELETED',
      category: 'ADMIN',
      targetType: 'User',
      targetId: id,
      previousValue: { username: existing.username, email: existing.email, role: existing.role },
      metadata: {
        preservedToAdminCount: adminPreservedConvs.length,
        reroutedActive24hCount: active24hConvs.length,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return {
      ok: true,
      preservedToAdminCount: adminPreservedConvs.length,
      reroutedActive24hCount: active24hConvs.length,
    };
  }
}

@Controller('api/account/policy')
export class AccountPolicyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get()
  async getPolicy(@CurrentUser() caller: RequestUserContext) {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: caller.accountId },
    });
    return {
      name: account.name,
      siteUrl: account.siteUrl,
      defaultCurrency: account.defaultCurrency,
      idleTimeoutMinutes: account.idleTimeoutMinutes,
      fixedLogoutMinutes: account.fixedLogoutMinutes,
      numberMaskingEnabled: account.numberMaskingEnabled,
      maxActiveChatsEnabled: account.maxActiveChatsEnabled,
      maxActiveChatsPerAgent: account.maxActiveChatsPerAgent,
      roundRobinTimeoutSeconds: account.roundRobinTimeoutSeconds,
    };
  }

  @Patch()
  @Roles('ADMIN')
  async updatePolicy(
    @CurrentUser() caller: RequestUserContext,
    @Body() dto: UpdateAccountPolicyDto,
  ) {
    const prev = await this.prisma.account.findUniqueOrThrow({
      where: { id: caller.accountId },
    });

    const updated = await this.prisma.account.update({
      where: { id: caller.accountId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.siteUrl !== undefined ? { siteUrl: dto.siteUrl.trim() } : {}),
        ...(dto.defaultCurrency !== undefined ? { defaultCurrency: dto.defaultCurrency } : {}),
        ...(dto.idleTimeoutMinutes !== undefined
          ? { idleTimeoutMinutes: dto.idleTimeoutMinutes }
          : {}),
        ...(dto.fixedLogoutMinutes !== undefined
          ? { fixedLogoutMinutes: dto.fixedLogoutMinutes }
          : {}),
        ...(dto.numberMaskingEnabled !== undefined
          ? { numberMaskingEnabled: dto.numberMaskingEnabled }
          : {}),
        ...(dto.maxActiveChatsEnabled !== undefined
          ? { maxActiveChatsEnabled: dto.maxActiveChatsEnabled }
          : {}),
        ...(dto.maxActiveChatsPerAgent !== undefined
          ? { maxActiveChatsPerAgent: dto.maxActiveChatsPerAgent }
          : {}),
        ...(dto.roundRobinTimeoutSeconds !== undefined
          ? { roundRobinTimeoutSeconds: dto.roundRobinTimeoutSeconds }
          : {}),
      },
    });

    // If fixedLogoutMinutes changed, update active sessions' fixedLogoutAt relative to their loginAt
    if (dto.fixedLogoutMinutes !== undefined) {
      const activeSessions = await this.prisma.userSession.findMany({
        where: { accountId: caller.accountId, isActive: true },
      });
      for (const s of activeSessions) {
        const nextFixed =
          updated.fixedLogoutMinutes && updated.fixedLogoutMinutes > 0
            ? new Date(s.loginAt.getTime() + updated.fixedLogoutMinutes * 60_000)
            : null;
        await this.prisma.userSession.update({
          where: { id: s.id },
          data: { fixedLogoutAt: nextFixed },
        });
      }
    }

    const serialized = {
      name: updated.name,
      siteUrl: updated.siteUrl,
      defaultCurrency: updated.defaultCurrency,
      idleTimeoutMinutes: updated.idleTimeoutMinutes,
      fixedLogoutMinutes: updated.fixedLogoutMinutes,
      numberMaskingEnabled: updated.numberMaskingEnabled,
      maxActiveChatsEnabled: updated.maxActiveChatsEnabled,
      maxActiveChatsPerAgent: updated.maxActiveChatsPerAgent,
      roundRobinTimeoutSeconds: updated.roundRobinTimeoutSeconds,
    };

    this.realtime.emitToAccount(caller.accountId, 'policy:updated', serialized);

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'ACCOUNT_POLICY_UPDATED',
      category: 'SETTINGS',
      targetType: 'Account',
      targetId: caller.accountId,
      previousValue: {
        idleTimeoutMinutes: prev.idleTimeoutMinutes,
        fixedLogoutMinutes: prev.fixedLogoutMinutes,
        numberMaskingEnabled: prev.numberMaskingEnabled,
        maxActiveChatsEnabled: prev.maxActiveChatsEnabled,
        maxActiveChatsPerAgent: prev.maxActiveChatsPerAgent,
        roundRobinTimeoutSeconds: prev.roundRobinTimeoutSeconds,
      },
      newValue: serialized,
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return serialized;
  }
}
