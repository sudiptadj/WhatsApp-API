import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import {
  assertSafeOutboundUrl,
  isSafeExternalUrl,
} from '../../common/utils/security.util';
import {
  CurrentUser,
  Public,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';

function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

export function isSafeWebhookUrl(rawUrl: string): boolean {
  return isSafeExternalUrl(rawUrl);
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<
      Request & { apiAccount?: { accountId: string; scopes: string[]; keyId: string } }
    >();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer mk_live_')) {
      throw new UnauthorizedException('Valid Bearer API key required');
    }
    const raw = header.slice(7).trim();
    const record = await this.prisma.apiKey.findUnique({
      where: { keyHash: hashApiKey(raw) },
    });
    if (!record || record.revokedAt) {
      throw new UnauthorizedException('API key invalid or revoked');
    }

    await this.prisma.apiKey
      .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);

    req.apiAccount = {
      accountId: record.accountId,
      scopes: Array.isArray(record.scopes) ? (record.scopes as string[]) : [],
      keyId: record.id,
    };
    return true;
  }
}

@Controller('api/account/api-keys')
export class ApiKeysController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Roles('ADMIN')
  async list(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.apiKey.findMany({
      where: { accountId: caller.accountId },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        revokedAt: true,
        lastUsedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post()
  @Roles('ADMIN')
  async create(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { name: string; scopes: string[] },
  ) {
    if (!body.name?.trim()) throw new BadRequestException('Key name required');
    const rawKey = `mk_live_${randomBytes(24).toString('hex')}`;
    const created = await this.prisma.apiKey.create({
      data: {
        accountId: caller.accountId,
        name: body.name.trim(),
        keyPrefix: rawKey.slice(0, 14),
        keyHash: hashApiKey(rawKey),
        scopes: body.scopes ?? [],
      },
    });
    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'API_KEY_CREATED',
      category: 'API',
      targetType: 'ApiKey',
      targetId: created.id,
    });
    return { id: created.id, name: created.name, key: rawKey, scopes: created.scopes };
  }

  @Delete(':id')
  @Roles('ADMIN')
  async revoke(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.apiKey.updateMany({
      where: { id, accountId: caller.accountId },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }
}

@Public()
@UseGuards(ApiKeyGuard)
@Controller('api/v1')
export class PublicV1Controller {
  constructor(private readonly prisma: PrismaService) {}

  private requireScope(
    req: Request & { apiAccount?: { accountId: string; scopes: string[]; keyId: string } },
    scope: string,
  ) {
    if (!req.apiAccount?.scopes.includes(scope)) {
      throw new ForbiddenException(`Missing scope: ${scope}`);
    }
    return req.apiAccount.accountId;
  }

  @Get('me')
  async me(@Req() req: Request & { apiAccount: { accountId: string; scopes: string[]; keyId: string } }) {
    const account = await this.prisma.account.findUnique({
      where: { id: req.apiAccount.accountId },
      select: { id: true, name: true, siteUrl: true },
    });
    return { data: { account, key: { id: req.apiAccount.keyId, scopes: req.apiAccount.scopes } } };
  }

  @Get('contacts')
  async contacts(@Req() req: Request & { apiAccount: { accountId: string; scopes: string[]; keyId: string } }) {
    const accountId = this.requireScope(req, 'contacts:read');
    const data = await this.prisma.contact.findMany({ where: { accountId }, take: 100 });
    return { data };
  }

  @Get('conversations')
  async conversations(@Req() req: Request & { apiAccount: { accountId: string; scopes: string[]; keyId: string } }) {
    const accountId = this.requireScope(req, 'conversations:read');
    const data = await this.prisma.conversation.findMany({
      where: { accountId },
      include: { contact: true },
      take: 100,
    });
    return { data };
  }

  @Get('webhooks')
  async listWebhooks(@Req() req: Request & { apiAccount: { accountId: string; scopes: string[]; keyId: string } }) {
    const accountId = this.requireScope(req, 'webhooks:manage');
    const data = await this.prisma.webhookEndpoint.findMany({
      where: { accountId },
      select: {
        id: true,
        accountId: true,
        url: true,
        events: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return { data };
  }

  @Post('webhooks')
  async addWebhook(
    @Req() req: Request & { apiAccount: { accountId: string; scopes: string[]; keyId: string } },
    @Body() body: { url: string; events: string[] },
  ) {
    const accountId = this.requireScope(req, 'webhooks:manage');
    try {
      await assertSafeOutboundUrl(body.url);
    } catch {
      throw new BadRequestException('Unsafe or invalid webhook URL');
    }
    const cleanEvents = Array.isArray(body.events)
      ? body.events.filter((e): e is string => typeof e === 'string' && e.trim().length > 0).slice(0, 20)
      : ['message.received'];
    const secret = createHmac('sha256', randomBytes(16)).digest('hex');
    const created = await this.prisma.webhookEndpoint.create({
      data: {
        accountId,
        url: body.url.trim(),
        secret,
        events: cleanEvents.length > 0 ? cleanEvents : ['message.received'],
      },
    });
    return { data: created };
  }
}

@Module({
  controllers: [ApiKeysController, PublicV1Controller],
  providers: [ApiKeyGuard],
})
export class PublicApiModule {}
