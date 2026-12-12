import {
  Global,
  Injectable,
  Module,
  Controller,
  ForbiddenException,
  Get,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, RequirePermission, Roles, type RequestUserContext } from '../../common/decorators/auth.decorators';
import type { Prisma } from '@prisma/client';

export interface AuditRecordInput {
  accountId: string;
  actorUserId?: string | null;
  actorUsername?: string;
  actorRole?: string;
  action: string;
  category: string;
  targetType?: string;
  targetId?: string;
  previousValue?: unknown;
  newValue?: unknown;
  metadata?: unknown;
  ipAddress?: string;
  browser?: string;
  os?: string;
  deviceType?: string;
  sessionId?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditRecordInput): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          accountId: entry.accountId,
          actorUserId: entry.actorUserId ?? null,
          actorUsername: entry.actorUsername ?? 'system',
          actorRole: entry.actorRole ?? 'SYSTEM',
          action: entry.action,
          category: entry.category,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          previousValue: (entry.previousValue as Prisma.InputJsonValue) ?? undefined,
          newValue: (entry.newValue as Prisma.InputJsonValue) ?? undefined,
          metadata: (entry.metadata as Prisma.InputJsonValue) ?? undefined,
          ipAddress: entry.ipAddress ?? null,
          browser: entry.browser ?? null,
          os: entry.os ?? null,
          deviceType: entry.deviceType ?? null,
          sessionId: entry.sessionId ?? null,
        },
      });
    } catch (err) {
      console.error('[AuditService] failed to record audit log:', err);
    }
  }

  async list(
    accountId: string,
    query: {
      category?: string;
      actorUserId?: string;
      search?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const where: Prisma.AuditLogWhereInput = {
      accountId,
      ...(query.category ? { category: query.category } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(query.search
        ? {
            OR: [
              { action: { contains: query.search, mode: 'insensitive' } },
              { actorUsername: { contains: query.search, mode: 'insensitive' } },
              { targetType: { contains: query.search, mode: 'insensitive' } },
              { targetId: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const take = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
    const skip = Math.max(Number(query.offset ?? 0), 0);

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return { items, total, limit: take, offset: skip };
  }
}

@Controller('api/audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermission('audit_logs', 'read')
  async list(
    @CurrentUser() user: RequestUserContext,
    @Query('category') category?: string,
    @Query('actorUserId') actorUserId?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    if (user.role !== 'ADMIN' && user.pendingAdminApproval) {
      throw new ForbiddenException(
        'Account is waiting for Admin approval. Workspace activity logs are locked.',
      );
    }
    return this.auditService.list(user.accountId, {
      category,
      actorUserId,
      search,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('export')
  @Roles('ADMIN')
  async exportCsv(
    @CurrentUser() user: RequestUserContext,
    @Res() res: Response,
    @Query('category') category?: string,
  ) {
    const { items } = await this.auditService.list(user.accountId, {
      category,
      limit: 200,
      offset: 0,
    });

    await this.auditService.log({
      accountId: user.accountId,
      actorUserId: user.userId,
      actorUsername: user.identifier,
      actorRole: user.role,
      action: 'AUDIT_LOGS_EXPORTED',
      category: 'ADMIN',
      metadata: { count: items.length, category: category ?? 'all' },
      ipAddress: user.ipAddress,
      browser: user.browser,
      os: user.os,
      deviceType: user.deviceType,
      sessionId: user.sessionId,
    });

    const escapeCsv = (val: unknown) => {
      const s = val == null ? '' : String(val);
      return `"${s.replaceAll('"', '""')}"`;
    };

    const header = [
      'Timestamp',
      'Actor',
      'Role',
      'Category',
      'Action',
      'TargetType',
      'TargetId',
      'Browser',
      'OS',
      'Device',
      'IP',
    ].join(',');

    const rows = items.map((row) =>
      [
        row.createdAt.toISOString(),
        row.actorUsername,
        row.actorRole,
        row.category,
        row.action,
        row.targetType ?? '',
        row.targetId ?? '',
        row.browser ?? '',
        row.os ?? '',
        row.deviceType ?? '',
        row.ipAddress ?? '',
      ]
        .map(escapeCsv)
        .join(','),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="meadowkart-audit-logs.csv"');
    res.send([header, ...rows].join('\n'));
  }
}

@Global()
@Module({
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
