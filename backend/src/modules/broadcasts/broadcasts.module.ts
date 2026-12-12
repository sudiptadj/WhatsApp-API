import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';
import { decryptSecret } from '../../common/crypto/encryption.util';
import { metaListTemplates, metaSendPayload } from '../whatsapp/meta-client';

@Injectable()
export class BroadcastsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private async getVisibleUserIds(caller: RequestUserContext): Promise<string[] | null> {
    if (caller.role === 'ADMIN') return null;
    if (caller.role === 'TEAM_LEADER') {
      const myGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: caller.userId },
        select: { groupId: true },
      });
      const members = await this.prisma.agentGroupMember.findMany({
        where: { groupId: { in: myGroups.map((g) => g.groupId) } },
        select: { userId: true },
      });
      return Array.from(new Set([caller.userId, ...members.map((m) => m.userId)]));
    }
    return [caller.userId];
  }

  async createAndLaunch(
    caller: RequestUserContext,
    input: {
      name: string;
      templateName: string;
      templateLanguage?: string;
      tagIds?: string[];
      contactIds?: string[];
      scheduledAt?: string;
      globalParams?: string[];
      perRecipientParams?: Record<string, string[]>;
    },
  ) {
    if (!input.name?.trim() || !input.templateName?.trim()) {
      throw new BadRequestException('Campaign name and WhatsApp template are required');
    }

    const cfg = await this.prisma.whatsAppConfig.findUnique({
      where: { accountId: caller.accountId },
      select: { status: true, phoneNumberId: true, wabaId: true, accessToken: true },
    });
    if (!cfg?.phoneNumberId || !cfg?.accessToken) {
      throw new BadRequestException(
        'WhatsApp Cloud API is not connected. Please connect your WhatsApp Business number in Settings first.',
      );
    }

    let scheduledDate: Date | null = null;
    if (input.scheduledAt?.trim()) {
      scheduledDate = new Date(input.scheduledAt);
      if (Number.isNaN(scheduledDate.getTime())) {
        throw new BadRequestException('Invalid schedule date/time');
      }
      if (scheduledDate.getTime() <= Date.now()) {
        throw new BadRequestException('Scheduled date & time must be in the future');
      }
    }

    let matchedTemplate = await this.prisma.messageTemplate.findFirst({
      where: {
        accountId: caller.accountId,
        name: input.templateName.trim(),
        ...(input.templateLanguage?.trim() ? { language: input.templateLanguage.trim() } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });

    // If template is missing or not yet marked APPROVED locally, check Meta live so freshly approved templates work immediately
    if ((!matchedTemplate || matchedTemplate.status !== 'APPROVED') && cfg.wabaId) {
      try {
        const res = await metaListTemplates(cfg.wabaId, decryptSecret(cfg.accessToken));
        for (const tpl of res.data ?? []) {
          const bodyComp = tpl.components?.find((c) => c.type === 'BODY') as { text?: string } | undefined;
          const footerComp = tpl.components?.find((c) => c.type === 'FOOTER') as { text?: string } | undefined;
          await this.prisma.messageTemplate.upsert({
            where: {
              accountId_name_language: {
                accountId: caller.accountId,
                name: tpl.name,
                language: tpl.language,
              },
            },
            create: {
              accountId: caller.accountId,
              name: tpl.name,
              category: tpl.category,
              language: tpl.language,
              bodyText: bodyComp?.text || '',
              footerText: footerComp?.text || null,
              status: tpl.status,
              metaTemplateId: tpl.id,
              qualityScore: tpl.quality_score?.score ?? null,
              rejectionReason: tpl.rejected_reason ?? null,
            },
            update: {
              status: tpl.status,
              metaTemplateId: tpl.id,
              bodyText: bodyComp?.text || '',
              qualityScore: tpl.quality_score?.score ?? null,
              rejectionReason: tpl.rejected_reason ?? null,
            },
          });
        }
        matchedTemplate = await this.prisma.messageTemplate.findFirst({
          where: {
            accountId: caller.accountId,
            name: input.templateName.trim(),
            ...(input.templateLanguage?.trim() ? { language: input.templateLanguage.trim() } : {}),
          },
          orderBy: { updatedAt: 'desc' },
        });
      } catch {
        // Keep cached template state if live Meta check fails
      }
    }

    if (!matchedTemplate) {
      throw new BadRequestException(
        `Template "${input.templateName.trim()}" was not found on Meta. Create & submit it for Meta approval first.`,
      );
    }
    if (matchedTemplate.status !== 'APPROVED') {
      throw new BadRequestException(
        `Template "${matchedTemplate.name}" is currently ${matchedTemplate.status} on Meta. Wait for Meta APPROVED status before broadcasting.`,
      );
    }
    const resolvedLanguage = input.templateLanguage?.trim() || matchedTemplate.language;

    const contacts = await this.prisma.contact.findMany({
      where: {
        accountId: caller.accountId,
        ...(input.contactIds?.length ? { id: { in: input.contactIds } } : {}),
        ...(input.tagIds?.length
          ? { tags: { some: { tagId: { in: input.tagIds } } } }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
    });

    if (contacts.length === 0) {
      throw new BadRequestException(
        'No matching contacts found for this audience. Add contacts or adjust tag selection.',
      );
    }

    const isScheduled = scheduledDate !== null;
    const baseGlobalParams = Array.isArray(input.globalParams) ? input.globalParams : [];

    const broadcast = await this.prisma.broadcast.create({
      data: {
        accountId: caller.accountId,
        userId: caller.userId,
        name: input.name.trim(),
        templateName: input.templateName.trim(),
        templateLanguage: resolvedLanguage,
        templateVariables: baseGlobalParams,
        audienceFilter: {
          tagIds: input.tagIds ?? [],
          contactIds: input.contactIds ?? [],
        },
        status: isScheduled ? 'scheduled' : 'sending',
        scheduledAt: scheduledDate,
        totalRecipients: contacts.length,
        recipients: {
          create: contacts.map((c) => {
            const rawParams = input.perRecipientParams?.[c.id] ?? baseGlobalParams;
            const resolvedParams = rawParams.map((val) =>
              String(val ?? '')
                .replace(/\{\{\s*contact\.name\s*\}\}|\{\{\s*name\s*\}\}/gi, c.name || 'Customer')
                .replace(/\{\{\s*phone\s*\}\}/gi, c.phone || ''),
            );
            return {
              contactId: c.id,
              status: 'pending',
              templateParams: resolvedParams,
            };
          }),
        },
      },
      include: { recipients: true },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'BROADCAST_CREATED',
      category: 'BROADCASTS',
      targetType: 'Broadcast',
      targetId: broadcast.id,
      metadata: {
        recipients: contacts.length,
        scheduled: isScheduled,
        templateName: broadcast.templateName,
        templateLanguage: resolvedLanguage,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'broadcast:updated', {
      broadcastId: broadcast.id,
    });

    if (!isScheduled) {
      void this.executeBroadcast(broadcast.id);
    }

    return broadcast;
  }

  async syncBroadcastAggregates(broadcastId: string) {
    const [sentC, deliveredC, readC, failedC, pendingC, totalC] = await Promise.all([
      this.prisma.broadcastRecipient.count({
        where: { broadcastId, status: { in: ['sent', 'delivered', 'read'] } },
      }),
      this.prisma.broadcastRecipient.count({
        where: { broadcastId, status: { in: ['delivered', 'read'] } },
      }),
      this.prisma.broadcastRecipient.count({
        where: { broadcastId, status: 'read' },
      }),
      this.prisma.broadcastRecipient.count({
        where: { broadcastId, status: 'failed' },
      }),
      this.prisma.broadcastRecipient.count({
        where: { broadcastId, status: 'pending' },
      }),
      this.prisma.broadcastRecipient.count({
        where: { broadcastId },
      }),
    ]);

    let finalStatus = 'sent';
    if (pendingC > 0) {
      finalStatus = 'sending';
    } else if (totalC > 0 && failedC === totalC) {
      finalStatus = 'failed';
    } else if (failedC > 0 && sentC > 0) {
      finalStatus = 'partial';
    }

    await this.prisma.broadcast.update({
      where: { id: broadcastId },
      data: {
        totalRecipients: totalC,
        sentCount: sentC,
        deliveredCount: deliveredC,
        readCount: readC,
        failedCount: failedC,
        status: finalStatus,
        deliveryLockedAt: null,
        deliveryLeaseUntil: null,
      },
    });
  }

  async executeBroadcast(broadcastId: string) {
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + 5 * 60_000);

    const claimed = await this.prisma.broadcast.updateMany({
      where: {
        id: broadcastId,
        status: { not: 'cancelled' },
        OR: [{ deliveryLeaseUntil: null }, { deliveryLeaseUntil: { lt: now } }],
      },
      data: {
        status: 'sending',
        deliveryLockedAt: now,
        deliveryLeaseUntil: leaseUntil,
      },
    });
    if (claimed.count === 0) return;

    const broadcast = await this.prisma.broadcast.findUnique({
      where: { id: broadcastId },
      include: {
        recipients: {
          where: { status: 'pending' },
          include: { contact: true },
        },
      },
    });
    if (!broadcast) return;

    const cfg = await this.prisma.whatsAppConfig.findUnique({
      where: { accountId: broadcast.accountId },
    });

    if (!cfg?.phoneNumberId || !cfg?.accessToken) {
      for (const r of broadcast.recipients) {
        await this.prisma.broadcastRecipient.update({
          where: { id: r.id },
          data: {
            status: 'failed',
            errorMessage: 'WhatsApp Cloud API credentials not connected',
          },
        });
      }
      await this.syncBroadcastAggregates(broadcastId);
      this.realtime.emitToAccount(broadcast.accountId, 'broadcast:updated', { broadcastId });
      return;
    }

    const decryptedToken = decryptSecret(cfg.accessToken);
    const matchedTemplate = await this.prisma.messageTemplate.findFirst({
      where: {
        accountId: broadcast.accountId,
        name: broadcast.templateName,
        language: broadcast.templateLanguage,
      },
      orderBy: { updatedAt: 'desc' },
    });

    for (const r of broadcast.recipients) {
      const to =
        r.contact?.phoneNormalized ||
        r.contact?.phone?.replace(/[^\d]/g, '') ||
        r.contact?.waUserId;
      if (!to) {
        await this.prisma.broadcastRecipient.update({
          where: { id: r.id },
          data: { status: 'failed', errorMessage: 'Missing contact phone/BSUID' },
        });
        continue;
      }

      try {
        const params = Array.isArray(r.templateParams) ? (r.templateParams as string[]) : [];
        const res = await metaSendPayload({
          phoneNumberId: cfg.phoneNumberId,
          accessToken: decryptedToken,
          payload: {
            to,
            type: 'template',
            template: {
              name: broadcast.templateName,
              language: { code: broadcast.templateLanguage },
              ...(params.length > 0
                ? {
                    components: [
                      {
                        type: 'body',
                        parameters: params.map((text) => ({ type: 'text', text: String(text || '') })),
                      },
                    ],
                  }
                : {}),
            },
          },
        });
        const wamid = res.messageId || `bcast_${randomUUID()}`;
        const msgNow = new Date();
        const earlyWebhook = await this.prisma.pendingMessageStatus.findUnique({
          where: { metaMessageId: wamid },
        });
        const initialStatus = earlyWebhook?.status || 'sent';
        const initialError = earlyWebhook?.errorTitle || earlyWebhook?.errorDetails || null;
        if (earlyWebhook) {
          await this.prisma.pendingMessageStatus
            .delete({ where: { metaMessageId: wamid } })
            .catch(() => undefined);
        }

        await this.prisma.broadcastRecipient.update({
          where: { id: r.id },
          data: {
            status: initialStatus,
            sentAt: msgNow,
            ...(initialStatus === 'delivered' || initialStatus === 'read'
              ? { deliveredAt: msgNow }
              : {}),
            ...(initialStatus === 'read' ? { readAt: msgNow } : {}),
            whatsappMessageId: wamid,
            errorMessage: initialStatus === 'failed' ? initialError : null,
          },
        });

        if (r.contact?.id) {
          let renderedBody =
            matchedTemplate?.bodyText || `[Broadcast Template: ${broadcast.templateName}]`;
          params.forEach((val, idx) => {
            renderedBody = renderedBody.replaceAll(`{{${idx + 1}}}`, String(val || ''));
          });

          const existingConv = await this.prisma.conversation.findUnique({
            where: {
              accountId_contactId: {
                accountId: broadcast.accountId,
                contactId: r.contact.id,
              },
            },
          });

          const isActivePrimary = Boolean(
            existingConv &&
              existingConv.inboxChannel === 'primary' &&
              existingConv.status !== 'closed',
          );

          let convId: string;
          if (!existingConv) {
            const createdConv = await this.prisma.conversation.create({
              data: {
                accountId: broadcast.accountId,
                contactId: r.contact.id,
                inboxChannel: 'broadcast',
                lastBroadcastId: broadcast.id,
                lastBroadcastName: broadcast.name,
                lastBroadcastAt: msgNow,
                status: 'open',
                assignedAgentId: null,
                unreadCount: 0,
                lastMessageText: renderedBody.slice(0, 200),
                lastMessageAt: msgNow,
              },
            });
            convId = createdConv.id;
          } else if (!isActivePrimary) {
            const updatedConv = await this.prisma.conversation.update({
              where: { id: existingConv.id },
              data: {
                inboxChannel: 'broadcast',
                status: 'open',
                closedAt: null,
                assignedAgentId: null,
                roundRobinActive: false,
                roundRobinRotateAt: null,
                needsAttention: false,
                lastBroadcastId: broadcast.id,
                lastBroadcastName: broadcast.name,
                lastBroadcastAt: msgNow,
                lastMessageText: renderedBody.slice(0, 200),
                lastMessageAt: msgNow,
              },
            });
            convId = updatedConv.id;
          } else {
            await this.prisma.conversation.update({
              where: { id: existingConv.id },
              data: {
                lastBroadcastId: broadcast.id,
                lastBroadcastName: broadcast.name,
                lastBroadcastAt: msgNow,
              },
            });
            convId = existingConv.id;
          }

          await this.prisma.message.create({
            data: {
              conversationId: convId,
              senderType: 'broadcast',
              senderId: broadcast.userId ?? null,
              senderDisplayName: `Broadcast · ${broadcast.name}`,
              contentType: 'template',
              contentText: renderedBody,
              mediaUrl: matchedTemplate?.headerMediaUrl ?? null,
              mediaType: matchedTemplate?.headerType ?? null,
              templateName: broadcast.templateName,
              messageId: wamid,
              status: initialStatus,
              broadcastId: broadcast.id,
              broadcastName: broadcast.name,
              interactivePayload: {
                templateName: broadcast.templateName,
                templateLanguage: broadcast.templateLanguage,
                headerType: matchedTemplate?.headerType ?? null,
                headerText: matchedTemplate?.headerContent ?? null,
                footerText: matchedTemplate?.footerText ?? null,
                buttons: matchedTemplate?.buttons ?? [],
                broadcastId: broadcast.id,
                broadcastName: broadcast.name,
              },
              createdAt: msgNow,
            },
          });
        }
      } catch (err) {
        await this.prisma.broadcastRecipient.update({
          where: { id: r.id },
          data: {
            status: 'failed',
            errorMessage: err instanceof Error ? err.message : 'Meta send failed',
          },
        });
      }
    }

    await this.syncBroadcastAggregates(broadcastId);
    this.realtime.emitToAccount(broadcast.accountId, 'broadcast:updated', { broadcastId });
    this.realtime.emitToAccount(broadcast.accountId, 'broadcast_inbox:updated', { broadcastId });
  }

  async listForCaller(
    caller: RequestUserContext,
    query: { from?: string; to?: string; status?: string; search?: string },
  ) {
    const visibleUserIds = await this.getVisibleUserIds(caller);
    const createdAt: { gte?: Date; lte?: Date } = {};
    if (query.from) {
      const d = new Date(query.from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (query.to) {
      const d = new Date(query.to);
      if (!Number.isNaN(d.getTime())) createdAt.lte = d;
    }

    return this.prisma.broadcast.findMany({
      where: {
        accountId: caller.accountId,
        ...(visibleUserIds ? { userId: { in: visibleUserIds } } : {}),
        ...(query.status && query.status !== 'all' ? { status: query.status } : {}),
        ...(createdAt.gte || createdAt.lte ? { createdAt } : {}),
        ...(query.search?.trim()
          ? {
              OR: [
                { name: { contains: query.search.trim(), mode: 'insensitive' } },
                { templateName: { contains: query.search.trim(), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getDetailForCaller(caller: RequestUserContext, id: string) {
    const visibleUserIds = await this.getVisibleUserIds(caller);
    const b = await this.prisma.broadcast.findUnique({
      where: { id },
      include: {
        recipients: {
          include: { contact: { select: { id: true, name: true, phone: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!b || b.accountId !== caller.accountId) {
      throw new NotFoundException('Broadcast not found');
    }
    if (visibleUserIds && (!b.userId || !visibleUserIds.includes(b.userId))) {
      throw new ForbiddenException('You can only inspect broadcasts within your scope');
    }
    return b;
  }

  async retryOrResume(caller: RequestUserContext, id: string, retryFailed = true) {
    const b = await this.getDetailForCaller(caller, id);
    if (b.status === 'cancelled') {
      throw new BadRequestException('Cancelled broadcasts cannot be resumed');
    }
    if (retryFailed) {
      await this.prisma.broadcastRecipient.updateMany({
        where: { broadcastId: id, status: 'failed' },
        data: { status: 'pending', errorMessage: null },
      });
    }
    await this.prisma.broadcast.update({
      where: { id },
      data: { deliveryLeaseUntil: null, deliveryLockedAt: null, status: 'sending' },
    });
    this.realtime.emitToAccount(caller.accountId, 'broadcast:updated', { broadcastId: id });
    void this.executeBroadcast(id);
    return { ok: true };
  }

  async cancelScheduled(caller: RequestUserContext, id: string) {
    const b = await this.getDetailForCaller(caller, id);
    if (b.status !== 'scheduled') {
      throw new BadRequestException('Only scheduled broadcasts can be cancelled');
    }
    await this.prisma.broadcast.update({
      where: { id },
      data: { status: 'cancelled', deliveryLeaseUntil: null, deliveryLockedAt: null },
    });
    this.realtime.emitToAccount(caller.accountId, 'broadcast:updated', { broadcastId: id });
    return { ok: true };
  }

  @Cron('*/20 * * * * *')
  async dispatchScheduledBroadcasts() {
    const due = await this.prisma.broadcast.findMany({
      where: {
        status: 'scheduled',
        scheduledAt: { lte: new Date() },
      },
      take: 10,
    });
    for (const b of due) {
      void this.executeBroadcast(b.id);
    }
  }
}

@Controller('api/broadcasts')
export class BroadcastsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly broadcasts: BroadcastsService,
  ) {}

  @Get()
  @RequirePermission('broadcasts', 'read')
  async list(
    @CurrentUser() caller: RequestUserContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.broadcasts.listForCaller(caller, { from, to, status, search });
  }

  @Get(':id')
  @RequirePermission('broadcasts', 'read')
  async detail(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    return this.broadcasts.getDetailForCaller(caller, id);
  }

  @Post()
  @RequirePermission('broadcasts', 'write')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      name: string;
      templateName: string;
      templateLanguage?: string;
      tagIds?: string[];
      contactIds?: string[];
      scheduledAt?: string;
      globalParams?: string[];
      perRecipientParams?: Record<string, string[]>;
    },
  ) {
    return this.broadcasts.createAndLaunch(caller, body);
  }

  @Post(':id/resume')
  @RequirePermission('broadcasts', 'write')
  async resume(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() body?: { retryFailed?: boolean },
  ) {
    return this.broadcasts.retryOrResume(caller, id, body?.retryFailed !== false);
  }

  @Post(':id/cancel')
  @RequirePermission('broadcasts', 'write')
  async cancel(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    return this.broadcasts.cancelScheduled(caller, id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.broadcast.deleteMany({ where: { id, accountId: caller.accountId } });
    return { ok: true };
  }
}

@Module({
  controllers: [BroadcastsController],
  providers: [BroadcastsService],
  exports: [BroadcastsService],
})
export class BroadcastsModule {}
