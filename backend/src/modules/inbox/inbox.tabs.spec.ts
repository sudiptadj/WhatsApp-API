import test from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { InboxController } from './inbox.module';

function matchFilter(row: any, where: any): boolean {
  if (!where) return true;
  if (where.accountId && row.accountId !== where.accountId) return false;
  if (where.inboxChannel && row.inboxChannel !== where.inboxChannel) return false;
  if (where.assignedAgentId) {
    if (typeof where.assignedAgentId === 'string' && row.assignedAgentId !== where.assignedAgentId) {
      return false;
    }
    if (
      Array.isArray(where.assignedAgentId.in) &&
      !where.assignedAgentId.in.includes(row.assignedAgentId)
    ) {
      return false;
    }
  }
  if (where.needsAttention !== undefined && row.needsAttention !== where.needsAttention) return false;
  if (where.chatStartedAt === null && row.chatStartedAt !== null) return false;
  if (where.chatStartedAt?.not === null && row.chatStartedAt === null) return false;
  if (where.status) {
    if (typeof where.status === 'string' && row.status !== where.status) return false;
    if (where.status.not && row.status === where.status.not) return false;
  }
  if (where.windowExpiresAt === null && row.windowExpiresAt !== null) return false;
  if (where.windowExpiresAt) {
    const val = row.windowExpiresAt ? new Date(row.windowExpiresAt).getTime() : null;
    if (where.windowExpiresAt.gt && (val === null || val <= where.windowExpiresAt.gt.getTime())) {
      return false;
    }
    if (where.windowExpiresAt.lte && (val === null || val > where.windowExpiresAt.lte.getTime())) {
      return false;
    }
  }
  if (where.lastMessageAt) {
    const t = row.lastMessageAt ? new Date(row.lastMessageAt).getTime() : null;
    if (t === null) return false;
    if (where.lastMessageAt.gte && t < where.lastMessageAt.gte.getTime()) return false;
    if (where.lastMessageAt.lte && t > where.lastMessageAt.lte.getTime()) return false;
  }
  if (where.lastMessageAt === null && row.lastMessageAt !== null) return false;
  if (where.updatedAt) {
    const t = row.updatedAt ? new Date(row.updatedAt).getTime() : null;
    if (t === null) return false;
    if (where.updatedAt.gte && t < where.updatedAt.gte.getTime()) return false;
    if (where.updatedAt.lte && t > where.updatedAt.lte.getTime()) return false;
  }
  if (Array.isArray(where.AND) && !where.AND.every((c: any) => matchFilter(row, c))) return false;
  if (Array.isArray(where.OR) && !where.OR.some((c: any) => matchFilter(row, c))) return false;
  return true;
}

test('Inbox 5-tab lifecycle moves Unread -> Open -> Closed (within 24h) -> 24 Hours Closed Messages after window expiry', async () => {
  const now = Date.now();
  const futureWindow = new Date(now + 12 * 3600_000);
  const pastWindow = new Date(now - 2 * 3600_000);
  const threeDaysAgo = new Date(now - 72 * 3600_000);

  const conversations = [
    {
      id: 'c-unread',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      status: 'open',
      chatStartedAt: null,
      needsAttention: false,
      windowExpiresAt: futureWindow,
      lastCustomerMessageAt: new Date(now - 3600_000),
      lastMessageAt: new Date(now - 3600_000),
      updatedAt: new Date(now - 3600_000),
      customerName: 'Unread Customer',
      customerPhone: '+919900000001',
      contact: { id: 'ct-1', name: 'Unread Customer', phone: '+919900000001', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
    {
      id: 'c-open',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      status: 'open',
      chatStartedAt: new Date(now - 1800_000),
      needsAttention: false,
      windowExpiresAt: futureWindow,
      lastCustomerMessageAt: new Date(now - 3600_000),
      lastMessageAt: new Date(now - 1200_000),
      updatedAt: new Date(now - 1200_000),
      customerName: 'Open Customer',
      customerPhone: '+919900000002',
      contact: { id: 'ct-2', name: 'Open Customer', phone: '+919900000002', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
    {
      id: 'c-urgent',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      status: 'open',
      chatStartedAt: null,
      needsAttention: true,
      windowExpiresAt: futureWindow,
      lastCustomerMessageAt: new Date(now - 1800_000),
      lastMessageAt: new Date(now - 1800_000),
      updatedAt: new Date(now - 1800_000),
      customerName: 'Urgent Customer',
      customerPhone: '+919900000003',
      contact: { id: 'ct-3', name: 'Urgent Customer', phone: '+919900000003', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
    {
      id: 'c-closed-active',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      status: 'closed',
      closedAt: new Date(now - 900_000),
      chatStartedAt: null,
      needsAttention: false,
      windowExpiresAt: futureWindow,
      lastCustomerMessageAt: new Date(now - 3600_000),
      lastMessageAt: new Date(now - 900_000),
      updatedAt: new Date(now - 900_000),
      customerName: 'Closed Within 24h',
      customerPhone: '+919900000004',
      contact: { id: 'ct-4', name: 'Closed Within 24h', phone: '+919900000004', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
    {
      id: 'c-closed-expired',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      status: 'closed',
      closedAt: threeDaysAgo,
      chatStartedAt: null,
      needsAttention: false,
      windowExpiresAt: pastWindow,
      lastCustomerMessageAt: threeDaysAgo,
      lastMessageAt: threeDaysAgo,
      updatedAt: threeDaysAgo,
      customerName: 'Old Closed Expired',
      customerPhone: '+919988776655',
      contact: { id: 'ct-5', name: 'Old Closed Expired', phone: '+919988776655', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
  ];

  const prismaMock: any = {
    account: {
      findUniqueOrThrow: async () => ({ id: 'acc-1', numberMaskingEnabled: false }),
    },
    conversation: {
      count: async ({ where }: any) => conversations.filter((r) => matchFilter(r, where)).length,
      findMany: async ({ where }: any) => conversations.filter((r) => matchFilter(r, where)),
    },
  };

  const controller = new InboxController(prismaMock, { log: async () => undefined } as any, {
    emitToAccount: () => undefined,
  } as any);

  const caller: any = {
    userId: 'admin-1',
    accountId: 'acc-1',
    role: 'ADMIN',
    permissions: {},
  };

  const summary = await controller.summary(caller);
  assert.equal(summary.totalPrimaryCount, 4); // all active 24h chats
  assert.equal(summary.unreadCount, 2); // c-unread + c-urgent (Start Chat not clicked yet)
  assert.equal(summary.openCount, 1); // c-open
  assert.equal(summary.needsAttentionCount, 1); // c-urgent
  assert.equal(summary.closedCount, 1); // c-closed-active only (within 24h)
  assert.equal(summary.expired24hCount, 1); // c-closed-expired moved after 24h expiry

  const allTab = await controller.listConversations(caller, 'all');
  assert.deepEqual(
    allTab.map((c) => c.id),
    ['c-unread', 'c-open', 'c-urgent', 'c-closed-active'],
  );

  const unreadTab = await controller.listConversations(caller, undefined, 'unread');
  assert.deepEqual(
    unreadTab.map((c) => c.id),
    ['c-unread', 'c-urgent'],
  );

  const openTab = await controller.listConversations(caller, 'open');
  assert.deepEqual(
    openTab.map((c) => c.id),
    ['c-open'],
  );

  const closedTab = await controller.listConversations(caller, 'closed');
  assert.deepEqual(
    closedTab.map((c) => c.id),
    ['c-closed-active'],
  );

  const expiredByPhone = await controller.listConversations(
    caller,
    undefined,
    'expired_24h',
    '9988776655',
    undefined,
    undefined,
    new Date(now - 96 * 3600_000).toISOString(),
    new Date(now - 48 * 3600_000).toISOString(),
  );
  assert.deepEqual(
    expiredByPhone.map((c) => c.id),
    ['c-closed-expired'],
  );
});

test('24h Closed Messages enforces Admin closed_24h permission and 30d (Agent) / 60d (TL) / unlimited (Admin) retention', async () => {
  const now = Date.now();
  const expiredWindow = new Date(now - 3600_000);
  const d10 = new Date(now - 10 * 86_400_000);
  const d45 = new Date(now - 45 * 86_400_000);
  const d90 = new Date(now - 90 * 86_400_000);

  const conversations = [
    {
      id: 'exp-10d',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      assignedAgentId: 'agent-1',
      status: 'closed',
      windowExpiresAt: expiredWindow,
      lastCustomerMessageAt: d10,
      lastMessageAt: d10,
      updatedAt: d10,
      customerName: 'Ten Days',
      customerPhone: '+919900000010',
      contact: { id: 'ct-10', name: 'Ten Days', phone: '+919900000010', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
    {
      id: 'exp-45d',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      assignedAgentId: 'agent-1',
      status: 'closed',
      windowExpiresAt: expiredWindow,
      lastCustomerMessageAt: d45,
      lastMessageAt: d45,
      updatedAt: d45,
      customerName: 'Forty Five Days',
      customerPhone: '+919900000045',
      contact: { id: 'ct-45', name: 'Forty Five Days', phone: '+919900000045', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
    {
      id: 'exp-90d',
      accountId: 'acc-1',
      inboxChannel: 'primary',
      assignedAgentId: 'agent-1',
      status: 'open',
      windowExpiresAt: expiredWindow,
      lastCustomerMessageAt: d90,
      lastMessageAt: d90,
      updatedAt: d90,
      customerName: 'Ninety Days',
      customerPhone: '+919900000090',
      contact: { id: 'ct-90', name: 'Ninety Days', phone: '+919900000090', tags: [] },
      messages: [],
      assignmentEvents: [],
    },
  ];

  const prismaMock: any = {
    account: {
      findUniqueOrThrow: async () => ({ id: 'acc-1', numberMaskingEnabled: false }),
    },
    agentGroupMember: {
      findMany: async () => [{ groupId: 'grp-1', userId: 'agent-1' }],
    },
    conversation: {
      count: async ({ where }: any) => conversations.filter((r) => matchFilter(r, where)).length,
      findMany: async ({ where }: any) => conversations.filter((r) => matchFilter(r, where)),
      findUnique: async ({ where }: any) => conversations.find((r) => r.id === where.id) ?? null,
    },
  };

  const controller = new InboxController(prismaMock, { log: async () => undefined } as any, {
    emitToAccount: () => undefined,
  } as any);

  const agentDenied: any = {
    userId: 'agent-1',
    accountId: 'acc-1',
    role: 'AGENT',
    permissions: { inbox: { read: true, write: true } },
  };
  await assert.rejects(
    () => controller.listConversations(agentDenied, undefined, 'expired_24h'),
    (err: unknown) => err instanceof ForbiddenException,
  );
  await assert.rejects(
    () => controller.getConversation(agentDenied, 'exp-10d'),
    (err: unknown) => err instanceof ForbiddenException,
  );

  // Agent WITH closed_24h permission sees ONLY last 30 days (ignores spoofed 120-day from param)
  const agentAllowed: any = {
    userId: 'agent-1',
    accountId: 'acc-1',
    role: 'AGENT',
    permissions: { inbox: { read: true, write: true }, closed_24h: { read: true, write: true } },
  };
  const agentList = await controller.listConversations(
    agentAllowed,
    undefined,
    'expired_24h',
    undefined,
    undefined,
    undefined,
    new Date(now - 120 * 86_400_000).toISOString(),
    new Date(now).toISOString(),
  );
  assert.deepEqual(
    agentList.map((c) => c.id),
    ['exp-10d'],
  );
  await assert.rejects(
    () => controller.getConversation(agentAllowed, 'exp-45d'),
    (err: unknown) => err instanceof ForbiddenException,
  );

  // TL WITH closed_24h permission sees up to last 60 days (10d + 45d, NOT 90d)
  const tlAllowed: any = {
    userId: 'tl-1',
    accountId: 'acc-1',
    role: 'TEAM_LEADER',
    permissions: { inbox: { read: true, write: true }, closed_24h: { read: true, write: true } },
  };
  const tlList = await controller.listConversations(tlAllowed, undefined, 'expired_24h');
  assert.deepEqual(
    tlList.map((c) => c.id),
    ['exp-10d', 'exp-45d'],
  );
  await assert.rejects(
    () => controller.getConversation(tlAllowed, 'exp-90d'),
    (err: unknown) => err instanceof ForbiddenException,
  );

  // Admin has unlimited retention (sees 10d, 45d, 90d) + calendar date filter works
  const adminCaller: any = {
    userId: 'admin-1',
    accountId: 'acc-1',
    role: 'ADMIN',
    permissions: {},
  };
  const adminAll = await controller.listConversations(adminCaller, undefined, 'expired_24h');
  assert.deepEqual(
    adminAll.map((c) => c.id),
    ['exp-10d', 'exp-45d', 'exp-90d'],
  );
  const adminCalendarOnly = await controller.listConversations(
    adminCaller,
    undefined,
    'expired_24h',
    undefined,
    undefined,
    undefined,
    new Date(now - 100 * 86_400_000).toISOString(),
    new Date(now - 80 * 86_400_000).toISOString(),
  );
  assert.deepEqual(
    adminCalendarOnly.map((c) => c.id),
    ['exp-90d'],
  );
});
