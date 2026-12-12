import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Module,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { diskStorage } from 'multer';
import { extname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { WhatsAppService } from './whatsapp.service';
import { verifyMetaSignature } from './meta-client';
import { isAllowedUploadFile } from '../../common/utils/security.util';
import { hasModulePermission } from '@meadowkart/shared';
import {
  CurrentUser,
  Public,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { MediaModule, MediaService } from '../media/media.module';
import { RealtimeGateway } from '../realtime/realtime.module';

@Controller('api/whatsapp')
export class WhatsAppController {
  constructor(
    private readonly wa: WhatsAppService,
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Public()
  @Get('webhook')
  async verifyWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    const out = await this.wa.verifyWebhookChallenge(mode, token, challenge);
    if (!out) {
      res.status(403).send('Verification failed');
      return;
    }
    res.status(200).send(out);
  }

  @Public()
  @Post('webhook')
  async receiveWebhook(@Req() req: Request & { rawBody?: Buffer }, @Body() body: Record<string, unknown>) {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(body));
    const sig = req.headers['x-hub-signature-256'] as string | undefined;
    const dbSecrets = await this.wa.getAllMetaAppSecrets();
    if (!verifyMetaSignature(raw, sig, dbSecrets)) {
      throw new ForbiddenException('Invalid Meta webhook signature');
    }
    // Process asynchronously after returning 200 OK quickly to Meta
    void this.wa.processWebhookPayload(body);
    return { status: 'ok' };
  }

  @Put('meta-app')
  @Roles('ADMIN')
  async saveMetaApp(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { metaAppId: string; metaAppSecret?: string; metaConfigId?: string },
  ) {
    return this.wa.saveMetaApp(caller, body);
  }

  @Get('oauth/url')
  @Roles('ADMIN')
  async getOAuthUrl(@CurrentUser() caller: RequestUserContext, @Req() req: Request) {
    const proto =
      (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
    const host =
      (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() ||
      req.headers.host ||
      'localhost:3000';
    const origin = `${proto}://${host}`;
    return this.wa.buildOAuthUrl(caller, origin);
  }

  @Public()
  @Get('oauth/callback')
  async oauthCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Query('error_description') errorDescription: string | undefined,
    @Res() res: Response,
  ) {
    const { redirectUrl } = await this.wa.handleOAuthCallback({
      code,
      state,
      error,
      errorDescription,
    });
    res.redirect(redirectUrl);
  }

  @Get('oauth/selection')
  @Roles('ADMIN')
  async getOAuthSelection(
    @CurrentUser() caller: RequestUserContext,
    @Query('token') token: string,
  ) {
    return this.wa.inspectOAuthSelection(caller, token);
  }

  @Post('oauth/select')
  @Roles('ADMIN')
  async selectOAuthPhone(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { selectionToken: string; phoneNumberId: string },
  ) {
    return this.wa.completeOAuthSelection(caller, body.selectionToken, body.phoneNumberId);
  }

  /** Localhost Admin simulator to test inbound WhatsApp messages + Round-Robin */
  @Post('test-inbound')
  @Roles('ADMIN')
  async simulateInbound(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      fromPhone: string;
      name?: string;
      text: string;
      hoursAgo?: number;
      referral?: {
        source_type?: string;
        source_id?: string;
        headline?: string;
        body?: string;
        source_url?: string;
      };
    },
  ) {
    if (!body.fromPhone || !body.text) {
      throw new BadRequestException('fromPhone and text are required');
    }
    const profileMap = new Map<string, string>();
    if (body.name) profileMap.set(body.fromPhone, body.name);
    const saved = await this.wa.ingestInboundMessage(
      caller.accountId,
      null,
      {
        id: `sim_${randomUUID()}`,
        from: body.fromPhone,
        type: 'text',
        text: { body: body.text },
        ...(body.referral ? { referral: body.referral } : {}),
      },
      profileMap,
      { hoursAgo: body.hoursAgo },
    );
    return { ok: true, message: saved };
  }

  @Get('config')
  @RequirePermission('settings', 'read')
  async getConfig(@CurrentUser() caller: RequestUserContext) {
    return this.wa.getConfig(caller.accountId);
  }

  @Put('config')
  @Roles('ADMIN')
  async saveConfig(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      phoneNumberId: string;
      wabaId?: string;
      accessToken?: string;
      verifyToken?: string;
      mirrorInboundMedia?: boolean;
    },
  ) {
    return this.wa.saveConfig(caller, body);
  }

  @Post('config/verify-registration')
  @Roles('ADMIN')
  async verifyRegistration(@CurrentUser() caller: RequestUserContext) {
    return this.wa.verifyRegistration(caller);
  }

  @Get('health')
  async health(@CurrentUser() caller: RequestUserContext) {
    return this.wa.getHealth(caller.accountId);
  }

  @Post('send')
  async send(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      conversationId: string;
      contentType: 'text' | 'image' | 'video' | 'document' | 'audio' | 'template' | 'interactive';
      contentText?: string;
      mediaUrl?: string;
      filename?: string;
      mimeType?: string;
      templateName?: string;
      templateLanguage?: string;
      templateParams?: string[];
      interactivePayload?: Record<string, unknown>;
      replyToMessageId?: string;
    },
  ) {
    return this.wa.sendMessage(caller, body);
  }

  @Post('react')
  @RequirePermission('inbox', 'write')
  async react(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { conversationId: string; messageId: string; emoji: string },
  ) {
    return this.wa.reactToMessage(caller, body);
  }

  @Post('quick-send')
  async quickSend(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      recipients: string[];
      mode: 'freeform' | 'template';
      bodyText?: string;
      footerText?: string;
      mediaType?: 'none' | 'image' | 'document' | 'video';
      mediaUrl?: string;
      filename?: string;
      mimeType?: string;
      buttons?: Array<{
        type: 'URL' | 'QUICK_REPLY' | 'PHONE_NUMBER';
        text: string;
        url?: string;
        phoneNumber?: string;
      }>;
      templateName?: string;
      templateLanguage?: string;
      templateParams?: string[];
    },
  ) {
    const ok = hasModulePermission(caller.role, caller.permissions, 'quick_send', 'write');
    if (!ok) {
      throw new ForbiddenException('Missing Quick Single Send write permission');
    }
    return this.wa.quickSend(caller, body);
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const dir = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads', 'outbound');
          mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req, file, cb) => {
          cb(null, `${randomUUID()}${extname(file.originalname || '').toLowerCase()}`);
        },
      }),
      fileFilter: (_req, file, cb) => {
        const check = isAllowedUploadFile(file.originalname, file.mimetype);
        if (!check.ok) {
          return cb(new BadRequestException(check.reason), false);
        }
        cb(null, true);
      },
      limits: { fileSize: 50 * 1024 * 1024 },
    }),
  )
  async uploadMedia(
    @CurrentUser() caller: RequestUserContext,
    @UploadedFile() file: Express.Multer.File,
  ) {
    const ok =
      hasModulePermission(caller.role, caller.permissions, 'media_library', 'write') ||
      hasModulePermission(caller.role, caller.permissions, 'inbox', 'write') ||
      hasModulePermission(caller.role, caller.permissions, 'quick_send', 'write') ||
      hasModulePermission(caller.role, caller.permissions, 'message_templates', 'write') ||
      hasModulePermission(caller.role, caller.permissions, 'quick_replies', 'write') ||
      hasModulePermission(caller.role, caller.permissions, 'broadcasts', 'write') ||
      hasModulePermission(caller.role, caller.permissions, 'settings', 'write');
    if (!ok) {
      throw new ForbiddenException('Missing media upload permission');
    }
    if (!file) throw new BadRequestException('File required');
    const url = `/api/uploads/outbound/${file.filename}`;
    const saved = await this.media.recordUpload(caller, file, url);
    return {
      id: saved.id,
      url,
      filename: file.originalname,
      mimeType: file.mimetype,
      mediaKind: saved.mediaKind,
      size: file.size,
    };
  }

  @Get('media/:mediaId')
  async getMedia(
    @CurrentUser() caller: RequestUserContext,
    @Param('mediaId') mediaId: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    const { buffer, contentType } = await this.wa.streamMedia(caller.accountId, mediaId);
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      download === '1' ? 'attachment' : 'inline',
    );
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
  }

  private assertTemplateAccess(caller: RequestUserContext, access: 'read' | 'write') {
    const ok =
      hasModulePermission(caller.role, caller.permissions, 'message_templates', access) ||
      (access === 'read' &&
        (hasModulePermission(caller.role, caller.permissions, 'broadcasts', 'read') ||
          hasModulePermission(caller.role, caller.permissions, 'quick_send', 'read')));
    if (!ok) {
      throw new ForbiddenException(`Missing ${access.toUpperCase()} permission for Message Templates`);
    }
  }

  @Get('templates')
  async listTemplates(
    @CurrentUser() caller: RequestUserContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    this.assertTemplateAccess(caller, 'read');
    return this.wa.listTemplates(caller.accountId, { from, to, status, search }, caller.role);
  }

  @Post('templates/sync')
  async syncTemplates(@CurrentUser() caller: RequestUserContext) {
    this.assertTemplateAccess(caller, 'write');
    return this.wa.syncTemplates(caller);
  }

  @Post('templates/submit')
  async submitTemplate(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      name: string;
      category: string;
      language: string;
      headerType?: 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO';
      headerText?: string;
      headerMediaUrl?: string;
      headerFilename?: string;
      headerMimeType?: string;
      bodyText: string;
      footerText?: string;
      exampleValues?: string[];
      buttons?: Array<{
        type: 'URL' | 'QUICK_REPLY' | 'PHONE_NUMBER';
        text: string;
        url?: string;
        phoneNumber?: string;
      }>;
    },
  ) {
    this.assertTemplateAccess(caller, 'write');
    return this.wa.submitTemplate(caller, body);
  }

  @Delete('templates/:id')
  @Roles('ADMIN')
  async deleteTemplate(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    const existing = await this.prisma.messageTemplate.findFirst({
      where: { id, accountId: caller.accountId },
      select: { id: true, name: true },
    });
    await this.prisma.messageTemplate.deleteMany({
      where: { id, accountId: caller.accountId },
    });
    this.realtime.emitToAccount(caller.accountId, 'templates:updated', {
      deletedId: id,
      name: existing?.name ?? null,
    });
    return { ok: true, deletedId: id, name: existing?.name ?? null };
  }
}

@Module({
  imports: [MediaModule],
  controllers: [WhatsAppController],
  providers: [WhatsAppService],
  exports: [WhatsAppService],
})
export class WhatsAppModule {}
