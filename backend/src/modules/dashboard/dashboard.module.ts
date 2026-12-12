import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Module,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { maskMiddleFourDigits } from '@meadowkart/shared';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';

@Controller('api/dashboard')
export class DashboardController {
  constructor(private readonly prisma: PrismaService) {}

  private async getScopeAgentIds(caller: RequestUserContext): Promise<string[] | null> {
    if (caller.role === 'ADMIN') return null;
    if (caller.pendingAdminApproval) return ['__pending_admin_approval__'];
    if (caller.role === 'TEAM_LEADER') {
      const myGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: caller.userId },
        select: { groupId: true },
      });
      const groupMembers = await this.prisma.agentGroupMember.findMany({
        where: { groupId: { in: myGroups.map((g) => g.groupId) } },
        select: { userId: true },
      });
      return Array.from(new Set([caller.userId, ...groupMembers.map((m) => m.userId)]));
    }
    return [caller.userId];
  }

  private toLocalYmd(d: Date, tzOffsetMinutes: number): string {
    return new Date(d.getTime() - tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
  }

  @Get('overview')
  @RequirePermission('dashboard', 'read')
  async overview(
    @CurrentUser() caller: RequestUserContext,
    @Query('days') daysRaw?: string,
    @Query('preset') preset?: string,
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
    @Query('fromDate') fromDateRaw?: string,
    @Query('toDate') toDateRaw?: string,
    @Query('tzOffsetMinutes') tzRaw?: string,
  ) {
    const tzParsed = Number(tzRaw);
    const tzOffsetMinutes =
      Number.isFinite(tzParsed) && tzParsed >= -840 && tzParsed <= 840 ? tzParsed : 0;

    const isAllTime = preset === 'all_time' && !fromRaw;
    let since: Date | undefined;
    let until: Date | undefined;

    if (!isAllTime) {
      const parsedFrom = fromRaw ? new Date(fromRaw) : null;
      const parsedTo = toRaw ? new Date(toRaw) : null;
      if (parsedFrom && !Number.isNaN(parsedFrom.getTime())) {
        since = parsedFrom;
        until = parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : new Date();
      } else {
        const days = Math.min(Math.max(Number(daysRaw ?? 15), 1), 90);
        since = new Date(Date.now() - (days - 1) * 86_400_000);
        until = new Date();
      }
    }

    const scopeAgentIds = await this.getScopeAgentIds(caller);
    const convWhere = scopeAgentIds
      ? { accountId: caller.accountId, inboxChannel: 'primary', assignedAgentId: { in: scopeAgentIds } }
      : { accountId: caller.accountId, inboxChannel: 'primary' };

    const contactWhere = scopeAgentIds
      ? {
          accountId: caller.accountId,
          conversations: {
            some: { accountId: caller.accountId, assignedAgentId: { in: scopeAgentIds } },
          },
        }
      : { accountId: caller.accountId };

    const dealWhere = scopeAgentIds
      ? {
          accountId: caller.accountId,
          OR: [
            { assignedTo: { in: scopeAgentIds } },
            { conversation: { assignedAgentId: { in: scopeAgentIds } } },
          ],
        }
      : { accountId: caller.accountId };

    const createdAtFilter =
      since || until
        ? {
            createdAt: {
              ...(since ? { gte: since } : {}),
              ...(until ? { lte: until } : {}),
            },
          }
        : {};

    const messageWhere = scopeAgentIds
      ? {
          conversation: { accountId: caller.accountId },
          OR: [
            { conversation: { assignedAgentId: { in: scopeAgentIds } } },
            { senderId: { in: scopeAgentIds } },
          ],
          ...createdAtFilter,
        }
      : {
          conversation: { accountId: caller.accountId },
          ...createdAtFilter,
        };

    const userWhere = scopeAgentIds
      ? { accountId: caller.accountId, id: { in: scopeAgentIds }, isActive: true }
      : { accountId: caller.accountId, isActive: true };

    const [
      account,
      totalContacts,
      openConversations,
      needsAttentionCount,
      needsAttentionList,
      unassignedWaitingCount,
      deals,
      messagesInRange,
      recentBroadcasts,
      onlineUsers,
      recentAudit,
      waConfig,
      recentQuickReplies,
      recentMediaUploads,
      recentTemplates,
      recentConversations,
    ] = await Promise.all([
      this.prisma.account.findUnique({
        where: { id: caller.accountId },
        select: { numberMaskingEnabled: true },
      }),
      this.prisma.contact.count({ where: contactWhere }),
      this.prisma.conversation.count({ where: { ...convWhere, status: { not: 'closed' } } }),
      this.prisma.conversation.count({
        where: { ...convWhere, status: { not: 'closed' }, needsAttention: true },
      }),
      this.prisma.conversation.findMany({
        where: { ...convWhere, status: { not: 'closed' }, needsAttention: true },
        include: {
          contact: { select: { id: true, name: true, phone: true } },
          assignedAgent: { select: { id: true, fullName: true } },
        },
        orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
        take: 4,
      }),
      caller.role === 'ADMIN'
        ? this.prisma.conversation.count({
            where: {
              accountId: caller.accountId,
              inboxChannel: 'primary',
              assignedAgentId: null,
              status: { not: 'closed' },
            },
          })
        : Promise.resolve(0),
      this.prisma.deal.findMany({
        where: dealWhere,
        select: { value: true, status: true },
      }),
      this.prisma.message.findMany({
        where: messageWhere,
        select: { createdAt: true, senderType: true },
        orderBy: { createdAt: 'asc' },
      }),
      caller.role === 'ADMIN'
        ? this.prisma.broadcast.findMany({
            where: { accountId: caller.accountId },
            orderBy: { createdAt: 'desc' },
            take: 4,
          })
        : caller.role === 'TEAM_LEADER' && scopeAgentIds
          ? this.prisma.broadcast.findMany({
              where: { accountId: caller.accountId, userId: { in: scopeAgentIds } },
              orderBy: { createdAt: 'desc' },
              take: 4,
            })
          : Promise.resolve([]),
      this.prisma.user.findMany({
        where: userWhere,
        include: { sessions: { where: { isActive: true }, select: { id: true } } },
        take: 25,
      }),
      caller.role === 'ADMIN'
        ? this.prisma.auditLog.findMany({
            where: { accountId: caller.accountId },
            orderBy: { createdAt: 'desc' },
            take: 12,
          })
        : Promise.resolve([]),
      this.prisma.whatsAppConfig.findUnique({
        where: { accountId: caller.accountId },
        select: { status: true, phoneNumberId: true },
      }),
      caller.role === 'ADMIN'
        ? this.prisma.quickReply.findMany({
            where: { accountId: caller.accountId },
            include: {
              user: { select: { id: true, fullName: true, role: true, username: true, email: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 8,
          })
        : Promise.resolve([]),
      caller.role === 'ADMIN'
        ? this.prisma.mediaFile.findMany({
            where: { accountId: caller.accountId },
            include: {
              uploadedBy: { select: { id: true, fullName: true, role: true, username: true, email: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 8,
          })
        : Promise.resolve([]),
      caller.role === 'ADMIN'
        ? this.prisma.messageTemplate.findMany({
            where: { accountId: caller.accountId },
            include: {
              createdBy: { select: { id: true, fullName: true, role: true, username: true, email: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 8,
          })
        : Promise.resolve([]),
      this.prisma.conversation.findMany({
        where: convWhere,
        include: {
          contact: { select: { id: true, name: true, phone: true } },
          assignedAgent: { select: { id: true, fullName: true, role: true } },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { senderType: true, status: true, errorTitle: true },
          },
        },
        orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
        take: 8,
      }),
    ]);

    const pipelineValue = deals.reduce((s, d) => s + d.value, 0);
    const wonValue = deals.filter((d) => d.status === 'won').reduce((s, d) => s + d.value, 0);

    // Group daily (or monthly for long all-time spans) volume using user's local calendar dates
    const endYmd =
      toDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(toDateRaw)
        ? toDateRaw
        : this.toLocalYmd(until ?? new Date(), tzOffsetMinutes);

    let startYmd: string;
    if (fromDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromDateRaw)) {
      startYmd = fromDateRaw;
    } else if (since) {
      startYmd = this.toLocalYmd(since, tzOffsetMinutes);
    } else if (messagesInRange.length > 0) {
      startYmd = this.toLocalYmd(messagesInRange[0].createdAt, tzOffsetMinutes);
    } else {
      startYmd = this.toLocalYmd(new Date(Date.now() - 14 * 86_400_000), tzOffsetMinutes);
    }

    const startMs = Date.parse(`${startYmd}T00:00:00Z`);
    const endMs = Date.parse(`${endYmd}T00:00:00Z`);
    const spanDays = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);

    const buckets = new Map<string, { date: string; inbound: number; outbound: number }>();

    if (spanDays <= 92) {
      for (let t = startMs; t <= endMs; t += 86_400_000) {
        const key = new Date(t).toISOString().slice(0, 10);
        buckets.set(key, { date: key, inbound: 0, outbound: 0 });
      }
      for (const m of messagesInRange) {
        const key = this.toLocalYmd(m.createdAt, tzOffsetMinutes);
        const b = buckets.get(key);
        if (!b) continue;
        if (m.senderType === 'customer') b.inbound += 1;
        else b.outbound += 1;
      }
    } else {
      for (const m of messagesInRange) {
        const key = this.toLocalYmd(m.createdAt, tzOffsetMinutes).slice(0, 7);
        let b = buckets.get(key);
        if (!b) {
          b = { date: key, inbound: 0, outbound: 0 };
          buckets.set(key, b);
        }
        if (m.senderType === 'customer') b.inbound += 1;
        else b.outbound += 1;
      }
    }

    return {
      scope: caller.role,
      kpis: {
        totalContacts,
        openConversations,
        needsAttentionCount,
        unassignedWaitingCount,
        pipelineValue,
        wonValue,
        messagesCount: messagesInRange.length,
      },
      needsAttentionChats: needsAttentionList.map((c) => ({
        id: c.id,
        unreadCount: c.unreadCount,
        lastMessageText: c.lastMessageText,
        lastMessageAt: c.lastMessageAt,
        assignedAgentName: c.assignedAgent?.fullName ?? null,
        contact: {
          id: c.contact?.id ?? c.id,
          name: c.contact?.name ?? c.customerName ?? c.customerPhone,
          phone:
            account?.numberMaskingEnabled && caller.role === 'AGENT'
              ? maskMiddleFourDigits(c.contact?.phone ?? c.customerPhone ?? '')
              : (c.contact?.phone ?? c.customerPhone ?? ''),
        },
      })),
      volumeSeries: Array.from(buckets.values()),
      recentBroadcasts,
      teamPresence: onlineUsers.map((u) => ({
        id: u.id,
        fullName: u.fullName,
        role: u.role,
        online: u.sessions.length > 0,
      })),
      recentActivity: recentAudit,
      ...(caller.role === 'ADMIN'
        ? {
            recentQuickReplies: recentQuickReplies.map((q) => ({
              id: q.id,
              title: q.title,
              shortcut: q.shortcut,
              category: q.category,
              createdAt: q.createdAt,
              createdBy: q.user,
            })),
            recentMediaUploads: recentMediaUploads.map((m) => ({
              id: m.id,
              filename: m.filename,
              mediaKind: m.mediaKind,
              size: m.size,
              url: m.url,
              createdAt: m.createdAt,
              uploadedBy: m.uploadedBy,
            })),
            recentTemplates: recentTemplates.map((t) => ({
              id: t.id,
              name: t.name,
              status: t.status,
              category: t.category,
              createdAt: t.createdAt,
              createdBy: t.createdBy,
            })),
          }
        : {}),
      whatsappConnected: waConfig?.status === 'connected',
      recentConversations: recentConversations.map((c) => {
        const lastMsg = c.messages?.[0];
        const rawPhone = c.contact?.phone ?? c.customerPhone ?? '';
        return {
          id: c.id,
          status: c.status,
          chatStartedAt: c.chatStartedAt,
          unreadCount: c.unreadCount,
          lastMessageText: c.lastMessageText,
          lastMessageAt: c.lastMessageAt,
          lastMessageSenderType: lastMsg?.senderType ?? null,
          lastMessageStatus: lastMsg?.status ?? null,
          lastMessageError: lastMsg?.errorTitle ?? null,
          assignedAgentName: c.assignedAgent?.fullName ?? null,
          contact: {
            id: c.contact?.id ?? c.id,
            name: c.contact?.name ?? c.customerName ?? rawPhone,
            phone:
              account?.numberMaskingEnabled && caller.role === 'AGENT'
                ? maskMiddleFourDigits(rawPhone)
                : rawPhone,
          },
        };
      }),
    };
  }
}

@Controller('api/notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.notification.findMany({
      where: { userId: caller.userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  @Post(':id/read')
  async markRead(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.notification.updateMany({
      where: { id, userId: caller.userId },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }
}

const BUILTIN_TONES = [
  { key: 'builtin:chime', name: 'Meadow Chime (Default)' },
  { key: 'builtin:pop', name: 'Crystal Pop' },
  { key: 'builtin:bell', name: 'Soft Bell' },
  { key: 'builtin:ping', name: 'Quick Ping' },
  { key: 'mute', name: 'Silent / Mute' },
];

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.opus', '.webm']);

@Controller('api/notification-tones')
export class NotificationTonesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get()
  async list(@CurrentUser() caller: RequestUserContext) {
    const [user, customTones] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: caller.userId },
        select: { notificationToneKey: true },
      }),
      this.prisma.notificationTone.findMany({
        where: { accountId: caller.accountId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      selectedToneKey: user?.notificationToneKey ?? 'builtin:chime',
      builtInTones: BUILTIN_TONES,
      customTones,
    };
  }

  @Post()
  @Roles('ADMIN')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const dir = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads', 'tones');
          mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req, file, cb) => {
          const ext = extname(file.originalname || '').toLowerCase() || '.mp3';
          cb(null, `${randomUUID()}${ext}`);
        },
      }),
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ext = extname(file.originalname || '').toLowerCase();
        const isAudio = file.mimetype.startsWith('audio/') || ALLOWED_AUDIO_EXTS.has(ext);
        if (!isAudio) {
          cb(new BadRequestException('Only audio files (.mp3, .wav, .ogg, .m4a, .aac) are allowed'), false);
          return;
        }
        cb(null, true);
      },
    }),
  )
  async uploadTone(
    @CurrentUser() caller: RequestUserContext,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { name?: string },
  ) {
    if (!file) throw new BadRequestException('Audio file is required');
    const cleanName =
      body.name?.trim() ||
      file.originalname.replace(/\.[^/.]+$/, '').slice(0, 60) ||
      'Custom Notification Tone';

    const created = await this.prisma.notificationTone.create({
      data: {
        accountId: caller.accountId,
        name: cleanName,
        fileUrl: `/api/uploads/tones/${file.filename}`,
        mimeType: file.mimetype || 'audio/mpeg',
        uploadedByUserId: caller.userId,
      },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'NOTIFICATION_TONE_UPLOADED',
      category: 'SETTINGS',
      targetType: 'NotificationTone',
      targetId: created.id,
      metadata: { name: created.name },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'tones:updated', {});
    return created;
  }

  @Delete(':id')
  @Roles('ADMIN')
  async removeTone(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const tone = await this.prisma.notificationTone.findUnique({ where: { id } });
    if (!tone || tone.accountId !== caller.accountId) {
      throw new NotFoundException('Notification tone not found');
    }

    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where: { accountId: caller.accountId, notificationToneKey: `custom:${id}` },
        data: { notificationToneKey: 'builtin:chime' },
      }),
      this.prisma.notificationTone.delete({ where: { id } }),
    ]);

    if (tone.fileUrl.startsWith('/api/uploads/')) {
      const rel = tone.fileUrl.replace(/^\/api\/uploads\//, '').replace(/\.\./g, '');
      const diskPath = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads', rel);
      await unlink(diskPath).catch(() => undefined);
    }

    this.realtime.emitToAccount(caller.accountId, 'tones:updated', {});
    return { ok: true };
  }

  @Put('preference')
  async setPreference(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { toneKey: string },
  ) {
    const toneKey = body.toneKey?.trim();
    if (!toneKey) throw new BadRequestException('toneKey is required');

    const isBuiltin = BUILTIN_TONES.some((t) => t.key === toneKey);
    if (!isBuiltin) {
      if (!toneKey.startsWith('custom:')) {
        throw new BadRequestException('Invalid notification tone selection');
      }
      const id = toneKey.slice('custom:'.length);
      const custom = await this.prisma.notificationTone.findUnique({ where: { id } });
      if (!custom || custom.accountId !== caller.accountId) {
        throw new NotFoundException('Selected custom tone not found');
      }
    }

    await this.prisma.user.update({
      where: { id: caller.userId },
      data: { notificationToneKey: toneKey },
    });

    this.realtime.emitToUser(caller.userId, 'tone:preference_updated', { toneKey });
    return { ok: true, selectedToneKey: toneKey };
  }
}

@Module({
  controllers: [DashboardController, NotificationsController, NotificationTonesController],
})
export class DashboardModule {}
