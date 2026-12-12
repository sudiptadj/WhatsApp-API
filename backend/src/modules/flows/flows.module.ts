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
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { RoutingService } from '../routing/routing.service';

@Injectable()
export class FlowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingService,
  ) {}

  /**
   * Attempts to advance an active flow or trigger a matching active flow.
   * Returns `true` if the flow handled the inbound message (or handed off to human internally).
   */
  async handleInbound(input: {
    accountId: string;
    conversationId: string;
    contactId: string;
    text: string;
  }): Promise<boolean> {
    // 1. Check active FlowRun for this contact
    const activeRun = await this.prisma.flowRun.findFirst({
      where: { accountId: input.accountId, contactId: input.contactId, status: 'active' },
      include: { flow: { include: { nodes: true } } },
    });

    if (activeRun) {
      const node = activeRun.flow.nodes.find((n) => n.nodeKey === activeRun.currentNodeKey);
      if (node?.nodeType === 'handoff') {
        await this.prisma.flowRun.update({
          where: { id: activeRun.id },
          data: { status: 'handed_off', completedAt: new Date() },
        });
        await this.routing.handleInboundMessage(input.accountId, input.conversationId);
        return true;
      }
      // Advance or complete
      await this.prisma.flowRun.update({
        where: { id: activeRun.id },
        data: { status: 'completed', completedAt: new Date() },
      });
      await this.routing.handleInboundMessage(input.accountId, input.conversationId);
      return true;
    }

    // 2. Check active keyword-triggered flows
    const activeFlows = await this.prisma.flow.findMany({
      where: { accountId: input.accountId, isActive: true },
      include: { nodes: true },
    });

    const lower = input.text.toLowerCase();
    for (const flow of activeFlows) {
      const cfg = (flow.triggerConfig as { keywords?: string[] }) ?? {};
      const matched = Array.isArray(cfg.keywords)
        ? cfg.keywords.some((k) => lower.includes(k.toLowerCase()))
        : false;
      if (!matched) continue;

      const startNode = flow.nodes.find((n) => n.nodeType === 'start') ?? flow.nodes[0];
      if (!startNode) continue;

      await this.prisma.flowRun.create({
        data: {
          flowId: flow.id,
          accountId: input.accountId,
          contactId: input.contactId,
          conversationId: input.conversationId,
          currentNodeKey: startNode.nodeKey,
          status: 'active',
        },
      });
      await this.prisma.flow.update({
        where: { id: flow.id },
        data: { runCount: { increment: 1 } },
      });
      return true;
    }

    return false;
  }
}

@Controller('api/flows')
export class FlowsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission('flows', 'read')
  async list(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.flow.findMany({
      where: { accountId: caller.accountId },
      include: { _count: { select: { nodes: true, runs: true } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  @Get(':id')
  @RequirePermission('flows', 'read')
  async get(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const flow = await this.prisma.flow.findUnique({
      where: { id },
      include: { nodes: true },
    });
    if (!flow || flow.accountId !== caller.accountId) {
      throw new NotFoundException('Flow not found');
    }
    return flow;
  }

  @Get(':id/runs')
  @RequirePermission('flows', 'read')
  async runs(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const flow = await this.prisma.flow.findUnique({ where: { id } });
    if (!flow || flow.accountId !== caller.accountId) {
      throw new NotFoundException('Flow not found');
    }
    return this.prisma.flowRun.findMany({
      where: { flowId: id },
      include: {
        contact: { select: { id: true, name: true } },
        events: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });
  }

  @Post()
  @RequirePermission('flows', 'write')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { name: string; description?: string; triggerConfig?: Record<string, unknown> },
  ) {
    if (!body.name?.trim()) throw new BadRequestException('Flow name required');
    return this.prisma.flow.create({
      data: {
        accountId: caller.accountId,
        name: body.name.trim(),
        description: body.description ?? null,
        triggerConfig: (body.triggerConfig as object) ?? { keywords: [] },
        nodes: {
          create: [
            {
              nodeKey: 'start_1',
              nodeType: 'start',
              label: 'Start',
              config: { next_node_key: 'msg_1' },
              positionX: 80,
              positionY: 100,
            },
            {
              nodeKey: 'msg_1',
              nodeType: 'send_message',
              label: 'Welcome Message',
              config: { text: 'Welcome to MeadowKart! How can we help?', next_node_key: 'handoff_1' },
              positionX: 340,
              positionY: 100,
            },
            {
              nodeKey: 'handoff_1',
              nodeType: 'handoff',
              label: 'Handoff to Human Agent',
              config: { note: 'Handed over to Round-Robin team' },
              positionX: 620,
              positionY: 100,
            },
          ],
        },
      },
      include: { nodes: true },
    });
  }

  @Patch(':id')
  @RequirePermission('flows', 'write')
  async update(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      isActive?: boolean;
      triggerConfig?: Record<string, unknown>;
      nodes?: Array<{
        nodeKey: string;
        nodeType: string;
        label?: string;
        config: Record<string, unknown>;
        positionX: number;
        positionY: number;
      }>;
    },
  ) {
    const existing = await this.prisma.flow.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('Flow not found');
    }

    return this.prisma.$transaction(async (tx) => {
      if (body.nodes) {
        await tx.flowNode.deleteMany({ where: { flowId: id } });
      }
      return tx.flow.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(body.triggerConfig !== undefined ? { triggerConfig: body.triggerConfig as object } : {}),
          ...(body.nodes
            ? {
                nodes: {
                  create: body.nodes.map((n) => ({
                    nodeKey: n.nodeKey,
                    nodeType: n.nodeType,
                    label: n.label ?? null,
                    config: n.config as object,
                    positionX: n.positionX,
                    positionY: n.positionY,
                  })),
                },
              }
            : {}),
        },
        include: { nodes: true },
      });
    });
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.flow.deleteMany({ where: { id, accountId: caller.accountId } });
    return { ok: true };
  }
}

@Module({
  controllers: [FlowsController],
  providers: [FlowsService],
  exports: [FlowsService],
})
export class FlowsModule {}
