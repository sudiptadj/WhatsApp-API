import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { hasModulePermission, maskMiddleFourDigits } from '@meadowkart/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSecret } from '../../common/crypto/encryption.util';
import { MetaApiError, metaMarkMessageRead } from '../whatsapp/meta-client';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';

@Controller('api/inbox')
export class InboxController {
  private readonly metaTypingThrottle = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private async getVisibleScope(caller: RequestUserContext): Promise<{
    whereScope: Record<string, unknown>;
    tlGroupMemberIds: string[] | null;
  }> {
    if (caller.role === 'ADMIN') {
      return { whereScope: { accountId: caller.accountId }, tlGroupMemberIds: null };
    }
    if (caller.pendingAdminApproval) {
      return {
        whereScope: { accountId: caller.accountId, id: '__pending_admin_approval__' },
        tlGroupMemberIds: null,
      };
    }
    if (caller.role === 'TEAM_LEADER') {
      const myGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: caller.userId },
        select: { groupId: true },
      });
      const groupMembers = await this.prisma.agentGroupMember.findMany({
        where: { groupId: { in: myGroups.map((g) => g.groupId) } },
        select: { userId: true },
      });
      const ids = Array.from(new Set([caller.userId, ...groupMembers.map((m) => m.userId)]));
      return {
        whereScope: { accountId: caller.accountId, assignedAgentId: { in: ids } },
        tlGroupMemberIds: ids,
      };
    }
    // Strict Agent chat isolation
    return {
      whereScope: { accountId: caller.accountId, assignedAgentId: caller.userId },
      tlGroupMemberIds: null,
    };
  }

  private maskContactForCaller<T extends { phone: string; phoneNormalized?: string }>(
    contact: T,
    maskEnabled: boolean,
    role: string,
  ): T {
    if (!maskEnabled || role !== 'AGENT') return contact;
    return {
      ...contact,
      phone: maskMiddleFourDigits(contact.phone),
      ...(contact.phoneNormalized !== undefined
        ? { phoneNormalized: maskMiddleFourDigits(contact.phoneNormalized) }
        : {}),
    };
  }

  private resolveConversationContact(conv: {
    id: string;
    contactId: string | null;
    customerPhone: string;
    customerPhoneNormalized: string;
    customerWaUserId: string | null;
    customerName: string | null;
    contact?: {
      id: string;
      phone: string;
      phoneNormalized: string;
      waUserId: string | null;
      name: string | null;
      email: string | null;
      tags: Array<{ tag: unknown }>;
      notes?: unknown[];
      customValues?: unknown[];
      deals?: unknown[];
    } | null;
  }) {
    if (conv.contact) {
      return {
        ...conv.contact,
        tags: conv.contact.tags.map((ct) => ct.tag),
      };
    }
    return {
      id: conv.contactId ?? `detached:${conv.id}`,
      phone: conv.customerPhone || '',
      phoneNormalized: conv.customerPhoneNormalized || '',
      waUserId: conv.customerWaUserId ?? null,
      name: conv.customerName || conv.customerPhone || 'Customer',
      email: null,
      tags: [],
      notes: [],
      customValues: [],
      deals: [],
      isContactDeleted: true,
    };
  }

  private getClosed24hRetentionCutoff(role: string, now: Date): Date | null {
    if (role === 'AGENT') {
      return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }
    if (role === 'TEAM_LEADER') {
      return new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    }
    return null;
  }

  private getClosed24hRetentionClause(role: string, now: Date): Record<string, unknown> | null {
    const cutoff = this.getClosed24hRetentionCutoff(role, now);
    if (!cutoff) return null;
    return {
      OR: [
        { lastMessageAt: { gte: cutoff } },
        { lastMessageAt: null, updatedAt: { gte: cutoff } },
      ],
    };
  }

  private get24hWindowFilters(now: Date) {
    const cutoff24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return {
      active: {
        OR: [
          { windowExpiresAt: { gt: now } },
          {
            windowExpiresAt: null,
            lastCustomerMessageAt: { gt: cutoff24h },
          },
        ],
      },
      expired: {
        OR: [
          { windowExpiresAt: { lte: now } },
          {
            windowExpiresAt: null,
            OR: [
              { lastCustomerMessageAt: null },
              { lastCustomerMessageAt: { lte: cutoff24h } },
            ],
          },
        ],
      },
    };
  }

  @Get('summary')
  async summary(@CurrentUser() caller: RequestUserContext) {
    const canReadInbox = hasModulePermission(
      caller.role,
      caller.permissions,
      'inbox',
      'read',
      Boolean(caller.pendingAdminApproval),
    );
    const canReadClosed24h = hasModulePermission(
      caller.role,
      caller.permissions,
      'closed_24h',
      'read',
      Boolean(caller.pendingAdminApproval),
    );
    if (!canReadInbox && !canReadClosed24h) {
      throw new ForbiddenException('Missing Inbox read permission');
    }
    const scope = await this.getVisibleScope(caller);
    const now = new Date();
    const { active, expired } = this.get24hWindowFilters(now);
    const retentionClause = this.getClosed24hRetentionClause(caller.role, now);

    const [
      totalPrimaryCount,
      needsAttentionCount,
      unreadCount,
      openCount,
      closedCount,
      expired24hCount,
      broadcastInboxCount,
    ] = await Promise.all([
      canReadInbox
        ? this.prisma.conversation.count({
            where: {
              ...scope.whereScope,
              inboxChannel: 'primary',
              AND: [active],
            },
          })
        : Promise.resolve(0),
      canReadInbox
        ? this.prisma.conversation.count({
            where: {
              ...scope.whereScope,
              inboxChannel: 'primary',
              status: { not: 'closed' },
              needsAttention: true,
              AND: [active],
            },
          })
        : Promise.resolve(0),
      canReadInbox
        ? this.prisma.conversation.count({
            where: {
              ...scope.whereScope,
              inboxChannel: 'primary',
              status: { not: 'closed' },
              chatStartedAt: null,
              AND: [active],
            },
          })
        : Promise.resolve(0),
      canReadInbox
        ? this.prisma.conversation.count({
            where: {
              ...scope.whereScope,
              inboxChannel: 'primary',
              status: { not: 'closed' },
              chatStartedAt: { not: null },
              AND: [active],
            },
          })
        : Promise.resolve(0),
      canReadInbox
        ? this.prisma.conversation.count({
            where: {
              ...scope.whereScope,
              inboxChannel: 'primary',
              status: 'closed',
              AND: [active],
            },
          })
        : Promise.resolve(0),
      canReadClosed24h
        ? this.prisma.conversation.count({
            where: {
              ...scope.whereScope,
              inboxChannel: 'primary',
              AND: [expired, ...(retentionClause ? [retentionClause] : [])],
            },
          })
        : Promise.resolve(0),
      hasModulePermission(caller.role, caller.permissions, 'broadcast_inbox', 'read')
        ? this.prisma.conversation.count({
            where: { accountId: caller.accountId, inboxChannel: 'broadcast' },
          })
        : Promise.resolve(0),
    ]);
    return {
      totalPrimaryCount,
      needsAttentionCount,
      unreadCount,
      openCount,
      closedCount,
      pendingCount: unreadCount,
      expired24hCount,
      broadcastInboxCount,
    };
  }

  @Get('conversations')
  async listConversations(
    @CurrentUser() caller: RequestUserContext,
    @Query('status') status?: string,
    @Query('filter') filter?: string,
    @Query('search') search?: string,
    @Query('channel') channel?: string,
    @Query('broadcastId') broadcastId?: string,
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
  ) {
    const isBroadcastChannel = channel === 'broadcast';
    const isClosed24hRequest =
      !isBroadcastChannel && (filter === 'expired_24h' || status === 'expired_24h');
    if (isBroadcastChannel) {
      if (
        !hasModulePermission(
          caller.role,
          caller.permissions,
          'broadcast_inbox',
          'read',
          Boolean(caller.pendingAdminApproval),
        )
      ) {
        throw new ForbiddenException('Missing Broadcast Inbox read permission');
      }
    } else if (isClosed24hRequest) {
      if (
        !hasModulePermission(
          caller.role,
          caller.permissions,
          'closed_24h',
          'read',
          Boolean(caller.pendingAdminApproval),
        )
      ) {
        throw new ForbiddenException('Missing 24h Closed Messages read permission');
      }
    } else if (
      !hasModulePermission(
        caller.role,
        caller.permissions,
        'inbox',
        'read',
        Boolean(caller.pendingAdminApproval),
      )
    ) {
      throw new ForbiddenException('Missing Inbox read permission');
    }

    const [account, scope] = await Promise.all([
      this.prisma.account.findUniqueOrThrow({ where: { id: caller.accountId } }),
      this.getVisibleScope(caller),
    ]);

    const where: Record<string, unknown> = isBroadcastChannel
      ? { accountId: caller.accountId }
      : { ...scope.whereScope, inboxChannel: 'primary' };

    if (isBroadcastChannel) {
      if (filter === 'replied') {
        where.inboxChannel = 'primary';
        where.promotedFromBroadcastAt = { not: null };
      } else {
        where.inboxChannel = 'broadcast';
      }
      if (broadcastId) where.lastBroadcastId = broadcastId;
    } else {
      const now = new Date();
      const { active, expired } = this.get24hWindowFilters(now);
      const andClauses: Record<string, unknown>[] = [];

      if (filter === 'expired_24h' || status === 'expired_24h') {
        andClauses.push(expired);
        const retentionClause = this.getClosed24hRetentionClause(caller.role, now);
        if (retentionClause) {
          andClauses.push(retentionClause);
        }
      } else if (filter === 'unread' || status === 'unread') {
        where.status = { not: 'closed' };
        where.chatStartedAt = null;
        andClauses.push(active);
      } else if (status === 'open') {
        where.status = { not: 'closed' };
        where.chatStartedAt = { not: null };
        andClauses.push(active);
      } else if (filter === 'needs_attention') {
        where.status = { not: 'closed' };
        where.needsAttention = true;
        andClauses.push(active);
      } else if (status === 'closed') {
        where.status = 'closed';
        andClauses.push(active);
      } else {
        // 'all' includes Unread + Open + Urgent + Closed within Meta 24h validity
        andClauses.push(active);
      }

      // Calendar date filtering is Admin-only
      if (caller.role === 'ADMIN') {
        const parsedFrom = fromRaw ? new Date(fromRaw) : null;
        const parsedTo = toRaw ? new Date(toRaw) : null;
        const validFrom = parsedFrom && !Number.isNaN(parsedFrom.getTime()) ? parsedFrom : null;
        const validTo = parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : null;
        if (validFrom || validTo) {
          const range: { gte?: Date; lte?: Date } = {
            ...(validFrom ? { gte: validFrom } : {}),
            ...(validTo ? { lte: validTo } : {}),
          };
          andClauses.push({
            OR: [
              { lastMessageAt: range },
              { lastMessageAt: null, updatedAt: range },
            ],
          });
        }
      }

      if (andClauses.length > 0) {
        where.AND = andClauses;
      }
      if (filter === 'unassigned' && caller.role === 'ADMIN') where.assignedAgentId = null;
    }

    const rows = await this.prisma.conversation.findMany({
      where,
      include: {
        contact: {
          include: {
            tags: { include: { tag: true } },
          },
        },
        assignedAgent: {
          select: { id: true, fullName: true, role: true },
        },
        assignmentEvents: {
          where: { eventType: 'CLOSED' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { actorUserId: true, actorName: true },
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { senderType: true, status: true, contentType: true },
        },
      },
      orderBy: isBroadcastChannel
        ? [{ lastBroadcastAt: 'desc' }, { updatedAt: 'desc' }]
        : [{ needsAttention: 'desc' }, { lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      take: 300,
    });

    const q = search?.trim().toLowerCase();
    const qDigits = q ? q.replace(/\D/g, '') : '';
    const filtered = rows.filter((c) => {
      if (!q) return true;
      const contactName = c.contact?.name ?? c.customerName;
      const contactPhone = c.contact?.phone ?? c.customerPhone ?? '';
      const nameMatch = contactName?.toLowerCase().includes(q);
      const msgMatch = c.lastMessageText?.toLowerCase().includes(q);
      const bcastMatch = c.lastBroadcastName?.toLowerCase().includes(q);
      // Do NOT allow agents to search unmasked digits when masking is enabled
      const canSearchPhone = !account.numberMaskingEnabled || caller.role !== 'AGENT';
      const phoneMatch = canSearchPhone
        ? contactPhone.toLowerCase().includes(q) ||
          (qDigits.length >= 3 && contactPhone.replace(/\D/g, '').includes(qDigits))
        : false;
      return Boolean(nameMatch || msgMatch || bcastMatch || phoneMatch);
    });

    return filtered.map((c) => ({
      id: c.id,
      inboxChannel: c.inboxChannel,
      lastBroadcastId: c.lastBroadcastId,
      lastBroadcastName: c.lastBroadcastName,
      lastBroadcastAt: c.lastBroadcastAt,
      promotedFromBroadcastAt: c.promotedFromBroadcastAt,
      status: c.status,
      assignedAgentId: c.assignedAgentId,
      assignedAgent: c.assignedAgent,
      lastMessageText: c.lastMessageText,
      lastMessageAt: c.lastMessageAt,
      lastMessageSenderType: c.messages?.[0]?.senderType ?? null,
      lastMessageStatus: c.messages?.[0]?.status ?? null,
      unreadCount: c.unreadCount,
      lastInboundAt: c.lastInboundAt,
      lastCustomerMessageAt: c.lastCustomerMessageAt,
      lastReplyAt: c.lastReplyAt,
      windowExpiresAt: c.windowExpiresAt,
      freeEntryPendingReferralAt: c.freeEntryPendingReferralAt,
      freeEntryExpiresAt: c.freeEntryExpiresAt,
      referralSourceType: c.referralSourceType,
      referralSourceId: c.referralSourceId,
      referralHeadline: c.referralHeadline,
      referralBody: c.referralBody,
      referralSourceUrl: c.referralSourceUrl,
      closedAt: c.closedAt,
      closedById: c.closedById ?? (c.status === 'closed' ? c.assignmentEvents?.[0]?.actorUserId ?? null : null),
      closedByName: c.closedByName ?? (c.status === 'closed' ? c.assignmentEvents?.[0]?.actorName ?? null : null),
      chatStartedAt: c.chatStartedAt,
      chatStartedById: c.chatStartedById,
      chatStartedByName: c.chatStartedByName,
      needsAttention: c.needsAttention,
      roundRobinActive: c.roundRobinActive,
      roundRobinRotateAt: c.roundRobinRotateAt,
      // Round-Robin count visible ONLY to Admin
      ...(caller.role === 'ADMIN' ? { roundRobinCycleCount: c.roundRobinCycleCount } : {}),
      aiAutoreplyDisabled: c.aiAutoreplyDisabled,
      aiHandoffSummary: c.aiHandoffSummary,
      contact: this.maskContactForCaller(
        this.resolveConversationContact(c),
        account.numberMaskingEnabled,
        caller.role,
      ),
    }));
  }

  private async markCustomerMessagesRead(
    accountId: string,
    conversationId: string,
  ): Promise<{ metaSynced: boolean; metaError?: string; metaErrorCode?: number }> {
    await this.prisma.conversation.updateMany({
      where: { id: conversationId, accountId, unreadCount: { gt: 0 } },
      data: { unreadCount: 0 },
    });

    const latestUnreadInbound = await this.prisma.message.findFirst({
      where: {
        conversationId,
        senderType: 'customer',
        status: { not: 'read' },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, messageId: true },
    });

    let metaSynced = true;
    let metaError: string | undefined;
    let metaErrorCode: number | undefined;

    if (latestUnreadInbound) {
      const wamid = latestUnreadInbound.messageId;
      const isMetaWamid = Boolean(
        wamid && !wamid.startsWith('sim_') && !wamid.startsWith('local_') && !wamid.startsWith('ai_'),
      );

      if (wamid && isMetaWamid) {
        const cfg = await this.prisma.whatsAppConfig.findUnique({ where: { accountId } });
        if (cfg && cfg.status === 'connected' && cfg.phoneNumberId && cfg.accessToken) {
          try {
            await metaMarkMessageRead({
              phoneNumberId: cfg.phoneNumberId,
              accessToken: decryptSecret(cfg.accessToken),
              messageId: wamid,
            });
          } catch (err) {
            metaSynced = false;
            metaError = err instanceof Error ? err.message : 'Meta read receipt failed';
            if (err instanceof MetaApiError && typeof err.code === 'number') {
              metaErrorCode = err.code;
            }
          }
        }
      }

      // Always reflect Read (Blue Tick) in CRM Inbox once Agent/TL/Admin clicks Start Chat
      await this.prisma.message.updateMany({
        where: {
          conversationId,
          senderType: 'customer',
          status: { not: 'read' },
        },
        data: { status: 'read' },
      });
      this.realtime.emitToAccount(accountId, 'conversation:updated', { conversationId });
    }

    return { metaSynced, metaError, metaErrorCode };
  }

  @Get('conversations/:id')
  async getConversation(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Query('silent') silent?: string,
  ) {
    const [account, scope, conv] = await Promise.all([
      this.prisma.account.findUniqueOrThrow({ where: { id: caller.accountId } }),
      this.getVisibleScope(caller),
      this.prisma.conversation.findUnique({
        where: { id },
        include: {
          contact: {
            include: {
              tags: { include: { tag: true } },
              notes: {
                include: { user: { select: { id: true, fullName: true } } },
                orderBy: { createdAt: 'desc' },
              },
              customValues: { include: { customField: true } },
              deals: { include: { stage: true } },
            },
          },
          assignedAgent: { select: { id: true, fullName: true, role: true } },
          messages: {
            include: { reactions: true },
            orderBy: { createdAt: 'desc' },
            take: 300,
          },
          assignmentEvents: {
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
    ]);

    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException(
        'Your account is waiting for Admin approval. No messages are available yet.',
      );
    }

    if (conv.inboxChannel === 'broadcast') {
      if (!hasModulePermission(caller.role, caller.permissions, 'broadcast_inbox', 'read')) {
        throw new ForbiddenException('Missing Broadcast Inbox read permission');
      }
    } else {
      const now = new Date();
      const cutoff24hMs = now.getTime() - 24 * 60 * 60 * 1000;
      const isExpired24h = conv.windowExpiresAt
        ? conv.windowExpiresAt.getTime() <= now.getTime()
        : !conv.lastCustomerMessageAt || conv.lastCustomerMessageAt.getTime() <= cutoff24hMs;

      if (isExpired24h) {
        if (
          !hasModulePermission(
            caller.role,
            caller.permissions,
            'closed_24h',
            'read',
            Boolean(caller.pendingAdminApproval),
          )
        ) {
          throw new ForbiddenException('Missing 24h Closed Messages read permission');
        }
        const retentionCutoff = this.getClosed24hRetentionCutoff(caller.role, now);
        if (retentionCutoff) {
          const refTime = (conv.lastMessageAt ?? conv.updatedAt).getTime();
          if (refTime < retentionCutoff.getTime()) {
            throw new ForbiddenException(
              caller.role === 'AGENT'
                ? 'Agents can only view 24h Closed Messages from the last 30 days'
                : 'Team Leaders can only view 24h Closed Messages from the last 60 days',
            );
          }
        }
      } else if (
        !hasModulePermission(
          caller.role,
          caller.permissions,
          'inbox',
          'read',
          Boolean(caller.pendingAdminApproval),
        )
      ) {
        throw new ForbiddenException('Missing Inbox read permission');
      }

      if (caller.role === 'AGENT' && conv.assignedAgentId !== caller.userId) {
        throw new ForbiddenException('This chat is not assigned to you');
      }
      if (
        caller.role === 'TEAM_LEADER' &&
        scope.tlGroupMemberIds &&
        (!conv.assignedAgentId || !scope.tlGroupMemberIds.includes(conv.assignedAgentId))
      ) {
        throw new ForbiddenException('This chat is outside your supervised groups');
      }
    }

    // Mark unread count reset & send WhatsApp read receipt (double blue tick) ONLY after agent has clicked Start Chat!
    if (
      silent !== '1' &&
      conv.inboxChannel === 'primary' &&
      conv.chatStartedAt &&
      conv.status !== 'closed'
    ) {
      void this.markCustomerMessagesRead(caller.accountId, conv.id).catch(() => undefined);
    }

    return {
      id: conv.id,
      inboxChannel: conv.inboxChannel,
      lastBroadcastId: conv.lastBroadcastId,
      lastBroadcastName: conv.lastBroadcastName,
      lastBroadcastAt: conv.lastBroadcastAt,
      promotedFromBroadcastAt: conv.promotedFromBroadcastAt,
      status: conv.status,
      assignedAgentId: conv.assignedAgentId,
      assignedAgent: conv.assignedAgent,
      lastCustomerMessageAt: conv.lastCustomerMessageAt,
      windowExpiresAt: conv.windowExpiresAt,
      freeEntryPendingReferralAt: conv.freeEntryPendingReferralAt,
      freeEntryExpiresAt: conv.freeEntryExpiresAt,
      referralSourceType: conv.referralSourceType,
      referralSourceId: conv.referralSourceId,
      referralHeadline: conv.referralHeadline,
      referralBody: conv.referralBody,
      referralSourceUrl: conv.referralSourceUrl,
      closedAt: conv.closedAt,
      closedById:
        conv.closedById ??
        (conv.status === 'closed'
          ? [...conv.assignmentEvents].reverse().find((e) => e.eventType === 'CLOSED')?.actorUserId ?? null
          : null),
      closedByName:
        conv.closedByName ??
        (conv.status === 'closed'
          ? [...conv.assignmentEvents].reverse().find((e) => e.eventType === 'CLOSED')?.actorName ?? null
          : null),
      chatStartedAt: conv.chatStartedAt,
      chatStartedById: conv.chatStartedById,
      chatStartedByName: conv.chatStartedByName,
      needsAttention: conv.needsAttention,
      roundRobinActive: conv.roundRobinActive,
      roundRobinRotateAt: conv.roundRobinRotateAt,
      ...(caller.role === 'ADMIN' ? { roundRobinCycleCount: conv.roundRobinCycleCount } : {}),
      aiAutoreplyDisabled: conv.aiAutoreplyDisabled,
      aiHandoffSummary: conv.aiHandoffSummary,
      contact: this.maskContactForCaller(
        this.resolveConversationContact(conv),
        account.numberMaskingEnabled,
        caller.role,
      ),
      messages: [...conv.messages].reverse(),
      assignmentEvents: conv.assignmentEvents,
    };
  }

  @Post('conversations/:id/read')
  @RequirePermission('inbox', 'read')
  async markRead(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
  ) {
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException('Account is waiting for Admin approval (read-only mode)');
    }
    const scope = await this.getVisibleScope(caller);
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException(
        'Your account is waiting for Admin approval. No messages are available yet.',
      );
    }
    if (caller.role === 'AGENT' && conv.assignedAgentId !== caller.userId) {
      throw new ForbiddenException('This chat is not assigned to you');
    }
    if (
      caller.role === 'TEAM_LEADER' &&
      scope.tlGroupMemberIds &&
      (!conv.assignedAgentId || !scope.tlGroupMemberIds.includes(conv.assignedAgentId))
    ) {
      throw new ForbiddenException('This chat is outside your supervised groups');
    }
    if (conv.chatStartedAt && conv.status !== 'closed') {
      await this.markCustomerMessagesRead(caller.accountId, conv.id);
    }
    return { ok: true };
  }

  /** Trigger live team typing in CRM + official Meta WhatsApp typing_indicator to customer */
  @Post('conversations/:id/typing')
  @RequirePermission('inbox', 'write')
  async typingIndicator(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() body?: { isTyping?: boolean },
  ) {
    const scope = await this.getVisibleScope(caller);
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException(
        'Your account is waiting for Admin approval. No messages are available yet.',
      );
    }
    if (caller.role === 'AGENT' && conv.assignedAgentId && conv.assignedAgentId !== caller.userId) {
      throw new ForbiddenException('This chat is not assigned to you');
    }
    if (
      caller.role === 'TEAM_LEADER' &&
      scope.tlGroupMemberIds &&
      conv.assignedAgentId &&
      !scope.tlGroupMemberIds.includes(conv.assignedAgentId)
    ) {
      throw new ForbiddenException('This chat is outside your supervised groups');
    }

    const isTyping = body?.isTyping !== false;
    const senderType = caller.role === 'TEAM_LEADER' ? 'team_leader' : 'agent';

    this.realtime.emitToAccount(caller.accountId, 'conversation:typing', {
      conversationId: conv.id,
      userId: caller.userId,
      actorName: caller.fullName,
      senderType,
      isTyping,
    });

    // Enforce exact flow: Blue Tick (Start Chat) MUST come first, then Meta typing_indicator
    let metaTypingSynced = true;
    let metaError: string | undefined;
    if (isTyping && conv.chatStartedAt && conv.status !== 'closed') {
      const nowMs = Date.now();
      const prevSent = this.metaTypingThrottle.get(conv.id) ?? 0;
      if (nowMs - prevSent >= 18_000) {
        const latestCustomerMsg = await this.prisma.message.findFirst({
          where: { conversationId: conv.id, senderType: 'customer' },
          orderBy: { createdAt: 'desc' },
          select: { messageId: true },
        });
        const wamid = latestCustomerMsg?.messageId;
        const isMetaWamid = Boolean(
          wamid && !wamid.startsWith('sim_') && !wamid.startsWith('local_') && !wamid.startsWith('ai_'),
        );
        if (wamid && isMetaWamid) {
          const cfg = await this.prisma.whatsAppConfig.findUnique({
            where: { accountId: caller.accountId },
          });
          if (cfg && cfg.status === 'connected' && cfg.phoneNumberId && cfg.accessToken) {
            try {
              await metaMarkMessageRead({
                phoneNumberId: cfg.phoneNumberId,
                accessToken: decryptSecret(cfg.accessToken),
                messageId: wamid,
                typing: true,
              });
              this.metaTypingThrottle.set(conv.id, nowMs);
            } catch (err) {
              metaTypingSynced = false;
              metaError = err instanceof Error ? err.message : 'Meta typing indicator failed';
            }
          }
        }
      }
    }

    return { ok: true, metaTypingSynced, metaError };
  }

  /** Agent / TL / Admin clicks "Start Chat" (Intervene) to unlock composer & accept the chat */
  @Post('conversations/:id/start-chat')
  @RequirePermission('inbox', 'write')
  async startChat(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const scope = await this.getVisibleScope(caller);
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException(
        'Your account is waiting for Admin approval. No messages are available yet.',
      );
    }
    if (caller.role === 'AGENT' && conv.assignedAgentId && conv.assignedAgentId !== caller.userId) {
      throw new ForbiddenException('This chat is assigned to another agent');
    }
    if (
      caller.role === 'TEAM_LEADER' &&
      scope.tlGroupMemberIds &&
      conv.assignedAgentId &&
      !scope.tlGroupMemberIds.includes(conv.assignedAgentId)
    ) {
      throw new ForbiddenException('This chat is outside your supervised groups');
    }

    const now = new Date();
    const updated = await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        inboxChannel: 'primary',
        status: 'open',
        closedAt: null,
        closedById: null,
        closedByName: null,
        chatStartedAt: now,
        chatStartedById: caller.userId,
        chatStartedByName: caller.fullName,
        assignedAgentId: conv.assignedAgentId ?? caller.userId,
        roundRobinActive: false,
        roundRobinRotateAt: null,
        needsAttention: false,
      },
    });

    const timelineEvent = await this.prisma.conversationAssignmentEvent.create({
      data: {
        conversationId: conv.id,
        accountId: caller.accountId,
        eventType: 'CHAT_STARTED',
        actorUserId: caller.userId,
        actorName: caller.fullName,
        toUserId: caller.userId,
        toUserName: caller.fullName,
        note: `Chat started by ${caller.fullName}`,
      },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'INBOX_CHAT_STARTED',
      category: 'INBOX',
      targetType: 'Conversation',
      targetId: conv.id,
      metadata: { startedBy: caller.fullName },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    // Send WhatsApp Blue Tick (read receipt) ONLY when agent explicitly clicks Start Chat!
    const readResult = await this.markCustomerMessagesRead(caller.accountId, conv.id).catch(
      () => ({ metaSynced: false, metaError: 'Failed to sync read receipt' }),
    );

    this.realtime.emitToAccount(caller.accountId, 'conversation:timeline', {
      conversationId: conv.id,
      event: timelineEvent,
    });
    this.realtime.emitToAccount(caller.accountId, 'conversation:updated', {
      conversationId: conv.id,
    });

    return {
      ...updated,
      metaReadSynced: readResult.metaSynced,
      metaError: readResult.metaError ?? null,
    };
  }

  @Patch('conversations/:id/notes')
  @RequirePermission('inbox', 'write')
  async addNote(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() body: { noteText: string },
  ) {
    if (!body.noteText?.trim()) throw new BadRequestException('Note text required');
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException(
        'Your account is waiting for Admin approval. No messages are available yet.',
      );
    }
    if (!conv.contactId) {
      throw new BadRequestException(
        'This contact was deleted from Contacts. Re-add the contact to attach notes.',
      );
    }
    return this.prisma.contactNote.create({
      data: {
        contactId: conv.contactId,
        userId: caller.userId,
        noteText: body.noteText.trim(),
      },
      include: { user: { select: { id: true, fullName: true } } },
    });
  }

  /** Strictly Admin-Only delete */
  @Delete('conversations/:id')
  @Roles('ADMIN')
  async deleteConversation(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException(
        'Your account is waiting for Admin approval. No messages are available yet.',
      );
    }
    await this.prisma.conversation.delete({ where: { id } });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'CONVERSATION_DELETED_BY_ADMIN',
      category: 'INBOX',
      targetType: 'Conversation',
      targetId: id,
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'conversation:deleted', { conversationId: id });
    return { ok: true };
  }

  /** Move conversation from Broadcast Inbox to Primary Inbox */
  @Post('conversations/:id/promote')
  @RequirePermission('broadcast_inbox', 'write')
  async promoteToPrimary(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }
    if (caller.role !== 'ADMIN' && caller.pendingAdminApproval) {
      throw new ForbiddenException(
        'Your account is waiting for Admin approval. No messages are available yet.',
      );
    }
    const now = new Date();
    await this.prisma.conversation.update({
      where: { id },
      data: {
        inboxChannel: 'primary',
        status: 'open',
        promotedFromBroadcastAt: now,
      },
    });
    await this.prisma.conversationAssignmentEvent.create({
      data: {
        conversationId: id,
        accountId: caller.accountId,
        eventType: 'PROMOTED_FROM_BROADCAST',
        actorUserId: caller.userId,
        actorName: caller.fullName,
        note: `Manually moved from Broadcast Inbox to Primary Inbox by ${caller.fullName}`,
      },
    });
    this.realtime.emitToAccount(caller.accountId, 'conversation:promoted', { conversationId: id });
    this.realtime.emitToAccount(caller.accountId, 'broadcast_inbox:updated', { conversationId: id });
    return { ok: true };
  }
}

@Controller('api/quick-replies')
export class QuickRepliesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get()
  @RequirePermission('quick_replies', 'read')
  async list(
    @CurrentUser() caller: RequestUserContext,
    @Query('search') search?: string,
    @Query('category') category?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const createdAt: { gte?: Date; lte?: Date } = {};
    if (from) {
      const d = new Date(from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (to) {
      const d = new Date(to);
      if (!Number.isNaN(d.getTime())) createdAt.lte = d;
    }
    const q = search?.trim();
    const cat = category?.trim().toLowerCase();

    const rows = await this.prisma.quickReply.findMany({
      where: {
        accountId: caller.accountId,
        ...(createdAt.gte || createdAt.lte ? { createdAt } : {}),
        ...(cat && cat !== 'all' ? { category: cat } : {}),
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: 'insensitive' } },
                { shortcut: { contains: q, mode: 'insensitive' } },
                { contentText: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      ...(caller.role === 'ADMIN'
        ? {
            include: {
              user: {
                select: { id: true, fullName: true, role: true, username: true, email: true },
              },
            },
          }
        : {}),
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((r) => {
      const withUser = r as typeof r & {
        user?: {
          id: string;
          fullName: string;
          role: string;
          username: string | null;
          email: string | null;
        } | null;
      };
      return {
        id: r.id,
        accountId: r.accountId,
        userId: r.userId,
        title: r.title,
        shortcut: r.shortcut,
        category: r.category,
        kind: r.kind,
        contentText: r.contentText,
        mediaUrl: r.mediaUrl,
        mediaType: r.mediaType,
        filename: r.filename,
        interactivePayload: r.interactivePayload,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        ...(caller.role === 'ADMIN' ? { createdBy: withUser.user ?? null } : {}),
      };
    });
  }

  /** Anyone with quick_replies Write permission can create Saved Quick Reply templates */
  @Post()
  @RequirePermission('quick_replies', 'write')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      title: string;
      shortcut?: string;
      category?: string;
      kind?: 'text' | 'interactive';
      contentText?: string;
      mediaUrl?: string;
      mediaType?: string;
      filename?: string;
      interactivePayload?: Record<string, unknown>;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('Title is required');
    if (!body.contentText?.trim() && !body.mediaUrl?.trim()) {
      throw new BadRequestException('Message text or media attachment is required');
    }
    const normalizedShortcut = body.shortcut
      ?.trim()
      .replace(/^\/+/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');

    const created = await this.prisma.quickReply.create({
      data: {
        accountId: caller.accountId,
        userId: caller.userId,
        title: body.title.trim(),
        shortcut: normalizedShortcut || null,
        category: (body.category || 'general').trim().toLowerCase(),
        kind: body.kind ?? 'text',
        contentText: body.contentText?.trim() || null,
        mediaUrl: body.mediaUrl?.trim() || null,
        mediaType: body.mediaType?.trim() || null,
        filename: body.filename?.trim() || null,
        interactivePayload: (body.interactivePayload as object) ?? undefined,
      },
      include: {
        user: {
          select: { id: true, fullName: true, role: true, username: true, email: true },
        },
      },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'QUICK_REPLY_CREATED',
      category: 'QUICK_REPLIES',
      targetType: 'QuickReply',
      targetId: created.id,
      metadata: { title: created.title, shortcut: created.shortcut, category: created.category },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'quick_replies:updated', { id: created.id });

    return {
      id: created.id,
      accountId: created.accountId,
      userId: created.userId,
      title: created.title,
      shortcut: created.shortcut,
      category: created.category,
      kind: created.kind,
      contentText: created.contentText,
      mediaUrl: created.mediaUrl,
      mediaType: created.mediaType,
      filename: created.filename,
      interactivePayload: created.interactivePayload,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
      ...(caller.role === 'ADMIN' ? { createdBy: created.user ?? null } : {}),
    };
  }

  /** Strictly Admin-Only delete — TL and Agent cannot delete */
  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const existing = await this.prisma.quickReply.findFirst({
      where: { id, accountId: caller.accountId },
    });
    if (!existing) throw new NotFoundException('Quick reply not found');

    await this.prisma.quickReply.delete({ where: { id: existing.id } });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'QUICK_REPLY_DELETED_BY_ADMIN',
      category: 'QUICK_REPLIES',
      targetType: 'QuickReply',
      targetId: existing.id,
      metadata: { title: existing.title },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'quick_replies:updated', {
      id: existing.id,
      deleted: true,
    });
    return { ok: true };
  }
}

@Module({
  controllers: [InboxController, QuickRepliesController],
})
export class InboxModule {}
