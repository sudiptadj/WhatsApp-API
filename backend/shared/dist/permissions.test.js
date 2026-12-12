"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const permissions_1 = require("./permissions");
(0, node_test_1.default)('write implies read when normalizing permissions', () => {
    const normalized = (0, permissions_1.normalizePermissions)({
        inbox: { read: false, write: true },
        contacts: { read: true, write: false },
    });
    strict_1.default.deepEqual(normalized.inbox, { read: true, write: true });
    strict_1.default.deepEqual(normalized.contacts, { read: true, write: false });
});
(0, node_test_1.default)('read-only user cannot pass write check', () => {
    const perms = (0, permissions_1.normalizePermissions)({
        inbox: { read: true, write: false },
    });
    strict_1.default.equal((0, permissions_1.hasModulePermission)('AGENT', perms, 'inbox', 'read'), true);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('AGENT', perms, 'inbox', 'write'), false);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('TEAM_LEADER', perms, 'inbox', 'write'), false);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('AGENT', perms, 'broadcasts', 'read'), false);
});
(0, node_test_1.default)('ADMIN has full read and write access across all modules', () => {
    strict_1.default.equal((0, permissions_1.hasModulePermission)('ADMIN', {}, 'audit_logs', 'write'), true);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('ADMIN', {}, 'settings', 'write'), true);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('ADMIN', {}, 'contacts', 'import'), true);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('ADMIN', {}, 'contacts', 'export'), true);
});
(0, node_test_1.default)('contacts import and export permissions are gated independently and imply read', () => {
    const perms = (0, permissions_1.normalizePermissions)({
        contacts: { read: false, write: false, import: true, export: false },
    });
    strict_1.default.equal((0, permissions_1.hasModulePermission)('AGENT', perms, 'contacts', 'read'), true);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('AGENT', perms, 'contacts', 'write'), false);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('AGENT', perms, 'contacts', 'import'), true);
    strict_1.default.equal((0, permissions_1.hasModulePermission)('AGENT', perms, 'contacts', 'export'), false);
});
