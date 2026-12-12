import assert from 'node:assert/strict';
import test from 'node:test';
import { hasModulePermission, normalizePermissions } from './permissions';

test('write implies read when normalizing permissions', () => {
  const normalized = normalizePermissions({
    inbox: { read: false, write: true },
    contacts: { read: true, write: false },
  });
  assert.deepEqual(normalized.inbox, { read: true, write: true });
  assert.deepEqual(normalized.contacts, { read: true, write: false });
});

test('read-only user cannot pass write check', () => {
  const perms = normalizePermissions({
    inbox: { read: true, write: false },
  });
  assert.equal(hasModulePermission('AGENT', perms, 'inbox', 'read'), true);
  assert.equal(hasModulePermission('AGENT', perms, 'inbox', 'write'), false);
  assert.equal(hasModulePermission('TEAM_LEADER', perms, 'inbox', 'write'), false);
  assert.equal(hasModulePermission('AGENT', perms, 'broadcasts', 'read'), false);
});

test('ADMIN has full read and write access across all modules', () => {
  assert.equal(hasModulePermission('ADMIN', {}, 'audit_logs', 'write'), true);
  assert.equal(hasModulePermission('ADMIN', {}, 'settings', 'write'), true);
  assert.equal(hasModulePermission('ADMIN', {}, 'contacts', 'import'), true);
  assert.equal(hasModulePermission('ADMIN', {}, 'contacts', 'export'), true);
});

test('contacts import and export permissions are gated independently and imply read', () => {
  const perms = normalizePermissions({
    contacts: { read: false, write: false, import: true, export: false },
  });
  assert.equal(hasModulePermission('AGENT', perms, 'contacts', 'read'), true);
  assert.equal(hasModulePermission('AGENT', perms, 'contacts', 'write'), false);
  assert.equal(hasModulePermission('AGENT', perms, 'contacts', 'import'), true);
  assert.equal(hasModulePermission('AGENT', perms, 'contacts', 'export'), false);
});
