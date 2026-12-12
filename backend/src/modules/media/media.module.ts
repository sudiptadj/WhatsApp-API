import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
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
import { isAllowedUploadFile } from '../../common/utils/security.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';

export function classifyMediaKind(mimeType: string, filename: string): 'image' | 'video' | 'audio' | 'document' {
  const mime = (mimeType || '').toLowerCase();
  const ext = extname(filename || '').toLowerCase();
  if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['.mp4', '.3gp', '.mov', '.webm', '.avi'].includes(ext)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['.mp3', '.ogg', '.opus', '.m4a', '.aac', '.wav', '.amr'].includes(ext)) {
    return 'audio';
  }
  return 'document';
}

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async recordUpload(
    caller: RequestUserContext,
    file: { originalname: string; filename: string; mimetype: string; size: number },
    url: string,
  ) {
    const mediaKind = classifyMediaKind(file.mimetype, file.originalname);
    const created = await this.prisma.mediaFile.create({
      data: {
        accountId: caller.accountId,
        uploadedById: caller.userId,
        filename: file.originalname || file.filename,
        storedName: file.filename,
        url,
        mimeType: file.mimetype || 'application/octet-stream',
        mediaKind,
        size: file.size || 0,
      },
      include: {
        uploadedBy: {
          select: { id: true, fullName: true, role: true, username: true, email: true },
        },
      },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'MEDIA_UPLOADED',
      category: 'MEDIA',
      targetType: 'MediaFile',
      targetId: created.id,
      metadata: {
        filename: created.filename,
        mediaKind: created.mediaKind,
        size: created.size,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'media:updated', { id: created.id });

    return caller.role === 'ADMIN'
      ? created
      : { ...created, uploadedBy: undefined };
  }

  async list(
    caller: RequestUserContext,
    query: { kind?: string; search?: string; from?: string; to?: string },
  ) {
    const createdAt: { gte?: Date; lte?: Date } = {};
    if (query.from) {
      const d = new Date(query.from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (query.to) {
      const d = new Date(query.to);
      if (!Number.isNaN(d.getTime())) createdAt.lte = d;
    }

    const cleanKind = query.kind?.trim().toLowerCase();
    const rows = await this.prisma.mediaFile.findMany({
      where: {
        accountId: caller.accountId,
        ...(cleanKind && cleanKind !== 'all' ? { mediaKind: cleanKind } : {}),
        ...(createdAt.gte || createdAt.lte ? { createdAt } : {}),
        ...(query.search?.trim()
          ? { filename: { contains: query.search.trim(), mode: 'insensitive' } }
          : {}),
      },
      ...(caller.role === 'ADMIN'
        ? {
            include: {
              uploadedBy: {
                select: { id: true, fullName: true, role: true, username: true, email: true },
              },
            },
          }
        : {}),
      orderBy: { createdAt: 'desc' },
      take: 300,
    });

    return rows;
  }

  async deleteAsAdmin(caller: RequestUserContext, id: string) {
    const item = await this.prisma.mediaFile.findFirst({
      where: { id, accountId: caller.accountId },
    });
    if (!item) {
      throw new NotFoundException('Media file not found');
    }

    await this.prisma.mediaFile.delete({ where: { id: item.id } });

    if (item.url.startsWith('/api/uploads/')) {
      const rel = item.url.replace(/^\/api\/uploads\//, '').replace(/\.\./g, '');
      const diskPath = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads', rel);
      await unlink(diskPath).catch(() => undefined);
    }

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'MEDIA_DELETED_BY_ADMIN',
      category: 'MEDIA',
      targetType: 'MediaFile',
      targetId: item.id,
      metadata: { filename: item.filename, url: item.url },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    this.realtime.emitToAccount(caller.accountId, 'media:updated', { id: item.id, deleted: true });
    return { ok: true };
  }
}

@Controller('api/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get()
  @RequirePermission('media_library', 'read')
  async list(
    @CurrentUser() caller: RequestUserContext,
    @Query('kind') kind?: string,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.media.list(caller, { kind, search, from, to });
  }

  @Post('upload')
  @RequirePermission('media_library', 'write')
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
  async upload(
    @CurrentUser() caller: RequestUserContext,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('File required');
    const url = `/api/uploads/outbound/${file.filename}`;
    return this.media.recordUpload(caller, file, url);
  }

  /** Strictly Admin-Only delete across all Admin accounts */
  @Delete(':id')
  @Roles('ADMIN')
  async remove(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    return this.media.deleteAsAdmin(caller, id);
  }
}

@Module({
  controllers: [MediaController],
  providers: [MediaService],
  exports: [MediaService],
})
export class MediaModule {}
