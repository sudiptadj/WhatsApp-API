import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import express from 'express';
import { join } from 'node:path';
import { AppModule } from './app.module';

import {
  assertProductionSecrets,
  createInMemoryRateLimiter,
  isAllowedCorsOrigin,
} from './common/utils/security.util';

async function bootstrap() {
  assertProductionSecrets();

  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    bufferLogs: true,
  });

  const httpAdapter = app.getHttpAdapter().getInstance();
  httpAdapter.set('trust proxy', 1);
  httpAdapter.disable?.('x-powered-by');

  const authRateLimiter = createInMemoryRateLimiter({ windowMs: 15 * 60_000, max: 30 });
  const publicApiRateLimiter = createInMemoryRateLimiter({ windowMs: 60_000, max: 300 });
  const uploadRateLimiter = createInMemoryRateLimiter({ windowMs: 60_000, max: 60 });

  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');

    const path = req.path || req.url || '';
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';

    if (
      req.method === 'POST' &&
      (path === '/api/auth/login' || path === '/api/auth/reset-expired-password')
    ) {
      const check = authRateLimiter.check(`auth:${clientIp}`);
      if (!check.allowed) {
        res.setHeader('Retry-After', String(check.retryAfterSec));
        res.status(429).json({
          statusCode: 429,
          message: 'Too many authentication attempts. Please wait and try again.',
        });
        return;
      }
    } else if (path.startsWith('/api/v1/')) {
      const check = publicApiRateLimiter.check(`v1:${clientIp}`);
      if (!check.allowed) {
        res.setHeader('Retry-After', String(check.retryAfterSec));
        res.status(429).json({
          statusCode: 429,
          message: 'API rate limit exceeded. Please slow down.',
        });
        return;
      }
    } else if (
      req.method === 'POST' &&
      (path === '/api/media/upload' || path === '/api/whatsapp/upload')
    ) {
      const check = uploadRateLimiter.check(`upload:${clientIp}`);
      if (!check.allowed) {
        res.setHeader('Retry-After', String(check.retryAfterSec));
        res.status(429).json({
          statusCode: 429,
          message: 'Upload rate limit exceeded. Please wait a moment.',
        });
        return;
      }
    }

    next();
  });

  app.use(cookieParser());

  const allowedOrigins = (process.env.WEB_ORIGIN || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      callback(null, isAllowedCorsOrigin(origin));
    },
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Serve mirrored/uploaded WhatsApp media with nosniff + sandbox CSP (blocks Stored XSS)
  const uploadsDir = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads');
  app.use(
    '/api/uploads',
    express.static(uploadsDir, {
      dotfiles: 'deny',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    }),
  );

  const port = Number(process.env.API_PORT || 4000);
  await app.listen(port);
  console.log(`MeadowKart NestJS API running on http://localhost:${port}`);
}

bootstrap();
