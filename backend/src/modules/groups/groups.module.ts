import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Body,
} from '@nestjs/common';
import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUser, Roles, type RequestUserContext } from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';

class GroupMemberInput {
  userId!: string;
  roleInGroup!: 'TEAM_LEADER' | 'AGENT';
}

class UpsertGroupDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  members?: GroupMemberInput[];
}

@Controller('api/groups')
export class GroupsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@CurrentUser() caller: RequestUserContext) {
    const where =
      caller.role === 'ADMIN'
        ? { accountId: caller.accountId }
        : {
            accountId: caller.accountId,
            members: { some: { userId: caller.userId } },
          };

    return this.prisma.agentGroup.findMany({
      where,
      include: {
        members: {
          include: {
            user: {
              select: { id: true, fullName: true, username: true, email: true, role: true },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  @Post()
  @Roles('ADMIN')
  async create(@CurrentUser() caller: RequestUserContext, @Body() dto: UpsertGroupDto) {
    const existing = await this.prisma.agentGroup.findFirst({
      where: { accountId: caller.accountId, name: dto.name.trim() },
    });
    if (existing) throw new BadRequestException('Group name already exists');

    const group = await this.prisma.agentGroup.create({
      data: {
        accountId: caller.accountId,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? null,
        members: dto.members?.length
          ? {
              create: dto.members.map((m) => ({
                userId: m.userId,
                roleInGroup: m.roleInGroup,
              })),
            }
          : undefined,
      },
      include: {
        members: {
          include: {
            user: { select: { id: true, fullName: true, username: true, email: true, role: true } },
          },
        },
      },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'GROUP_CREATED',
      category: 'GROUPS',
      targetType: 'AgentGroup',
      targetId: group.id,
      newValue: { name: group.name, members: dto.members ?? [] },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return group;
  }

  @Patch(':id')
  @Roles('ADMIN')
  async update(
    @CurrentUser() caller: RequestUserContext,
    @Param('id') id: string,
    @Body() dto: UpsertGroupDto,
  ) {
    const existing = await this.prisma.agentGroup.findUnique({
      where: { id },
      include: { members: true },
    });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('Group not found');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.members !== undefined) {
        await tx.agentGroupMember.deleteMany({ where: { groupId: id } });
      }
      return tx.agentGroup.update({
        where: { id },
        data: {
          name: dto.name.trim(),
          description: dto.description?.trim() ?? null,
          ...(dto.members !== undefined
            ? {
                members: {
                  create: dto.members.map((m) => ({
                    userId: m.userId,
                    roleInGroup: m.roleInGroup,
                  })),
                },
              }
            : {}),
        },
        include: {
          members: {
            include: {
              user: { select: { id: true, fullName: true, username: true, email: true, role: true } },
            },
          },
        },
      });
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'GROUP_UPDATED',
      category: 'GROUPS',
      targetType: 'AgentGroup',
      targetId: id,
      previousValue: { name: existing.name, memberIds: existing.members.map((m) => m.userId) },
      newValue: { name: updated.name, memberIds: updated.members.map((m) => m.userId) },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return updated;
  }

  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const existing = await this.prisma.agentGroup.findUnique({ where: { id } });
    if (!existing || existing.accountId !== caller.accountId) {
      throw new NotFoundException('Group not found');
    }

    await this.prisma.agentGroup.delete({ where: { id } });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'GROUP_DELETED',
      category: 'GROUPS',
      targetType: 'AgentGroup',
      targetId: id,
      previousValue: { name: existing.name },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return { ok: true };
  }
}

@Module({
  controllers: [GroupsController],
})
export class GroupsModule {}
