import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';
import { EventBusService } from '../../common/events/events.module';
import type { RequestUserContext } from '../../common/decorators/auth.decorators';

@Injectable()
export class RoutingService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly events: EventBusService,
  ) {}

  onModuleInit() {
    this.events.on<{ userId: string; accountId: string }>('agent.online', async ({ accountId }) => {
      await this.drainWaitingQueue(accountId);
    });

    this.events.on<{ userId: string; accountId: string }>(
      'agent.offline',
      async ({ userId, accountId }) => {
        await this.reassignUnrepliedOnOffline(accountId, userId);
      },
    );
  }

  /** Returns currently online eligible agents with active chat counts */
  async getEligibleAgents(accountId: string, excludeUserId?: string) {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: accountId },
    });

    const agents = await this.prisma.user.findMany({
      where: {
        accountId,
        role: 'AGENT',
        isActive: true,
        pendingAdminApproval: false,
        roundRobinEnabled: true,
        ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
        sessions: { some: { isActive: true } },
      },
      include: {
        assignedConversations: {
          where: { inboxChannel: 'primary', status: { not: 'closed' } },
          select: { id: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const capEnabled = account.maxActiveChatsEnabled;
    const cap = account.maxActiveChatsPerAgent;

    return agents
      .map((a) => ({
        id: a.id,
        fullName: a.fullName,
        activeCount: a.assignedConversations.length,
      }))
      .filter((a) => !capEnabled || a.activeCount < cap)
      .sort((a, b) => a.activeCount - b.activeCount);
  }

  async getActiveChatCount(userId: string): Promise<number> {
    return this.prisma.conversation.count({
      where: { assignedAgentId: userId, inboxChannel: 'primary', status: { not: 'closed' } },
    });
  }

  /**
   * Called whenever an inbound customer message lands and is NOT consumed
   * by AI Auto-Reply or Flows (or right after AI/Flow hands off to human).
   */
  async handleInboundMessage(accountId: string, conversationId: string) {
    const [conv, account] = await Promise.all([
      this.prisma.conversation.findUnique({
        where: { id: conversationId },
        include: {
          assignedAgent: {
            select: { id: true, fullName: true, isActive: true, pendingAdminApproval: true },
          },
        },
      }),
      this.prisma.account.findUniqueOrThrow({ where: { id: accountId } }),
    ]);
    if (!conv) return;

    const now = new Date();
    // Do not route already-expired backdated test messages into live Round-Robin
    if (conv.windowExpiresAt && conv.windowExpiresAt.getTime() <= now.getTime()) {
      return;
    }

    const refTime = conv.lastReplyAt ?? conv.lastInboundAt ?? conv.lastCustomerMessageAt;
    const within24h =
      refTime !== null && now.getTime() - refTime.getTime() <= 24 * 60 * 60 * 1000;

    // 1. Existing agent assignment within Meta 24h customer service window
    if (conv.assignedAgentId && within24h && !conv.assignedAgent?.pendingAdminApproval) {
      if (conv.status !== 'closed') {
        // Already open & assigned to this agent within 24h -> keep with them!
        return;
      }

      // Conversation was Closed earlier, customer replies within 24h:
      // Try previous agent first if online & quota is NOT full
      const [activeSessions, activeChats] = await Promise.all([
        this.prisma.userSession.count({
          where: { userId: conv.assignedAgentId, isActive: true },
        }),
        this.getActiveChatCount(conv.assignedAgentId),
      ]);

      const hasCapacity =
        !account.maxActiveChatsEnabled || activeChats < account.maxActiveChatsPerAgent;

      if (conv.assignedAgent?.isActive && activeSessions > 0 && hasCapacity) {
        await this.prisma.conversation.update({
          where: { id: conv.id },
          data: {
            status: 'open',
            closedAt: null,
            roundRobinActive: false,
            roundRobinRotateAt: null,
          },
        });
        await this.recordTimelineEvent({
          conversationId: conv.id,
          accountId,
          eventType: 'REOPENED_PREVIOUS_AGENT',
          toUserId: conv.assignedAgentId,
          toUserName: conv.assignedAgent.fullName,
          note: 'Customer replied within 24h window; returned to previous agent',
        });
        this.realtime.emitToUser(conv.assignedAgentId, 'conversation:assigned', {
          conversationId: conv.id,
        });
        return;
      }

      // Quota full or previous agent offline -> fall through to Least-Loaded + Round-Robin
    }

    // 2. >24h expired OR unassigned OR reopened with full quota -> Fresh Round-Robin Cycle!
    const prevAgentId = conv.assignedAgentId;
    await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        status: 'open',
        closedAt: null,
        assignedAgentId: null,
        roundRobinActive: true,
        roundRobinRotateAt: null,
        roundRobinCycleCount: 0,
        roundRobinAttemptedIds: [],
        needsAttention: false,
      },
    });

    if (prevAgentId && prevAgentId !== conv.assignedAgentId) {
      this.realtime.emitToUser(prevAgentId, 'conversation:unassigned', {
        conversationId: conv.id,
      });
    }

    await this.assignNextEligibleAgent(accountId, conv.id, 'ROUND_ROBIN_ASSIGNED');
  }

  async assignNextEligibleAgent(
    accountId: string,
    conversationId: string,
    eventType: 'ROUND_ROBIN_ASSIGNED' | 'ROUND_ROBIN_ROTATED',
    opts?: { excludeUserId?: string; isRotation?: boolean },
  ) {
    const [conv, account] = await Promise.all([
      this.prisma.conversation.findUnique({
        where: { id: conversationId },
        include: { assignedAgent: { select: { id: true, fullName: true } } },
      }),
      this.prisma.account.findUniqueOrThrow({ where: { id: accountId } }),
    ]);
    if (!conv || conv.status === 'closed') return;

    const eligible = await this.getEligibleAgents(accountId, opts?.excludeUserId);
    if (eligible.length === 0) {
      // No online agent with free capacity -> Waiting Queue (visible only to Admin)
      const prevId = conv.assignedAgentId;
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: {
          assignedAgentId: null,
          roundRobinActive: true,
          roundRobinRotateAt: null,
        },
      });
      if (prevId) {
        this.realtime.emitToUser(prevId, 'conversation:unassigned', {
          conversationId: conv.id,
        });
      }
      this.realtime.emitToAccount(accountId, 'conversation:updated', {
        conversationId: conv.id,
      });
      return;
    }

    let attempted: string[] = Array.isArray(conv.roundRobinAttemptedIds)
      ? (conv.roundRobinAttemptedIds as string[])
      : [];

    // Prefer eligible agents not yet attempted in the current cycle, sorted by least active chats
    let candidates = eligible.filter((a) => !attempted.includes(a.id));
    let needsAttention = conv.needsAttention;

    if (candidates.length === 0) {
      // Full cycle completed without reply -> flag Needs Attention and continue looping
      needsAttention = true;
      attempted = [];
      candidates = eligible.filter((a) => a.id !== conv.assignedAgentId);
      if (candidates.length === 0) {
        candidates = eligible;
      }
    }

    const chosen = candidates[0];
    const nextAttempted = Array.from(new Set([...attempted, chosen.id]));
    const rotateAt = new Date(Date.now() + (account.roundRobinTimeoutSeconds || 120) * 1000);
    const prevId = conv.assignedAgentId;
    const prevName = conv.assignedAgent?.fullName ?? null;

    await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        assignedAgentId: chosen.id,
        chatStartedAt: null,
        chatStartedById: null,
        chatStartedByName: null,
        roundRobinActive: true,
        roundRobinRotateAt: rotateAt,
        roundRobinAttemptedIds: nextAttempted,
        roundRobinCycleCount: opts?.isRotation
          ? { increment: 1 }
          : conv.roundRobinCycleCount,
        needsAttention,
      },
    });

    await this.recordTimelineEvent({
      conversationId: conv.id,
      accountId,
      eventType,
      fromUserId: prevId,
      fromUserName: prevName,
      toUserId: chosen.id,
      toUserName: chosen.fullName,
      note:
        eventType === 'ROUND_ROBIN_ROTATED'
          ? `No reply timeout — rotated from ${prevName ?? 'Queue'} to ${chosen.fullName}`
          : `Auto-assigned to ${chosen.fullName} (least active chats: ${chosen.activeCount})`,
    });

    await this.audit.log({
      accountId,
      actorUsername: 'round-robin-engine',
      actorRole: 'SYSTEM',
      action: eventType,
      category: 'ROUTING',
      targetType: 'Conversation',
      targetId: conv.id,
      previousValue: { assignedAgentId: prevId, assignedAgentName: prevName },
      newValue: { assignedAgentId: chosen.id, assignedAgentName: chosen.fullName, needsAttention },
    });

    if (prevId && prevId !== chosen.id) {
      this.realtime.emitToUser(prevId, 'conversation:unassigned', {
        conversationId: conv.id,
      });
    }
    this.realtime.emitToUser(chosen.id, 'conversation:assigned', {
      conversationId: conv.id,
    });
    this.realtime.emitToAccount(accountId, 'conversation:updated', {
      conversationId: conv.id,
    });
  }

  /** Runs every 5s to rotate unanswered Round-Robin chats */
  @Cron('*/5 * * * * *')
  async rotateTimedOutChats() {
    const now = new Date();
    const due = await this.prisma.conversation.findMany({
      where: {
        inboxChannel: 'primary',
        roundRobinActive: true,
        status: { not: 'closed' },
        roundRobinRotateAt: { lte: now },
      },
      take: 50,
    });

    for (const conv of due) {
      await this.assignNextEligibleAgent(conv.accountId, conv.id, 'ROUND_ROBIN_ROTATED', {
        isRotation: true,
      });
    }
  }

  async drainWaitingQueue(accountId: string) {
    const waiting = await this.prisma.conversation.findMany({
      where: {
        accountId,
        inboxChannel: 'primary',
        assignedAgentId: null,
        status: { not: 'closed' },
        roundRobinActive: true,
      },
      orderBy: { lastInboundAt: 'asc' },
      take: 30,
    });

    for (const conv of waiting) {
      await this.assignNextEligibleAgent(accountId, conv.id, 'ROUND_ROBIN_ASSIGNED');
    }
  }

  async reassignUnrepliedOnOffline(accountId: string, offlineUserId: string) {
    // Only unreplied chats (roundRobinActive === true) move immediately;
    // already-replied chats stay assigned to that agent for the 24h window.
    const pending = await this.prisma.conversation.findMany({
      where: {
        accountId,
        inboxChannel: 'primary',
        assignedAgentId: offlineUserId,
        roundRobinActive: true,
        status: { not: 'closed' },
      },
    });

    for (const conv of pending) {
      await this.assignNextEligibleAgent(accountId, conv.id, 'ROUND_ROBIN_ROTATED', {
        excludeUserId: offlineUserId,
        isRotation: true,
      });
    }
  }

  /** Lock chat to replying agent and cancel Round-Robin */
  async onHumanReply(conversationId: string, user: RequestUserContext) {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) return;

    const now = new Date();
    const shouldLockToActor =
      user.role === 'AGENT' || !conv.assignedAgentId;

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        ...(shouldLockToActor ? { assignedAgentId: user.userId } : {}),
        roundRobinActive: false,
        roundRobinRotateAt: null,
        needsAttention: false,
        lastReplyAt: now,
      },
    });
  }

  /** Manual transfer (Agent -> Agent, Admin -> Any with Override, TL -> Takeover or Group reassign) */
  async assignConversation(
    conversationId: string,
    targetUserId: string,
    caller: RequestUserContext,
    mode: 'TRANSFER' | 'TL_TAKEOVER' | 'ADMIN_OVERRIDE',
  ) {
    const [conv, targetUser, account] = await Promise.all([
      this.prisma.conversation.findUnique({
        where: { id: conversationId },
        include: { assignedAgent: { select: { id: true, fullName: true } } },
      }),
      this.prisma.user.findUnique({ where: { id: targetUserId } }),
      this.prisma.account.findUniqueOrThrow({ where: { id: caller.accountId } }),
    ]);

    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (!targetUser || targetUser.accountId !== caller.accountId || !targetUser.isActive) {
      throw new NotFoundException('Target user not found');
    }
    if (targetUser.pendingAdminApproval) {
      throw new ForbiddenException(
        'Cannot assign or route messages to an account waiting for Admin approval',
      );
    }

    if (caller.role === 'AGENT') {
      if (conv.assignedAgentId !== caller.userId) {
        throw new ForbiddenException('You can only transfer chats assigned to you');
      }
      if (mode !== 'TRANSFER') {
        throw new ForbiddenException('Agents can only perform normal transfers');
      }
    }

    if (caller.role === 'TEAM_LEADER') {
      // Ensure chat belongs to one of TL's groups (or TL themselves)
      const tlGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: caller.userId },
        select: { groupId: true },
      });
      const groupIds = tlGroups.map((g) => g.groupId);
      const groupUsers = await this.prisma.agentGroupMember.findMany({
        where: { groupId: { in: groupIds } },
        select: { userId: true },
      });
      const allowedIds = new Set([caller.userId, ...groupUsers.map((u) => u.userId)]);
      if (conv.assignedAgentId && !allowedIds.has(conv.assignedAgentId)) {
        throw new ForbiddenException('Chat is outside your group');
      }
    }

    // Enforce Global Active Chat Limit unless Admin Override
    const isAdminOverride = caller.role === 'ADMIN' && mode === 'ADMIN_OVERRIDE';
    if (!isAdminOverride && account.maxActiveChatsEnabled) {
      const targetActiveCount = await this.getActiveChatCount(targetUser.id);
      if (targetActiveCount >= account.maxActiveChatsPerAgent) {
        throw new BadRequestException(
          `${targetUser.fullName} has reached the active chat limit (${targetActiveCount}/${account.maxActiveChatsPerAgent})`,
        );
      }
    }

    const prevId = conv.assignedAgentId;
    const prevName = conv.assignedAgent?.fullName ?? null;
    const now = new Date();

    const keepStarted =
      mode === 'TL_TAKEOVER' || targetUser.id === prevId || targetUser.id === caller.userId;

    const updated = await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        assignedAgentId: targetUser.id,
        status: conv.status === 'closed' ? 'open' : conv.status,
        closedAt: null,
        closedById: null,
        closedByName: null,
        chatStartedAt: keepStarted ? (conv.chatStartedAt ?? now) : null,
        chatStartedById: keepStarted ? (conv.chatStartedById ?? caller.userId) : null,
        chatStartedByName: keepStarted ? (conv.chatStartedByName ?? caller.fullName) : null,
        roundRobinActive: false,
        roundRobinRotateAt: null,
        needsAttention: false,
      },
    });

    const eventType =
      mode === 'TL_TAKEOVER'
        ? 'TL_TAKEOVER'
        : isAdminOverride
          ? 'ADMIN_OVERRIDE'
          : 'MANUAL_TRANSFER';

    await this.recordTimelineEvent({
      conversationId: conv.id,
      accountId: caller.accountId,
      eventType,
      fromUserId: prevId,
      fromUserName: prevName,
      toUserId: targetUser.id,
      toUserName: targetUser.fullName,
      actorUserId: caller.userId,
      actorName: caller.fullName,
      note:
        mode === 'TL_TAKEOVER'
          ? `Team Leader ${caller.fullName} took over chat from ${prevName ?? 'Unassigned'}`
          : `${caller.fullName} assigned chat from ${prevName ?? 'Unassigned'} to ${targetUser.fullName}`,
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: eventType,
      category: 'ROUTING',
      targetType: 'Conversation',
      targetId: conv.id,
      previousValue: { assignedAgentId: prevId, assignedAgentName: prevName },
      newValue: { assignedAgentId: targetUser.id, assignedAgentName: targetUser.fullName },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    if (prevId && prevId !== targetUser.id) {
      this.realtime.emitToUser(prevId, 'conversation:unassigned', { conversationId: conv.id });
    }
    this.realtime.emitToUser(targetUser.id, 'conversation:assigned', { conversationId: conv.id });
    this.realtime.emitToAccount(caller.accountId, 'conversation:updated', {
      conversationId: conv.id,
    });

    // If previous agent freed a slot, drain waiting queue
    if (prevId && prevId !== targetUser.id) {
      await this.drainWaitingQueue(caller.accountId);
    }

    return updated;
  }

  async closeConversation(conversationId: string, caller: RequestUserContext) {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role === 'AGENT' && conv.assignedAgentId !== caller.userId) {
      throw new ForbiddenException('You can only close chats assigned to you');
    }

    const updated = await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        status: 'closed',
        closedAt: new Date(),
        closedById: caller.userId,
        closedByName: caller.fullName,
        chatStartedAt: null,
        chatStartedById: null,
        chatStartedByName: null,
        roundRobinActive: false,
        roundRobinRotateAt: null,
        needsAttention: false,
      },
    });

    await this.recordTimelineEvent({
      conversationId: conv.id,
      accountId: caller.accountId,
      eventType: 'CLOSED',
      actorUserId: caller.userId,
      actorName: caller.fullName,
      note: `Chat marked Closed/Resolved by ${caller.fullName}`,
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'CONVERSATION_CLOSED',
      category: 'INBOX',
      targetType: 'Conversation',
      targetId: conv.id,
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'conversation:updated', {
      conversationId: conv.id,
    });

    // Immediately fill the newly freed slot with any waiting queued chat
    await this.drainWaitingQueue(caller.accountId);

    return updated;
  }

  async recordTimelineEvent(input: {
    conversationId: string;
    accountId: string;
    eventType: string;
    fromUserId?: string | null;
    fromUserName?: string | null;
    toUserId?: string | null;
    toUserName?: string | null;
    actorUserId?: string | null;
    actorName?: string | null;
    note?: string | null;
  }) {
    const created = await this.prisma.conversationAssignmentEvent.create({
      data: {
        conversationId: input.conversationId,
        accountId: input.accountId,
        eventType: input.eventType,
        fromUserId: input.fromUserId ?? null,
        fromUserName: input.fromUserName ?? null,
        toUserId: input.toUserId ?? null,
        toUserName: input.toUserName ?? null,
        actorUserId: input.actorUserId ?? null,
        actorName: input.actorName ?? null,
        note: input.note ?? null,
      },
    });
    this.realtime.emitToAccount(input.accountId, 'conversation:timeline', {
      conversationId: input.conversationId,
      event: created,
    });
    return created;
  }

  /**
   * Official Meta Free-Entry Point (72h) Rule:
   * When a customer starts a chat from a Click-to-WhatsApp Ad or FB Page CTA (msg.referral),
   * the business MUST reply within 24 hours. That first business reply activates a 72-hour
   * Free-Entry Point window from the time of the reply.
   */
  async activateFreeEntryWindowIfEligible(conversationId: string, accountId: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        accountId: true,
        freeEntryPendingReferralAt: true,
        freeEntryExpiresAt: true,
      },
    });
    if (!conv || conv.accountId !== accountId || !conv.freeEntryPendingReferralAt) {
      return null;
    }

    const now = new Date();
    const pendingAgeMs = now.getTime() - conv.freeEntryPendingReferralAt.getTime();
    const within24h = pendingAgeMs >= 0 && pendingAgeMs <= 24 * 60 * 60 * 1000;

    if (!within24h) {
      // Missed the 24h window to reply to the referral -> forfeited per Meta policy
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: { freeEntryPendingReferralAt: null },
      });
      return null;
    }

    const freeEntryExpiresAt = new Date(now.getTime() + 72 * 60 * 60 * 1000);
    const updated = await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        freeEntryPendingReferralAt: null,
        freeEntryExpiresAt,
      },
    });

    await this.recordTimelineEvent({
      conversationId: conv.id,
      accountId,
      eventType: 'FREE_ENTRY_72H_ACTIVATED',
      note: 'First reply sent within 24h — official Meta 72h Free-Entry Ad Window is now active',
    });

    this.realtime.emitToAccount(accountId, 'conversation:updated', {
      conversationId: conv.id,
    });

    return updated;
  }
}
