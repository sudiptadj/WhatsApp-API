import { Body, Controller, Get, Global, Module, Param, Post } from '@nestjs/common';
import { IsEnum, IsNotEmpty, IsString } from 'class-validator';
import { RoutingService } from './routing.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';

class AssignConversationDto {
  @IsString()
  @IsNotEmpty()
  targetUserId!: string;

  @IsEnum(['TRANSFER', 'TL_TAKEOVER', 'ADMIN_OVERRIDE'])
  mode!: 'TRANSFER' | 'TL_TAKEOVER' | 'ADMIN_OVERRIDE';
}

@Controller('api/routing')
export class RoutingController {
  constructor(
    private readonly routingService: RoutingService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('overview')
  @RequirePermission('round_robin_monitor', 'read')
  async overview(@CurrentUser() user: RequestUserContext) {
    const [account, agents, waitingQueue, activeRotating] = await Promise.all([
      this.prisma.account.findUniqueOrThrow({ where: { id: user.accountId } }),
      this.prisma.user.findMany({
        where: {
          accountId: user.accountId,
          role: { in: ['AGENT', 'TEAM_LEADER'] },
          isActive: true,
        },
        include: {
          sessions: { where: { isActive: true }, select: { id: true } },
          assignedConversations: {
            where: { inboxChannel: 'primary', status: { not: 'closed' } },
            select: { id: true },
          },
        },
        orderBy: { fullName: 'asc' },
      }),
      this.prisma.conversation.findMany({
        where: {
          accountId: user.accountId,
          inboxChannel: 'primary',
          assignedAgentId: null,
          status: { not: 'closed' },
        },
        include: {
          contact: { select: { id: true, name: true, phone: true } },
        },
        orderBy: { lastInboundAt: 'asc' },
      }),
      this.prisma.conversation.findMany({
        where: {
          accountId: user.accountId,
          inboxChannel: 'primary',
          status: { not: 'closed' },
          OR: [{ roundRobinActive: true }, { needsAttention: true }],
        },
        include: {
          contact: { select: { id: true, name: true, phone: true } },
          assignedAgent: { select: { id: true, fullName: true, role: true } },
        },
        orderBy: [{ needsAttention: 'desc' }, { updatedAt: 'desc' }],
      }),
    ]);

    return {
      policy: {
        maxActiveChatsEnabled: account.maxActiveChatsEnabled,
        maxActiveChatsPerAgent: account.maxActiveChatsPerAgent,
        roundRobinTimeoutSeconds: account.roundRobinTimeoutSeconds,
      },
      agents: agents.map((a) => ({
        id: a.id,
        fullName: a.fullName,
        role: a.role,
        isOnline: a.sessions.length > 0,
        roundRobinEnabled: a.roundRobinEnabled,
        activeChatsCount: a.assignedConversations.length,
        maxAllowed: account.maxActiveChatsEnabled ? account.maxActiveChatsPerAgent : null,
      })),
      waitingQueue: waitingQueue.map((c) => ({
        ...c,
        contact: c.contact ?? {
          id: c.id,
          name: c.customerName ?? c.customerPhone ?? 'Customer',
          phone: c.customerPhone ?? '',
        },
      })),
      activeRotating: activeRotating.map((c) => ({
        id: c.id,
        contact: c.contact ?? {
          id: c.id,
          name: c.customerName ?? c.customerPhone ?? 'Customer',
          phone: c.customerPhone ?? '',
        },
        assignedAgent: c.assignedAgent,
        needsAttention: c.needsAttention,
        roundRobinActive: c.roundRobinActive,
        roundRobinRotateAt: c.roundRobinRotateAt,
        // Rotation count strictly visible only to Admin
        roundRobinCycleCount: user.role === 'ADMIN' ? c.roundRobinCycleCount : undefined,
      })),
    };
  }

  @Post('conversations/:id/assign')
  @RequirePermission('inbox', 'write')
  async assign(
    @CurrentUser() user: RequestUserContext,
    @Param('id') conversationId: string,
    @Body() dto: AssignConversationDto,
  ) {
    return this.routingService.assignConversation(conversationId, dto.targetUserId, user, dto.mode);
  }

  @Post('conversations/:id/takeover')
  @Roles('ADMIN', 'TEAM_LEADER')
  @RequirePermission('inbox', 'write')
  async takeover(@CurrentUser() user: RequestUserContext, @Param('id') conversationId: string) {
    return this.routingService.assignConversation(
      conversationId,
      user.userId,
      user,
      user.role === 'ADMIN' ? 'ADMIN_OVERRIDE' : 'TL_TAKEOVER',
    );
  }

  @Post('conversations/:id/close')
  @RequirePermission('inbox', 'write')
  async close(@CurrentUser() user: RequestUserContext, @Param('id') conversationId: string) {
    return this.routingService.closeConversation(conversationId, user);
  }
}

@Global()
@Module({
  controllers: [RoutingController],
  providers: [RoutingService],
  exports: [RoutingService],
})
export class RoutingModule {}
