import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';

@Controller('api/pipelines')
export class PipelinesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('pipelines', 'read')
  async list(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.pipeline.findMany({
      where: { accountId: caller.accountId },
      include: {
        stages: { orderBy: { position: 'asc' } },
        deals: {
          include: {
            contact: { select: { id: true, name: true } },
            assignee: { select: { id: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Post()
  @RequirePermission('pipelines', 'write')
  async createPipeline(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { name: string },
  ) {
    if (!body.name?.trim()) throw new BadRequestException('Pipeline name required');
    return this.prisma.pipeline.create({
      data: {
        accountId: caller.accountId,
        name: body.name.trim(),
        stages: {
          create: [
            { name: 'New Lead', color: '#006B2B', position: 0 },
            { name: 'Qualified', color: '#eab308', position: 1 },
            { name: 'Proposal', color: '#f97316', position: 2 },
            { name: 'Won', color: '#22c55e', position: 3 },
          ],
        },
      },
      include: { stages: true },
    });
  }

  @Post('deals')
  @RequirePermission('pipelines', 'write')
  async createDeal(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      pipelineId: string;
      stageId: string;
      title: string;
      value?: number;
      currency?: string;
      contactId?: string;
      notes?: string;
    },
  ) {
    if (!body.title?.trim()) throw new BadRequestException('Deal title required');
    const deal = await this.prisma.deal.create({
      data: {
        accountId: caller.accountId,
        pipelineId: body.pipelineId,
        stageId: body.stageId,
        title: body.title.trim(),
        value: Number(body.value ?? 0),
        currency: body.currency || 'INR',
        contactId: body.contactId || null,
        assignedTo: caller.userId,
        notes: body.notes ?? null,
      },
    });
    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'DEAL_CREATED',
      category: 'PIPELINES',
      targetType: 'Deal',
      targetId: deal.id,
      newValue: { title: deal.title, value: deal.value },
    });
    return deal;
  }

  @Patch('deals/:dealId')
  @RequirePermission('pipelines', 'write')
  async updateDeal(
    @CurrentUser() caller: RequestUserContext,
    @Param('dealId') dealId: string,
    @Body()
    body: {
      stageId?: string;
      title?: string;
      value?: number;
      status?: string;
      notes?: string;
    },
  ) {
    const existing = await this.prisma.deal.findUnique({ where: { id: dealId } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('Deal not found');
    }
    return this.prisma.deal.update({
      where: { id: dealId },
      data: {
        ...(body.stageId !== undefined ? { stageId: body.stageId } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.value !== undefined ? { value: Number(body.value) } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      },
    });
  }

  @Delete('deals/:dealId')
  @Roles('ADMIN')
  async deleteDeal(@CurrentUser() caller: RequestUserContext, @Param('dealId') dealId: string) {
    await this.prisma.deal.deleteMany({ where: { id: dealId, accountId: caller.accountId } });
    return { ok: true };
  }

  @Get('analytics')
  @RequirePermission('pipelines', 'read')
  async analytics(@CurrentUser() caller: RequestUserContext, @Query('pipelineId') pipelineId?: string) {
    const deals = await this.prisma.deal.findMany({
      where: {
        accountId: caller.accountId,
        ...(pipelineId ? { pipelineId } : {}),
      },
      include: { stage: true },
    });

    const totalValue = deals.reduce((sum, d) => sum + d.value, 0);
    const wonValue = deals.filter((d) => d.status === 'won').reduce((sum, d) => sum + d.value, 0);
    return {
      totalDeals: deals.length,
      totalValue,
      wonValue,
    };
  }
}

@Module({
  controllers: [PipelinesController],
})
export class PipelinesModule {}
