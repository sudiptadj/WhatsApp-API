import {
  BadRequestException,
  Body,
  ConflictException,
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
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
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
import { normalizePhoneDigits } from '../whatsapp/meta-client';

@Controller('api/contacts')
export class ContactsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private buildDateWhere(from?: string, to?: string) {
    const gte = from ? new Date(from) : undefined;
    const lte = to ? new Date(to) : undefined;
    const validGte = gte && !Number.isNaN(gte.getTime()) ? gte : undefined;
    const validLte = lte && !Number.isNaN(lte.getTime()) ? lte : undefined;
    if (!validGte && !validLte) return {};
    return {
      createdAt: {
        ...(validGte ? { gte: validGte } : {}),
        ...(validLte ? { lte: validLte } : {}),
      },
    };
  }

  private buildSourceWhere(source?: string) {
    const normalized = source?.trim().toLowerCase();
    const adReferralCond = {
      OR: [
        { referralSourceId: { not: null } },
        { referralHeadline: { not: null } },
        { referralSourceType: { not: null } },
      ],
    };
    if (normalized === 'ad') {
      return {
        OR: [{ source: 'ad' }, { conversations: { some: adReferralCond } }],
      };
    }
    if (normalized === 'organic') {
      return {
        AND: [{ source: { not: 'ad' } }, { conversations: { none: adReferralCond } }],
      };
    }
    return {};
  }

  private buildContactWhere(params: {
    accountId: string;
    maskForAgent: boolean;
    search?: string;
    tagId?: string;
    from?: string;
    to?: string;
    source?: string;
  }) {
    const q = params.search?.trim();
    const searchFilter = q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' as const } },
            { email: { contains: q, mode: 'insensitive' as const } },
            { company: { contains: q, mode: 'insensitive' as const } },
            ...(!params.maskForAgent
              ? [{ phone: { contains: q, mode: 'insensitive' as const } }]
              : []),
          ],
        }
      : {};

    return {
      accountId: params.accountId,
      ...(params.tagId ? { tags: { some: { tagId: params.tagId } } } : {}),
      ...this.buildDateWhere(params.from, params.to),
      ...this.buildSourceWhere(params.source),
      ...searchFilter,
    };
  }

  private formatExportDateTime(date: Date, timeZone?: string): string {
    const fallbackTz = 'Asia/Kolkata';
    const chosenTz = timeZone?.trim() || fallbackTz;
    const opts: Intl.DateTimeFormatOptions = {
      timeZone: chosenTz,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    };
    try {
      return new Intl.DateTimeFormat('en-IN', opts).format(date);
    } catch {
      return new Intl.DateTimeFormat('en-IN', { ...opts, timeZone: fallbackTz }).format(date);
    }
  }

  private resolveContactSource(c: {
    source?: string | null;
    conversations?: Array<{
      referralSourceId?: string | null;
      referralHeadline?: string | null;
      referralSourceType?: string | null;
    }>;
  }): 'ad' | 'organic' {
    if (c.source === 'ad') return 'ad';
    const conv = c.conversations?.[0];
    if (conv && (conv.referralSourceId || conv.referralHeadline || conv.referralSourceType)) {
      return 'ad';
    }
    return 'organic';
  }

  @Get()
  @RequirePermission('contacts', 'read')
  async list(
    @CurrentUser() caller: RequestUserContext,
    @Query('search') search?: string,
    @Query('tagId') tagId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('source') source?: string,
    @Query('paginated') paginated?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: caller.accountId },
    });

    const maskForAgent = account.numberMaskingEnabled && caller.role === 'AGENT';
    const where = this.buildContactWhere({
      accountId: caller.accountId,
      maskForAgent,
      search,
      tagId,
      from,
      to,
      source,
    });

    const isPaginated = paginated === '1' || page !== undefined;
    const limitNum = isPaginated ? Math.min(100, Math.max(1, Number(limit) || 100)) : 300;
    const pageNum = isPaginated ? Math.max(1, Number(page) || 1) : 1;
    const skipNum = (pageNum - 1) * limitNum;

    const [contacts, total] = await Promise.all([
      this.prisma.contact.findMany({
        where,
        include: {
          tags: { include: { tag: true } },
          customValues: { include: { customField: true } },
          conversations: {
            orderBy: { updatedAt: 'desc' },
            take: 1,
            select: {
              id: true,
              status: true,
              lastMessageAt: true,
              lastInboundAt: true,
              lastCustomerMessageAt: true,
              lastReplyAt: true,
              referralSourceId: true,
              referralHeadline: true,
              referralSourceType: true,
              messages: {
                where: { senderType: { in: ['customer', 'agent', 'team_leader'] } },
                orderBy: { createdAt: 'desc' },
                take: 1,
                select: { createdAt: true },
              },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        skip: skipNum,
        take: limitNum,
      }),
      isPaginated ? this.prisma.contact.count({ where }) : Promise.resolve(0),
    ]);

    const mapped = contacts.map((c) => {
      const conv = c.conversations?.[0];
      const latestMsgAt = conv?.messages?.[0]?.createdAt ?? null;
      const activeChatAt =
        latestMsgAt ?? conv?.lastCustomerMessageAt ?? conv?.lastInboundAt ?? conv?.lastReplyAt ?? conv?.lastMessageAt ?? null;
      return {
        ...c,
        phone: maskForAgent ? maskMiddleFourDigits(c.phone) : c.phone,
        phoneNormalized: maskForAgent ? maskMiddleFourDigits(c.phoneNormalized) : c.phoneNormalized,
        source: this.resolveContactSource(c),
        tags: c.tags.map((ct) => ct.tag),
        conversationId: conv?.id ?? null,
        conversationStatus: conv?.status ?? null,
        lastMessageAt: conv?.lastMessageAt ?? null,
        activeChatAt,
      };
    });

    if (isPaginated) {
      return {
        items: mapped,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      };
    }

    return mapped;
  }

  /** Export CSV (Admin always allowed; TL/Agent allowed only when Contacts Export permission is granted) */
  @Get('export')
  @RequirePermission('contacts', 'export')
  async exportCsv(
    @CurrentUser() caller: RequestUserContext,
    @Res() res: Response,
    @Query('search') search?: string,
    @Query('tagId') tagId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('source') source?: string,
    @Query('tz') tz?: string,
  ) {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: caller.accountId },
    });
    const maskForAgent = account.numberMaskingEnabled && caller.role === 'AGENT';

    const where = this.buildContactWhere({
      accountId: caller.accountId,
      maskForAgent,
      search,
      tagId,
      from,
      to,
      source,
    });

    const contacts = await this.prisma.contact.findMany({
      where,
      include: {
        conversations: {
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: {
            referralSourceId: true,
            referralHeadline: true,
            referralSourceType: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: caller.role === 'ADMIN' ? 'CONTACTS_EXPORTED_BY_ADMIN' : 'CONTACTS_EXPORTED',
      category: 'CONTACTS',
      metadata: {
        count: contacts.length,
        from: from ?? null,
        to: to ?? null,
        source: source ?? null,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    const esc = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const header = ['Name', 'Phone', 'Email', 'Source', 'Created At'].join(',');
    const lines = contacts.map((c) => {
      const src = this.resolveContactSource(c) === 'ad' ? 'Ad' : 'Organic';
      return [
        c.name ?? '',
        maskForAgent ? maskMiddleFourDigits(c.phone) : c.phone,
        c.email ?? '',
        src,
        this.formatExportDateTime(c.createdAt, tz),
      ]
        .map(esc)
        .join(',');
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="meadowkart-contacts.csv"');
    res.send(`\uFEFF${[header, ...lines].join('\r\n')}`);
  }

  private phoneVariants(norm: string): string[] {
    const set = new Set<string>([norm]);
    if (norm.length === 12 && norm.startsWith('91')) {
      set.add(norm.slice(2));
    } else if (norm.length === 10) {
      set.add(`91${norm}`);
    }
    return Array.from(set);
  }

  @Post()
  @RequirePermission('contacts', 'write')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      phone: string;
      name?: string;
      email?: string;
      company?: string;
      tagIds?: string[];
    },
  ) {
    const norm = normalizePhoneDigits(body.phone || '');
    if (!norm) throw new BadRequestException('Valid phone number is required');

    const existing = await this.prisma.contact.findFirst({
      where: {
        accountId: caller.accountId,
        phoneNormalized: { in: this.phoneVariants(norm) },
      },
      select: { id: true, phone: true, name: true },
    });
    if (existing) {
      throw new ConflictException('This contact number is already saved.');
    }

    const contact = await this.prisma.contact.create({
      data: {
        accountId: caller.accountId,
        phone: body.phone.trim().startsWith('+') ? body.phone.trim() : `+${norm}`,
        phoneNormalized: norm,
        name: body.name?.trim() ?? null,
        email: body.email?.trim() ?? null,
        company: body.company?.trim() ?? null,
      },
    });

    await this.relinkDetachedConversation(caller.accountId, contact.id, norm, null, contact.name);

    if (body.tagIds?.length) {
      for (const tagId of body.tagIds) {
        await this.prisma.contactTag
          .upsert({
            where: { contactId_tagId: { contactId: contact.id, tagId } },
            create: { contactId: contact.id, tagId },
            update: {},
          })
          .catch(() => undefined);
      }
    }

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'CONTACT_CREATED',
      category: 'CONTACTS',
      targetType: 'Contact',
      targetId: contact.id,
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return contact;
  }

  @Post('import')
  @RequirePermission('contacts', 'import')
  async importBulk(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      rows: Array<{ phone: string; name?: string; email?: string; company?: string; source?: string }>;
    },
  ) {
    let imported = 0;
    let skippedDuplicates = 0;
    let invalidRows = 0;
    const seenInBatch = new Set<string>();

    for (const r of body.rows ?? []) {
      const norm = normalizePhoneDigits(r.phone || '');
      if (!norm || norm.length < 7) {
        invalidRows += 1;
        continue;
      }
      const variants = this.phoneVariants(norm);
      if (variants.some((v) => seenInBatch.has(v))) {
        skippedDuplicates += 1;
        continue;
      }
      const existing = await this.prisma.contact.findFirst({
        where: {
          accountId: caller.accountId,
          phoneNormalized: { in: variants },
        },
        select: { id: true },
      });
      if (existing) {
        variants.forEach((v) => seenInBatch.add(v));
        skippedDuplicates += 1;
        continue;
      }
      try {
        const created = await this.prisma.contact.create({
          data: {
            accountId: caller.accountId,
            phone: r.phone.trim().startsWith('+') ? r.phone.trim() : `+${norm}`,
            phoneNormalized: norm,
            name: r.name?.trim() || null,
            email: r.email?.trim() || null,
            company: r.company?.trim() || null,
            source: r.source?.trim().toLowerCase() === 'ad' ? 'ad' : 'organic',
          },
        });
        await this.relinkDetachedConversation(
          caller.accountId,
          created.id,
          norm,
          null,
          created.name,
        );
        variants.forEach((v) => seenInBatch.add(v));
        imported += 1;
      } catch {
        skippedDuplicates += 1;
      }
    }

    if (imported > 0) {
      this.realtime.emitToAccount(caller.accountId, 'contacts:updated', { imported });
    }

    return { ok: true, imported, skippedDuplicates, invalidRows };
  }

  @Patch(':id')
  @RequirePermission('contacts', 'write')
  async update(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() body: { name?: string; email?: string; company?: string; tagIds?: string[] },
  ) {
    const existing = await this.prisma.contact.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('Contact not found');
    }

    const updated = await this.prisma.contact.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(body.company !== undefined ? { company: body.company } : {}),
      },
    });

    if (body.tagIds) {
      await this.prisma.contactTag.deleteMany({ where: { contactId: id } });
      for (const tagId of body.tagIds) {
        await this.prisma.contactTag
          .create({ data: { contactId: id, tagId } })
          .catch(() => undefined);
      }
    }

    return updated;
  }

  private async relinkDetachedConversation(
    accountId: string,
    contactId: string,
    phoneNormalized: string,
    waUserId: string | null,
    name: string | null,
  ) {
    const variants = phoneNormalized ? this.phoneVariants(phoneNormalized) : [];
    if (variants.length === 0 && !waUserId) return null;
    const detached = await this.prisma.conversation.findFirst({
      where: {
        accountId,
        contactId: null,
        OR: [
          ...(variants.length > 0 ? [{ customerPhoneNormalized: { in: variants } }] : []),
          ...(waUserId ? [{ customerWaUserId: waUserId }] : []),
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!detached) return null;
    return this.prisma.conversation.update({
      where: { id: detached.id },
      data: {
        contactId,
        ...(name ? { customerName: name } : {}),
      },
    });
  }

  @Post(':id/open-chat')
  @RequirePermission('inbox', 'read')
  async openChat(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const contact = await this.prisma.contact.findUnique({ where: { id } });
    if (!contact || contact.accountId !== caller.accountId) {
      throw new NotFoundException('Contact not found');
    }

    let conv = await this.prisma.conversation.findUnique({
      where: { accountId_contactId: { accountId: caller.accountId, contactId: contact.id } },
    });

    if (!conv) {
      conv = await this.relinkDetachedConversation(
        caller.accountId,
        contact.id,
        contact.phoneNormalized,
        contact.waUserId,
        contact.name,
      );
    }

    if (!conv) {
      conv = await this.prisma.conversation.create({
        data: {
          accountId: caller.accountId,
          contactId: contact.id,
          customerPhone: contact.phone,
          customerPhoneNormalized: contact.phoneNormalized,
          customerWaUserId: contact.waUserId,
          customerName: contact.name,
          inboxChannel: 'primary',
          status: 'open',
          assignedAgentId: caller.role === 'AGENT' ? caller.userId : null,
        },
      });
    } else if (
      caller.role === 'AGENT' &&
      conv.assignedAgentId &&
      conv.assignedAgentId !== caller.userId
    ) {
      throw new ForbiddenException('This conversation is assigned to another agent');
    }

    return { conversationId: conv.id };
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const existing = await this.prisma.contact.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('Contact not found');
    }

    // Snapshot customer phone/name onto Conversations and detach contactId so chats NEVER delete with Contact
    await this.prisma.$transaction(async (tx) => {
      await tx.conversation.updateMany({
        where: { accountId: caller.accountId, contactId: id },
        data: {
          contactId: null,
          customerPhone: existing.phone,
          customerPhoneNormalized: existing.phoneNormalized,
          customerWaUserId: existing.waUserId,
          customerName: existing.name,
        },
      });
      await tx.contact.delete({ where: { id } });
    });

    this.realtime.emitToAccount(caller.accountId, 'contacts:updated', { deletedContactId: id });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'CONTACT_DELETED_BY_ADMIN',
      category: 'CONTACTS',
      targetType: 'Contact',
      targetId: id,
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return { ok: true };
  }
}

@Controller('api/tags')
export class TagsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.tag.findMany({
      where: { accountId: caller.accountId },
      orderBy: { name: 'asc' },
    });
  }

  @Post()
  @RequirePermission('contacts', 'write')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { name: string; color?: string },
  ) {
    if (!body.name?.trim()) throw new BadRequestException('Tag name required');
    return this.prisma.tag.upsert({
      where: { accountId_name: { accountId: caller.accountId, name: body.name.trim() } },
      create: {
        accountId: caller.accountId,
        name: body.name.trim(),
        color: body.color || '#006B2B',
      },
      update: { color: body.color || '#006B2B' },
    });
  }

  @Post(':id/open-chat')
  @RequirePermission('inbox', 'read')
  async openChat(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const contact = await this.prisma.contact.findUnique({ where: { id } });
    if (!contact || contact.accountId !== caller.accountId) {
      throw new NotFoundException('Contact not found');
    }

    let conv = await this.prisma.conversation.findUnique({
      where: { accountId_contactId: { accountId: caller.accountId, contactId: contact.id } },
    });

    if (!conv) {
      conv = await this.prisma.conversation.create({
        data: {
          accountId: caller.accountId,
          contactId: contact.id,
          inboxChannel: 'primary',
          status: 'open',
          assignedAgentId: caller.role === 'AGENT' ? caller.userId : null,
        },
      });
    } else if (
      caller.role === 'AGENT' &&
      conv.assignedAgentId &&
      conv.assignedAgentId !== caller.userId
    ) {
      throw new ForbiddenException('This conversation is assigned to another agent');
    }

    return { conversationId: conv.id };
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.tag.deleteMany({ where: { id, accountId: caller.accountId } });
    return { ok: true };
  }
}

@Controller('api/custom-fields')
export class CustomFieldsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.customField.findMany({
      where: { accountId: caller.accountId },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Post()
  @RequirePermission('settings', 'write')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { fieldName: string; fieldType?: string },
  ) {
    if (!body.fieldName?.trim()) throw new BadRequestException('Field name required');
    return this.prisma.customField.create({
      data: {
        accountId: caller.accountId,
        fieldName: body.fieldName.trim(),
        fieldType: body.fieldType || 'text',
      },
    });
  }

  @Post(':id/open-chat')
  @RequirePermission('inbox', 'read')
  async openChat(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const contact = await this.prisma.contact.findUnique({ where: { id } });
    if (!contact || contact.accountId !== caller.accountId) {
      throw new NotFoundException('Contact not found');
    }

    let conv = await this.prisma.conversation.findUnique({
      where: { accountId_contactId: { accountId: caller.accountId, contactId: contact.id } },
    });

    if (!conv) {
      conv = await this.prisma.conversation.create({
        data: {
          accountId: caller.accountId,
          contactId: contact.id,
          inboxChannel: 'primary',
          status: 'open',
          assignedAgentId: caller.role === 'AGENT' ? caller.userId : null,
        },
      });
    } else if (
      caller.role === 'AGENT' &&
      conv.assignedAgentId &&
      conv.assignedAgentId !== caller.userId
    ) {
      throw new ForbiddenException('This conversation is assigned to another agent');
    }

    return { conversationId: conv.id };
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.customField.deleteMany({ where: { id, accountId: caller.accountId } });
    return { ok: true };
  }
}

@Module({
  controllers: [ContactsController, TagsController, CustomFieldsController],
})
export class ContactsModule {}
