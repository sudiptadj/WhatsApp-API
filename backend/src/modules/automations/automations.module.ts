import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';

@Injectable()
export class AutomationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async evaluateInbound(input: {
    accountId: string;
    contactId: string;
    conversationId: string;
    text: string;
  }) {
    const automations = await this.prisma.automation.findMany({
      where: { accountId: input.accountId, isActive: true },
      include: { steps: { orderBy: { position: 'asc' } } },
    });

    for (const auto of automations) {
      const cfg = (auto.triggerConfig as { keywords?: string[]; match_type?: string }) ?? {};
      let matched = false;

      if (auto.triggerType === 'new_message_received') {
        matched = true;
      } else if (auto.triggerType === 'keyword_match' && Array.isArray(cfg.keywords)) {
        const lower = input.text.toLowerCase();
        matched = cfg.keywords.some((kw) =>
          cfg.match_type === 'exact' ? lower === kw.toLowerCase() : lower.includes(kw.toLowerCase()),
        );
      }

      if (!matched) continue;

      const results: Array<{ stepId: string; stepType: string; status: string }> = [];
      for (const step of auto.steps) {
        if (step.stepType === 'add_tag') {
          const tagId = (step.stepConfig as { tag_id?: string })?.tag_id;
          if (tagId) {
            await this.prisma.contactTag
              .upsert({
                where: { contactId_tagId: { contactId: input.contactId, tagId } },
                create: { contactId: input.contactId, tagId },
                update: {},
              })
              .catch(() => undefined);
          }
        }
        results.push({ stepId: step.id, stepType: step.stepType, status: 'success' });
      }

      await this.prisma.automationLog.create({
        data: {
          automationId: auto.id,
          contactId: input.contactId,
          triggerEvent: auto.triggerType,
          stepsExecuted: results,
          status: 'success',
        },
      });

      await this.prisma.automation.update({
        where: { id: auto.id },
        data: { executionCount: { increment: 1 }, lastExecutedAt: new Date() },
      });
    }
  }

  @Cron('*/30 * * * * *')
  async drainPendingWaits() {
    const due = await this.prisma.automationPendingExecution.findMany({
      where: { waitingReply: false, runAt: { lte: new Date() } },
      take: 25,
    });
    for (const item of due) {
      await this.prisma.automationPendingExecution.delete({ where: { id: item.id } }).catch(() => undefined);
    }
  }
}

@Controller('api/automations')
export class AutomationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('automations', 'read')
  async list(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.automation.findMany({
      where: { accountId: caller.accountId },
      include: { steps: { orderBy: { position: 'asc' } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  @Get(':id/logs')
  @RequirePermission('automations', 'read')
  async logs(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const auto = await this.prisma.automation.findUnique({ where: { id } });
    if (!auto || auto.accountId !== caller.accountId) {
      throw new NotFoundException('Automation not found');
    }
    return this.prisma.automationLog.findMany({
      where: { automationId: id },
      include: { contact: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  @Post()
  @RequirePermission('automations', 'write')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      name: string;
      description?: string;
      triggerType: string;
      triggerConfig?: Record<string, unknown>;
      isActive?: boolean;
      steps?: Array<{ stepType: string; stepConfig?: Record<string, unknown>; position?: number }>;
    },
  ) {
    if (!body.name?.trim()) throw new BadRequestException('Automation name required');
    const created = await this.prisma.automation.create({
      data: {
        accountId: caller.accountId,
        userId: caller.userId,
        name: body.name.trim(),
        description: body.description ?? null,
        triggerType: body.triggerType || 'keyword_match',
        triggerConfig: (body.triggerConfig as object) ?? {},
        isActive: body.isActive ?? false,
        steps: body.steps?.length
          ? {
              create: body.steps.map((s, idx) => ({
                stepType: s.stepType,
                stepConfig: (s.stepConfig as object) ?? {},
                position: s.position ?? idx,
              })),
            }
          : undefined,
      },
      include: { steps: true },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'AUTOMATION_CREATED',
      category: 'AUTOMATIONS',
      targetType: 'Automation',
      targetId: created.id,
    });
    return created;
  }

  @Patch(':id')
  @RequirePermission('automations', 'write')
  async update(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      triggerType?: string;
      triggerConfig?: Record<string, unknown>;
      isActive?: boolean;
      steps?: Array<{ stepType: string; stepConfig?: Record<string, unknown>; position?: number }>;
    },
  ) {
    const existing = await this.prisma.automation.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('Automation not found');
    }

    return this.prisma.$transaction(async (tx) => {
      if (body.steps) {
        await tx.automationStep.deleteMany({ where: { automationId: id } });
      }
      return tx.automation.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.triggerType !== undefined ? { triggerType: body.triggerType } : {}),
          ...(body.triggerConfig !== undefined ? { triggerConfig: body.triggerConfig as object } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(body.steps
            ? {
                steps: {
                  create: body.steps.map((s, idx) => ({
                    stepType: s.stepType,
                    stepConfig: (s.stepConfig as object) ?? {},
                    position: s.position ?? idx,
                  })),
                },
              }
            : {}),
        },
        include: { steps: { orderBy: { position: 'asc' } } },
      });
    });
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.automation.deleteMany({ where: { id, accountId: caller.accountId } });
    return { ok: true };
  }
}

@Module({
  controllers: [AutomationsController],
  providers: [AutomationsService],
  exports: [AutomationsService],
})
export class AutomationsModule {}
