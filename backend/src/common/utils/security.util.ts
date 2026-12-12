import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { extname } from 'node:path';

export const DEV_DEFAULT_JWT_SECRET = 'meadowkart-dev-access-secret-change-me-32chars';
export const DEV_DEFAULT_ENCRYPTION_KEY = 'meadowkart-dev-key';

const BLOCKED_UPLOAD_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.xml',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.php',
  '.phtml',
  '.asp',
  '.aspx',
  '.jsp',
  '.sh',
  '.bash',
  '.bat',
  '.cmd',
  '.ps1',
  '.exe',
  '.dll',
  '.msi',
  '.vbs',
  '.hta',
  '.jar',
  '.swf',
]);

const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.mp4',
  '.3gp',
  '.mov',
  '.webm',
  '.aac',
  '.m4a',
  '.mp3',
  '.amr',
  '.ogg',
  '.opus',
  '.wav',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.txt',
  '.csv',
  '.rtf',
  '.zip',
]);

const BLOCKED_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'text/xml',
  'application/xml',
  'application/x-msdownload',
  'application/x-sh',
  'application/x-bat',
]);

const ALLOWED_MIME_PREFIXES = ['image/', 'video/', 'audio/', 'text/plain', 'text/csv'];
const ALLOWED_APPLICATION_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/rtf',
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
  'application/ogg',
]);

export function isAllowedUploadFile(
  originalName?: string | null,
  mimeType?: string | null,
): { ok: true } | { ok: false; reason: string } {
  const cleanMime = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (cleanMime && BLOCKED_MIME_TYPES.has(cleanMime)) {
    return { ok: false, reason: `Blocked MIME type: ${cleanMime}` };
  }

  const ext = extname(String(originalName || '').trim()).toLowerCase();
  if (ext && BLOCKED_UPLOAD_EXTENSIONS.has(ext)) {
    return { ok: false, reason: `Blocked file extension: ${ext}` };
  }

  if (!ext || !ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      reason: `Unsupported file extension "${ext || '(none)'}". Allowed: images, video, audio, PDF, Office docs, TXT, CSV, ZIP.`,
    };
  }

  if (cleanMime) {
    const mimeOk =
      ALLOWED_MIME_PREFIXES.some((prefix) => cleanMime.startsWith(prefix)) ||
      ALLOWED_APPLICATION_MIMES.has(cleanMime);
    if (!mimeOk) {
      return { ok: false, reason: `Unsupported MIME type: ${cleanMime}` };
    }
  }

  return { ok: true };
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = isIP(ip);
  if (version === 0) return true;

  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(ip.slice('::ffff:'.length));
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (/^fe[89ab][0-9a-f]?:/i.test(ip)) return true;
    if (ip.startsWith('ff')) return true;
    return false;
  }

  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

export function isSafeExternalUrl(
  rawUrl: string,
  options?: { allowLocalInDev?: boolean },
): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;

  const allowLocal =
    Boolean(options?.allowLocalInDev) && process.env.NODE_ENV === 'development';
  if (allowLocal && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) {
    return true;
  }

  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata.azure.com'
  ) {
    return false;
  }

  // Reject hex/octal/single-integer obfuscated IPv4 hostnames
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return false;
  }
  if (isIP(host) !== 0) {
    return !isPrivateOrReservedIp(host);
  }
  const dottedOctal = host.split('.');
  if (
    dottedOctal.length === 4 &&
    dottedOctal.every((seg) => /^0[0-7]+$/.test(seg) || /^0x[0-9a-f]+$/i.test(seg))
  ) {
    return false;
  }

  return true;
}

export async function assertSafeOutboundUrl(
  rawUrl: string,
  options?: { allowLocalInDev?: boolean },
): Promise<URL> {
  if (!isSafeExternalUrl(rawUrl, options)) {
    throw new Error('Unsafe or disallowed external URL target');
  }
  const parsed = new URL(rawUrl.trim());
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowLocal =
    Boolean(options?.allowLocalInDev) && process.env.NODE_ENV === 'development';

  if (isIP(host) === 0 && !(allowLocal && host === 'localhost')) {
    try {
      const records = await lookup(host, { all: true });
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          throw new Error(`DNS resolved to private/reserved IP (${rec.address})`);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('DNS resolved to private')) {
        throw err;
      }
      // Allow actual HTTP fetch to handle genuine network/DNS failures cleanly
    }
  }

  return parsed;
}

export function isAllowedCorsOrigin(origin?: string | null): boolean {
  if (!origin) return true;
  const cleanOrigin = origin.trim().replace(/\/+$/, '');
  const rawAllowed = process.env.WEB_ORIGIN || 'http://localhost:3000,http://localhost:5000';
  const configured = rawAllowed
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (configured.includes(cleanOrigin)) {
    return true;
  }

  if (process.env.NODE_ENV !== 'production') {
    if (
      /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/i.test(cleanOrigin) ||
      /^https:\/\/[a-z0-9-]+\.ngrok-free\.(dev|app)$/i.test(cleanOrigin) ||
      /^https:\/\/[a-z0-9-]+\.ngrok\.io$/i.test(cleanOrigin) ||
      /^https:\/\/[a-z0-9-]+\.loca\.lt$/i.test(cleanOrigin)
    ) {
      return true;
    }
  }

  return false;
}

export function assertProductionSecrets(): void {
  if (process.env.NODE_ENV !== 'production') return;

  const jwtSecret = process.env.JWT_ACCESS_SECRET || '';
  const encKey = process.env.ENCRYPTION_KEY || '';
  const placeholderJwtSecrets = new Set([
    DEV_DEFAULT_JWT_SECRET,
    'change-this-to-a-long-random-secret-32chars-min',
    'change-this-to-another-long-random-secret-32chars',
  ]);
  const placeholderEncKeys = new Set([
    DEV_DEFAULT_ENCRYPTION_KEY,
    '0000000000000000000000000000000000000000000000000000000000000000',
  ]);

  if (!jwtSecret || placeholderJwtSecrets.has(jwtSecret) || jwtSecret.length < 32) {
    throw new Error(
      'FATAL SECURITY ERROR: JWT_ACCESS_SECRET must be set to a strong >=32 char secret in production (default dev secret is forbidden).',
    );
  }
  if (!encKey || placeholderEncKeys.has(encKey) || encKey.length < 16) {
    throw new Error(
      'FATAL SECURITY ERROR: ENCRYPTION_KEY must be set to a strong >=16 char secret in production (default dev key is forbidden).',
    );
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function createInMemoryRateLimiter(options: {
  windowMs: number;
  max: number;
  maxEntries?: number;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const maxEntries = options.maxEntries ?? 10_000;

  return {
    check(key: string, nowMs = Date.now()): RateLimitResult {
      if (hits.size >= maxEntries) {
        for (const [k, entry] of hits) {
          if (entry.resetAt <= nowMs) hits.delete(k);
          if (hits.size < maxEntries * 0.8) break;
        }
        while (hits.size >= maxEntries) {
          const oldestKey = hits.keys().next().value;
          if (!oldestKey) break;
          hits.delete(oldestKey);
        }
      }

      const existing = hits.get(key);
      if (!existing || existing.resetAt <= nowMs) {
        hits.set(key, { count: 1, resetAt: nowMs + options.windowMs });
        return {
          allowed: true,
          remaining: Math.max(0, options.max - 1),
          retryAfterSec: Math.ceil(options.windowMs / 1000),
        };
      }

      existing.count += 1;
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
      if (existing.count > options.max) {
        return { allowed: false, remaining: 0, retryAfterSec };
      }
      return {
        allowed: true,
        remaining: Math.max(0, options.max - existing.count),
        retryAfterSec,
      };
    },
    clear() {
      hits.clear();
    },
  };
}
