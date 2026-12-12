import test from 'node:test';
import assert from 'node:assert/strict';
import { JwtService } from '@nestjs/jwt';
import { AuthController } from '../../modules/auth/auth.controller';
import {
  DEV_DEFAULT_ENCRYPTION_KEY,
  DEV_DEFAULT_JWT_SECRET,
  assertProductionSecrets,
  createInMemoryRateLimiter,
  isAllowedCorsOrigin,
  isAllowedUploadFile,
  isSafeExternalUrl,
} from './security.util';

test('isSafeExternalUrl blocks localhost, loopback, private IPv4, cloud metadata, IPv6 internal, and obfuscated IPs', () => {
  const blocked = [
    'http://localhost:4000/api',
    'http://127.0.0.1:8080/hook',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://10.0.0.5/internal',
    'http://192.168.1.10/admin',
    'http://172.16.5.4/secret',
    'http://0.0.0.0:3000/',
    'http://[::1]:4000/',
    'http://[fe80::1]/',
    'http://[fc00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://2130706433/',
    'http://0x7f000001/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:pass@example.com/hook',
  ];
  for (const target of blocked) {
    assert.equal(isSafeExternalUrl(target), false, `Expected blocked: ${target}`);
  }
  assert.equal(isSafeExternalUrl('https://hooks.example.com/meadowkart'), true);
  assert.equal(isSafeExternalUrl('https://cdn.meadowkart.com/media/banner.jpg'), true);
});

test('isAllowedUploadFile blocks Stored XSS / scriptable uploads and allows safe CRM media', () => {
  assert.equal(isAllowedUploadFile('payload.html', 'text/html').ok, false);
  assert.equal(isAllowedUploadFile('xss.svg', 'image/svg+xml').ok, false);
  assert.equal(isAllowedUploadFile('evil.js', 'application/javascript').ok, false);
  assert.equal(isAllowedUploadFile('shell.php', 'application/x-httpd-php').ok, false);
  assert.equal(isAllowedUploadFile('fake.png', 'text/html').ok, false);
  assert.equal(isAllowedUploadFile('noext', 'image/png').ok, false);

  assert.equal(isAllowedUploadFile('photo.jpg', 'image/jpeg').ok, true);
  assert.equal(isAllowedUploadFile('invoice.pdf', 'application/pdf').ok, true);
  assert.equal(isAllowedUploadFile('demo.mp4', 'video/mp4').ok, true);
  assert.equal(isAllowedUploadFile('voice.ogg', 'audio/ogg').ok, true);
  assert.equal(isAllowedUploadFile('contacts.csv', 'text/csv').ok, true);
});

test('AuthController.browserClosed ignores forged unauthenticated sessionId and requires valid JWT', async () => {
  const terminated: Array<[string, string]> = [];
  const jwtService = new JwtService({ secret: DEV_DEFAULT_JWT_SECRET });
  const controller = new AuthController(
    {} as never,
    {
      terminateSession: async (sid: string, reason: string) => {
        terminated.push([sid, reason]);
      },
    } as never,
    jwtService,
  );

  const clearedCookies: string[] = [];
  const fakeRes = {
    clearCookie: (name: string) => {
      clearedCookies.push(name);
    },
  } as never;

  await controller.browserClosed(
    { cookies: {}, headers: {} } as never,
    { sessionId: 'victim-session-123' },
    fakeRes,
  );
  assert.equal(terminated.length, 0);

  const validToken = await jwtService.signAsync({ sid: 'real-session-456' });
  await controller.browserClosed(
    { cookies: { mk_access_token: validToken }, headers: {} } as never,
    { sessionId: 'victim-session-123' },
    fakeRes,
  );
  assert.deepEqual(terminated, [['real-session-456', 'BROWSER_CLOSED']]);
  assert.equal(clearedCookies.length, 2);
});

test('createInMemoryRateLimiter blocks requests exceeding configured window threshold', () => {
  const limiter = createInMemoryRateLimiter({ windowMs: 60_000, max: 3 });
  assert.equal(limiter.check('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 1001).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 1002).allowed, true);
  const blocked = limiter.check('1.2.3.4', 1003);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec > 0);
  assert.equal(limiter.check('1.2.3.4', 65_000).allowed, true);
});

test('assertProductionSecrets rejects default dev secrets when NODE_ENV=production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevJwt = process.env.JWT_ACCESS_SECRET;
  const prevEnc = process.env.ENCRYPTION_KEY;
  try {
    process.env.NODE_ENV = 'production';
    process.env.JWT_ACCESS_SECRET = DEV_DEFAULT_JWT_SECRET;
    process.env.ENCRYPTION_KEY = DEV_DEFAULT_ENCRYPTION_KEY;
    assert.throws(() => assertProductionSecrets(), /FATAL SECURITY ERROR/);
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.JWT_ACCESS_SECRET = prevJwt;
    process.env.ENCRYPTION_KEY = prevEnc;
  }
});

test('isAllowedCorsOrigin enforces strict WEB_ORIGIN allowlist in production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevOrigin = process.env.WEB_ORIGIN;
  try {
    process.env.NODE_ENV = 'production';
    process.env.WEB_ORIGIN = 'https://crm.meadowkart.com';
    assert.equal(isAllowedCorsOrigin('https://crm.meadowkart.com'), true);
    assert.equal(isAllowedCorsOrigin('https://evil.ngrok-free.dev'), false);
    assert.equal(isAllowedCorsOrigin('http://localhost:3000'), false);
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.WEB_ORIGIN = prevOrigin;
  }
});
