import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { hashPassword, verifyPassword } from './password.util';
import { decryptSecret, encryptSecret } from './encryption.util';
import { parseUserAgent } from '../utils/user-agent.util';
import { verifyMetaSignature } from '../../modules/whatsapp/meta-client';

test('scrypt password hash & verify works for custom credentials', () => {
  const hash = hashPassword('admin123');
  assert.equal(verifyPassword('admin123', hash), true);
  assert.equal(verifyPassword('wrongpass', hash), false);
});

test('AES-256-GCM secret encryption round-trips cleanly', () => {
  process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const cipher = encryptSecret('EAABsbCS1iHgBA...');
  assert.notEqual(cipher, 'EAABsbCS1iHgBA...');
  assert.equal(decryptSecret(cipher), 'EAABsbCS1iHgBA...');
});

test('User-Agent parser extracts browser, OS, and deviceType', () => {
  const winChrome = parseUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  );
  assert.equal(winChrome.browser, 'Chrome 131');
  assert.equal(winChrome.os, 'Windows 10/11');
  assert.equal(winChrome.deviceType, 'Desktop');

  const mobile = parseUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36');
  assert.equal(mobile.os, 'Android 14');
  assert.equal(mobile.deviceType, 'Mobile');
});

test('Meta webhook HMAC-SHA256 signature verification validates accurately', () => {
  process.env.META_APP_SECRET = 'secret-one,secret-two';
  const body = Buffer.from('{"entry":[]}');
  const sig2 = 'sha256=' + createHmac('sha256', 'secret-two').update(body).digest('hex');
  assert.equal(verifyMetaSignature(body, sig2), true);
  assert.equal(verifyMetaSignature(body, 'sha256=' + '0'.repeat(64)), false);
});
