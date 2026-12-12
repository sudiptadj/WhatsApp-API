import test from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  DEFAULT_AGENT_PERMISSIONS,
  DEFAULT_TEAM_LEADER_PERMISSIONS,
  hasModulePermission,
} from '@meadowkart/shared';
import { AuthService } from './auth.service';
import { UsersController } from '../users/users.controller';
import { hashPassword } from '../../common/crypto/password.util';

interface MockUser {
  id: string;
  accountId: string;
  fullName: string;
  identifierType: 'USERNAME' | 'EMAIL';
  username: string | null;
  email: string | null;
  passwordHash: string;
  avatarUrl: string | null;
  role: 'ADMIN' | 'TEAM_LEADER' | 'AGENT';
  permissions: Record<string, unknown>;
  maxDevices: number;
  roundRobinEnabled: boolean;
  notificationToneKey: string;
  appearanceMode: string;
  appearanceTheme: string;
  isActive: boolean;
  pendingAdminApproval: boolean;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  createdByUserId: string | null;
  passwordChangedAt: Date;
  failedAttemptsCount: number;
  lockoutTier: number;
  suspendedUntil: Date | null;
  accountStatus: 'Active' | 'Temp_Suspended' | 'Perm_Suspended';
}

function createHarness(initialUsers: MockUser[]) {
  const users = new Map<string, MockUser>(initialUsers.map((u) => [u.id, { ...u }]));
  const histories: Array<{ id: string; userId: string; passwordHash: string; createdAt: Date }> =
    initialUsers.map((u, idx) => ({
      id: `h-init-${idx}`,
      userId: u.id,
      passwordHash: u.passwordHash,
      createdAt: new Date(u.passwordChangedAt.getTime()),
    }));
  const loginAuditLogs: Array<{
    id: string;
    accountId: string;
    userId: string;
    timestamp: Date;
    ipAddress: string;
    deviceInfo: string;
    eventType: string;
    actorUserId: string | null;
    details: string | null;
  }> = [];
  const sessions: Array<Record<string, unknown>> = [];
  const conversations: any[] = [];
  const groupMemberships: Array<{ userId: string; groupId: string }> = [
    { userId: 'tl-1', groupId: 'grp-1' },
    { userId: 'agent-1', groupId: 'grp-1' },
  ];

  const account = {
    id: 'acc-1',
    name: 'MeadowKart',
    siteUrl: 'https://app.meadowkart.com',
    defaultCurrency: 'INR',
    idleTimeoutMinutes: 60,
    fixedLogoutMinutes: null,
    numberMaskingEnabled: false,
    maxActiveChatsEnabled: true,
    maxActiveChatsPerAgent: 10,
    roundRobinTimeoutSeconds: 120,
  };

  let seq = 1;
  const prismaMock: any = {
    $transaction: async (fn: (tx: any) => Promise<unknown>) => fn(prismaMock),
    user: {
      findFirst: async ({ where }: any) => {
        for (const u of users.values()) {
          if (where?.OR) {
            const matches = where.OR.some((cond: any) => {
              if (cond.username?.equals) {
                return u.username?.toLowerCase() === cond.username.equals.toLowerCase();
              }
              if (cond.email?.equals) {
                return u.email?.toLowerCase() === cond.email.equals.toLowerCase();
              }
              return false;
            });
            if (matches) return { ...u, account };
          }
          if (where?.username?.equals && u.username?.toLowerCase() === where.username.equals.toLowerCase()) {
            return { ...u, account };
          }
          if (where?.email?.equals && u.email?.toLowerCase() === where.email.equals.toLowerCase()) {
            return { ...u, account };
          }
        }
        return null;
      },
      create: async ({ data }: any) => {
        seq += 1;
        const created: MockUser = {
          id: `u-created-${seq}`,
          accountId: data.accountId,
          fullName: data.fullName,
          identifierType: data.identifierType,
          username: data.username ?? null,
          email: data.email ?? null,
          passwordHash: data.passwordHash,
          avatarUrl: null,
          role: data.role,
          permissions: data.permissions ?? {},
          maxDevices: data.maxDevices ?? 1,
          roundRobinEnabled: Boolean(data.roundRobinEnabled),
          notificationToneKey: 'builtin:chime',
          appearanceMode: data.appearanceMode ?? 'dark',
          appearanceTheme: data.appearanceTheme ?? 'meadow',
          isActive: Boolean(data.isActive),
          pendingAdminApproval: Boolean(data.pendingAdminApproval),
          approvedByUserId: data.approvedByUserId ?? null,
          approvedAt: data.approvedAt ?? null,
          createdByUserId: data.createdByUserId ?? null,
          passwordChangedAt: data.passwordChangedAt ?? new Date(),
          failedAttemptsCount: 0,
          lockoutTier: 0,
          suspendedUntil: null,
          accountStatus: 'Active',
        };
        const withTs = { ...created, createdAt: new Date() };
        users.set(created.id, withTs as any);
        return { ...withTs, account };
      },
      findUnique: async ({ where }: any) => {
        const u = users.get(where.id);
        return u ? { ...u, account } : null;
      },
      findUniqueOrThrow: async ({ where }: any) => {
        const u = users.get(where.id);
        if (!u) throw new Error('Not found');
        return { ...u, account };
      },
      update: async ({ where, data }: any) => {
        const u = users.get(where.id)!;
        const next = { ...u, ...data };
        users.set(where.id, next);
        return { ...next, account };
      },
      delete: async ({ where }: any) => {
        const u = users.get(where.id);
        users.delete(where.id);
        return u;
      },
    },
    conversation: {
      findMany: async ({ where }: any) =>
        conversations.filter(
          (c) =>
            (!where.accountId || c.accountId === where.accountId) &&
            (!where.assignedAgentId || c.assignedAgentId === where.assignedAgentId),
        ),
      update: async ({ where, data }: any) => {
        const conv = conversations.find((c) => c.id === where.id)!;
        Object.assign(conv, data);
        return conv;
      },
      updateMany: async ({ where, data }: any) => {
        const ids: string[] = where.id?.in ?? [];
        let count = 0;
        for (const conv of conversations) {
          if (ids.includes(conv.id)) {
            Object.assign(conv, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    passwordHistory: {
      findMany: async ({ where, take }: any) => {
        const list = histories
          .filter((h) => h.userId === where.userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
        return typeof take === 'number' ? list.slice(0, take) : list;
      },
      create: async ({ data }: any) => {
        seq += 1;
        const row = {
          id: `h-${seq}-${Date.now()}`,
          userId: data.userId,
          passwordHash: data.passwordHash,
          createdAt: data.createdAt ?? new Date(Date.now() + seq),
        };
        histories.push(row);
        return row;
      },
      deleteMany: async ({ where }: any) => {
        const ids = new Set(where?.id?.in ?? []);
        for (let i = histories.length - 1; i >= 0; i -= 1) {
          if (ids.has(histories[i].id)) histories.splice(i, 1);
        }
      },
    },
    loginAuditLog: {
      create: async ({ data }: any) => {
        seq += 1;
        const row = {
          id: `log-${seq}`,
          accountId: data.accountId,
          userId: data.userId,
          timestamp: new Date(),
          ipAddress: data.ipAddress ?? 'unknown',
          deviceInfo: data.deviceInfo ?? 'Unknown',
          eventType: data.eventType,
          actorUserId: data.actorUserId ?? null,
          details: data.details ?? null,
        };
        loginAuditLogs.push(row);
        return row;
      },
      count: async ({ where }: any) =>
        loginAuditLogs.filter(
          (l) => l.userId === where.userId && (!where.eventType || l.eventType === where.eventType),
        ).length,
      findMany: async ({ where }: any) =>
        loginAuditLogs
          .filter((l) => (!where.userId || l.userId === where.userId) && (!where.accountId || l.accountId === where.accountId))
          .slice()
          .reverse(),
    },
    userSession: {
      findMany: async () => [],
      findUnique: async ({ where }: any) => sessions.find((s) => s.id === where.id) ?? null,
      create: async ({ data }: any) => {
        seq += 1;
        const s = { id: `sess-${seq}`, ...data };
        sessions.push(s);
        return s;
      },
    },
    agentGroupMember: {
      findMany: async ({ where }: any) =>
        groupMemberships.filter((m) => m.userId === where.userId),
      findFirst: async ({ where }: any) =>
        groupMemberships.find(
          (m) =>
            m.userId === where.userId &&
            Array.isArray(where.groupId?.in) &&
            where.groupId.in.includes(m.groupId),
        ) ?? null,
    },
  };

  const timelineEvents: any[] = [];
  const auditMock: any = { log: async () => undefined };
  const realtimeMock: any = { emitToAccount: () => undefined, emitToUser: () => undefined };
  const sessionsMock: any = { terminateSession: async () => undefined };
  let drainedAccountCount = 0;
  const routingMock: any = {
    drainWaitingQueue: async () => {
      drainedAccountCount += 1;
    },
    recordTimelineEvent: async (ev: any) => {
      timelineEvents.push(ev);
      return ev;
    },
    assignNextEligibleAgent: async (
      _accountId: string,
      conversationId: string,
      _eventType: string,
      opts?: { excludeUserId?: string },
    ) => {
      const conv = conversations.find((c) => c.id === conversationId);
      const otherAgent = Array.from(users.values()).find(
        (u) => u.id !== opts?.excludeUserId && u.role === 'AGENT' && u.isActive,
      );
      if (conv) {
        conv.assignedAgentId = otherAgent ? otherAgent.id : null;
        conv.roundRobinActive = true;
      }
    },
  };
  const jwtService = new JwtService({});

  const authService = new AuthService(
    prismaMock,
    jwtService,
    sessionsMock,
    auditMock,
    realtimeMock,
  );
  const usersController = new UsersController(
    prismaMock,
    auditMock,
    realtimeMock,
    sessionsMock,
    routingMock,
  );

  return {
    users,
    histories,
    loginAuditLogs,
    conversations,
    timelineEvents,
    getDrainedCount: () => drainedAccountCount,
    authService,
    usersController,
  };
}

function baseUser(overrides: Partial<MockUser>): MockUser {
  return {
    id: 'u-1',
    accountId: 'acc-1',
    fullName: 'User One',
    identifierType: 'USERNAME',
    username: 'user1',
    email: null,
    passwordHash: hashPassword('PassOne1!'),
    avatarUrl: null,
    role: 'AGENT',
    permissions: {},
    maxDevices: 1,
    roundRobinEnabled: true,
    notificationToneKey: 'builtin:chime',
    appearanceMode: 'dark',
    appearanceTheme: 'meadow',
    isActive: true,
    pendingAdminApproval: false,
    approvedByUserId: null,
    approvedAt: null,
    createdByUserId: null,
    passwordChangedAt: new Date(),
    failedAttemptsCount: 0,
    lockoutTier: 0,
    suspendedUntil: null,
    accountStatus: 'Active',
    ...overrides,
  };
}

test('Admin is exempt from password expiration and lockout, while attempts are logged', async () => {
  const admin = baseUser({
    id: 'admin-1',
    username: 'admin',
    role: 'ADMIN',
    passwordHash: hashPassword('AdminPass1!'),
    passwordChangedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
  });
  const { authService, loginAuditLogs } = createHarness([admin]);
  const meta = { userAgent: 'Chrome/131 Windows', ipAddress: '127.0.0.1' };

  for (let i = 0; i < 4; i += 1) {
    await assert.rejects(
      () => authService.login('admin', 'wrongpass', meta),
      (err: unknown) =>
        err instanceof UnauthorizedException &&
        err.message === 'Invalid credentials. Please check your username and password and try again.',
    );
  }

  const ok: any = await authService.login('admin', 'AdminPass1!', meta);
  assert.ok(ok.accessToken);
  assert.equal(loginAuditLogs.filter((l) => l.eventType === 'FAILED_PASSWORD').length, 4);
  assert.equal(loginAuditLogs.filter((l) => l.eventType === 'LOGIN_SUCCESS').length, 1);
});

test('15-day expiration forces password reset & enforces FIFO 3-password history on Agent/TL', async () => {
  const agent = baseUser({
    id: 'agent-1',
    username: 'agent_riya',
    role: 'AGENT',
    passwordHash: hashPassword('Pass_1'),
    passwordChangedAt: new Date(Date.now() - 16 * 24 * 60 * 60 * 1000),
  });
  const { authService } = createHarness([agent]);
  const meta = { userAgent: 'Chrome/131 Windows', ipAddress: '10.0.0.2' };

  const intercepted: any = await authService.login('agent_riya', 'Pass_1', meta);
  assert.equal(intercepted.requiresPasswordReset, true);
  assert.equal(
    intercepted.message,
    'Your password has expired. Please create a new password to continue.',
  );
  assert.equal(intercepted.accessToken, undefined);

  // Reusing current password (P1) must be blocked with exact message
  await assert.rejects(
    () => authService.resetExpiredPassword(intercepted.resetToken, 'Pass_1', meta),
    (err: unknown) =>
      err instanceof BadRequestException &&
      err.message === 'This password was used recently. For security reasons, please create a new password.',
  );

  // Change #1 -> P2 succeeds
  const afterP2: any = await authService.resetExpiredPassword(intercepted.resetToken, 'Pass_2', meta);
  assert.ok(afterP2.accessToken);

  // Change #2 -> P3 succeeds, then reusing P1 or P2 is blocked (last 3: P3, P2, P1)
  await authService.changeOwnPassword('agent-1', 'Pass_2', 'Pass_3', {
    sessionId: 's1',
    ipAddress: '10.0.0.2',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'Desktop',
  });
  await assert.rejects(
    () =>
      authService.changeOwnPassword('agent-1', 'Pass_3', 'Pass_1', {
        sessionId: 's1',
        ipAddress: '10.0.0.2',
        browser: 'Chrome',
        os: 'Windows',
        deviceType: 'Desktop',
      }),
    (err: unknown) =>
      err instanceof BadRequestException &&
      err.message === 'This password was used recently. For security reasons, please create a new password.',
  );

  // Change #3 -> P4 (window rotates FIFO to [P4, P3, P2]; P1 is purged)
  await authService.changeOwnPassword('agent-1', 'Pass_3', 'Pass_4', {
    sessionId: 's1',
    ipAddress: '10.0.0.2',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'Desktop',
  });

  // 4th change -> Reusing P1 is now ALLOWED!
  const reusedP1 = await authService.changeOwnPassword('agent-1', 'Pass_4', 'Pass_1', {
    sessionId: 's1',
    ipAddress: '10.0.0.2',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'Desktop',
  });
  assert.equal(reusedP1.ok, true);
});

test('Two-tier suspension triggers Tier 1 (10m) then Tier 2 (Perm), and respects TL/Admin unlock hierarchy', async () => {
  const tl = baseUser({ id: 'tl-1', username: 'tl_sudipta', role: 'TEAM_LEADER', passwordHash: hashPassword('TlPass1!') });
  const tlOther = baseUser({ id: 'tl-2', username: 'tl_other', role: 'TEAM_LEADER', passwordHash: hashPassword('TlPass2!') });
  const agent = baseUser({ id: 'agent-1', username: 'agent_one', role: 'AGENT', passwordHash: hashPassword('AgPass1!') });
  const { users, loginAuditLogs, authService, usersController } = createHarness([tl, tlOther, agent]);
  const meta = { userAgent: 'Chrome/131 Windows', ipAddress: '192.168.1.5' };

  // Tier 1: failures 1 & 2
  for (let i = 0; i < 2; i += 1) {
    await assert.rejects(
      () => authService.login('agent_one', 'bad', meta),
      (err: unknown) =>
        err instanceof UnauthorizedException &&
        err.message === 'Invalid credentials. Please check your username and password and try again.',
    );
  }
  assert.equal(users.get('agent-1')!.failedAttemptsCount, 2);

  // Failure 3 -> 10-minute Temp_Suspended
  await assert.rejects(
    () => authService.login('agent_one', 'bad', meta),
    (err: unknown) =>
      err instanceof ForbiddenException &&
      err.message === 'Too many failed login attempts. Your account has been temporarily suspended for 10 minutes.',
  );
  assert.equal(users.get('agent-1')!.accountStatus, 'Temp_Suspended');
  assert.equal(users.get('agent-1')!.lockoutTier, 1);

  // Login attempt before cooldown expires
  await assert.rejects(
    () => authService.login('agent_one', 'AgPass1!', meta),
    (err: unknown) =>
      err instanceof ForbiddenException &&
      /^Your account is temporarily suspended\. Please try again after \d+ minutes\.$/.test(
        err.message,
      ),
  );

  // Simulate cooldown expired (set suspendedUntil in the past)
  users.get('agent-1')!.suspendedUntil = new Date(Date.now() - 1000);

  // Tier 2: 2 more wrong attempts -> invalid credentials; 3rd wrong -> Perm_Suspended
  for (let i = 0; i < 2; i += 1) {
    await assert.rejects(
      () => authService.login('agent_one', 'bad', meta),
      (err: unknown) =>
        err instanceof UnauthorizedException &&
        err.message === 'Invalid credentials. Please check your username and password and try again.',
    );
  }
  await assert.rejects(
    () => authService.login('agent_one', 'bad', meta),
    (err: unknown) =>
      err instanceof ForbiddenException &&
      err.message ===
        'Your account has been permanently suspended due to multiple failed login attempts. Please contact your Team Leader or Admin to reset your account.',
  );
  assert.equal(users.get('agent-1')!.accountStatus, 'Perm_Suspended');

  // Assigned TL can inspect agent activities & unlock assigned agent
  const tlCtx: any = {
    userId: 'tl-1',
    accountId: 'acc-1',
    sessionId: 's-tl',
    role: 'TEAM_LEADER',
    fullName: 'TL One',
    identifier: 'tl_sudipta',
    ipAddress: '192.168.1.1',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'Desktop',
  };
  const agentLogs = await usersController.getUserSecurityLogs(tlCtx, 'agent-1');
  assert.equal(agentLogs.totalFailedAttempts, 6);
  assert.ok(agentLogs.logs.some((l) => l.eventType === 'TEMP_SUSPENDED'));
  assert.ok(agentLogs.logs.some((l) => l.eventType === 'PERM_SUSPENDED'));

  // TL CANNOT unlock another TL
  await assert.rejects(
    () => usersController.unlockAccount(tlCtx, 'tl-2'),
    (err: unknown) => err instanceof ForbiddenException,
  );

  // TL CAN unlock assigned Agent
  await usersController.unlockAccount(tlCtx, 'agent-1');
  assert.equal(users.get('agent-1')!.accountStatus, 'Active');
  assert.equal(users.get('agent-1')!.lockoutTier, 0);
  assert.equal(users.get('agent-1')!.failedAttemptsCount, 0);
  assert.ok(loginAuditLogs.some((l) => l.userId === 'agent-1' && l.eventType === 'ACCOUNT_UNLOCKED'));

  // Unlocked agent can now sign in cleanly
  const ok: any = await authService.login('agent_one', 'AgPass1!', meta);
  assert.ok(ok.accessToken);
});

test('Deleting an agent NEVER deletes chats: moves closed/24h-closed to Admin and reroutes active 24h chats', async () => {
  const admin = baseUser({
    id: 'admin-1',
    role: 'ADMIN',
    username: 'admin_boss',
    fullName: 'MeadowKart Admin',
  });
  const agentA = baseUser({
    id: 'agent-a',
    role: 'AGENT',
    username: 'agent_a',
    fullName: 'Agent Alpha',
  });
  const agentB = baseUser({
    id: 'agent-b',
    role: 'AGENT',
    username: 'agent_b',
    fullName: 'Agent Beta',
  });
  const { users, conversations, timelineEvents, usersController } = createHarness([
    admin,
    agentA,
    agentB,
  ]);

  const now = Date.now();
  conversations.push(
    {
      id: 'conv-active-24h',
      accountId: 'acc-1',
      status: 'open',
      assignedAgentId: 'agent-a',
      windowExpiresAt: new Date(now + 10 * 60 * 60 * 1000),
      lastCustomerMessageAt: new Date(now - 60 * 60 * 1000),
      roundRobinActive: true,
    },
    {
      id: 'conv-expired-24h',
      accountId: 'acc-1',
      status: 'open',
      assignedAgentId: 'agent-a',
      windowExpiresAt: new Date(now - 60 * 60 * 1000),
      lastCustomerMessageAt: new Date(now - 25 * 60 * 60 * 1000),
      roundRobinActive: true,
    },
    {
      id: 'conv-closed',
      accountId: 'acc-1',
      status: 'closed',
      assignedAgentId: 'agent-a',
      windowExpiresAt: new Date(now + 8 * 60 * 60 * 1000),
      lastCustomerMessageAt: new Date(now - 30 * 60 * 1000),
      roundRobinActive: false,
    },
  );

  const adminCtx: any = {
    userId: 'admin-1',
    accountId: 'acc-1',
    role: 'ADMIN',
    fullName: 'MeadowKart Admin',
    identifier: 'admin_boss',
    ipAddress: '127.0.0.1',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'Desktop',
  };

  const res = await usersController.remove(adminCtx, 'agent-a');
  assert.equal(res.ok, true);
  assert.equal(res.preservedToAdminCount, 2);
  assert.equal(res.reroutedActive24hCount, 1);

  // Agent user deleted, ALL 3 conversations preserved
  assert.equal(users.has('agent-a'), false);
  assert.equal(conversations.length, 3);

  // Active < 24h chat rerouted to remaining agent (while Admin still sees all chats in account)
  const activeConv = conversations.find((c) => c.id === 'conv-active-24h')!;
  assert.equal(activeConv.assignedAgentId, 'agent-b');
  assert.equal(activeConv.status, 'open');

  // 24h-closed and manually closed chats transferred directly to Admin
  assert.equal(conversations.find((c) => c.id === 'conv-expired-24h')!.assignedAgentId, 'admin-1');
  assert.equal(conversations.find((c) => c.id === 'conv-closed')!.assignedAgentId, 'admin-1');

  assert.ok(timelineEvents.some((e) => e.conversationId === 'conv-active-24h' && e.eventType === 'AGENT_DELETED_REROUTED'));
  assert.ok(timelineEvents.some((e) => e.conversationId === 'conv-expired-24h' && e.eventType === 'AGENT_DELETED_TO_ADMIN'));
  assert.ok(timelineEvents.some((e) => e.conversationId === 'conv-closed' && e.eventType === 'AGENT_DELETED_TO_ADMIN'));
});

test('Admin can switch into Agent/TL portal without login and return via exitUserPortal without terminating Admin session', async () => {
  const admin = baseUser({
    id: 'admin-boss',
    role: 'ADMIN',
    username: 'boss_admin',
    fullName: 'Boss Admin',
    passwordHash: hashPassword('BossPass1!'),
  });
  const agent = baseUser({
    id: 'agent-view',
    role: 'AGENT',
    username: 'agent_view',
    fullName: 'Agent View',
    permissions: { inbox: { read: true, write: true } },
  });
  const tl = baseUser({
    id: 'tl-view',
    role: 'TEAM_LEADER',
    username: 'tl_view',
    fullName: 'TL View',
    permissions: { my_team: { read: true, write: true }, inbox: { read: true, write: true } },
  });
  const { authService } = createHarness([admin, agent, tl]);

  const loginRes: any = await authService.login('boss_admin', 'BossPass1!', {
    userAgent: 'Chrome Windows',
    ipAddress: '127.0.0.1',
  });
  const adminCtx: any = {
    userId: 'admin-boss',
    accountId: 'acc-1',
    sessionId: loginRes.session.id,
    role: 'ADMIN',
    fullName: 'Boss Admin',
    identifier: 'boss_admin',
    ipAddress: '127.0.0.1',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'Desktop',
  };

  // Non-admin CANNOT switch portals
  await assert.rejects(
    () =>
      authService.switchToUserPortal(
        { ...adminCtx, userId: 'agent-view', role: 'AGENT' },
        'tl-view',
      ),
    (err: unknown) => err instanceof ForbiddenException,
  );

  // Admin switches cleanly into Agent portal
  const switchedAgent = await authService.switchToUserPortal(adminCtx, 'agent-view');
  assert.equal(switchedAgent.user.id, 'agent-view');
  assert.equal(switchedAgent.user.role, 'AGENT');
  assert.deepEqual(switchedAgent.user.impersonatedByAdmin, {
    id: 'admin-boss',
    fullName: 'Boss Admin',
  });
  assert.equal(switchedAgent.session.id, loginRes.session.id);

  // Returning (on Logout / Exit) brings back Admin cleanly with same active session
  const returned = await authService.exitUserPortal({
    ...adminCtx,
    userId: 'agent-view',
    role: 'AGENT',
    fullName: 'Agent View',
    impersonatingFromAdmin: {
      userId: 'admin-boss',
      fullName: 'Boss Admin',
      identifier: 'boss_admin',
    },
  });
  assert.equal(returned.returnedToAdmin, true);
  assert.equal(returned.user.id, 'admin-boss');
  assert.equal(returned.user.role, 'ADMIN');
  assert.equal(returned.user.impersonatedByAdmin, null);
  assert.equal(returned.session.id, loginRes.session.id);

  // Admin can also switch into Team Leader portal
  const switchedTl = await authService.switchToUserPortal(adminCtx, 'tl-view');
  assert.equal(switchedTl.user.id, 'tl-view');
  assert.equal(switchedTl.user.role, 'TEAM_LEADER');
});

test('Delegated Agent & TL creation stays read-only until Admin approves and unlocks role defaults', async () => {
  const admin = baseUser({
    id: 'admin-ap',
    role: 'ADMIN',
    username: 'admin_ap',
    fullName: 'Admin Approver',
  });
  const creator = baseUser({
    id: 'tl-creator',
    role: 'TEAM_LEADER',
    username: 'tl_creator',
    fullName: 'TL Creator',
    permissions: { create_agent: { read: true, write: true } },
  });
  const harness = createHarness([admin, creator]);
  const creatorCtx: any = {
    userId: creator.id,
    accountId: 'acc-1',
    sessionId: 'sess-c',
    role: 'TEAM_LEADER',
    fullName: 'TL Creator',
    identifier: 'tl_creator',
    ipAddress: '127.0.0.1',
    browser: 'Chrome',
    os: 'Windows',
    deviceType: 'Desktop',
  };
  const adminCtx: any = {
    ...creatorCtx,
    userId: admin.id,
    role: 'ADMIN',
    fullName: 'Admin Approver',
    identifier: 'admin_ap',
  };

  const pendingAgent = await harness.usersController.createDelegatedAgent(creatorCtx, {
    fullName: 'New Pending Agent',
    role: 'AGENT',
    identifierType: 'USERNAME',
    username: 'pending_agent',
    password: 'Password1!',
  });
  const pendingTl = await harness.usersController.createDelegatedAgent(creatorCtx, {
    fullName: 'New Pending TL',
    role: 'TEAM_LEADER',
    identifierType: 'USERNAME',
    username: 'pending_tl',
    password: 'Password1!',
  });

  assert.equal(pendingAgent.role, 'AGENT');
  assert.equal(pendingAgent.pendingAdminApproval, true);
  assert.equal(pendingTl.role, 'TEAM_LEADER');
  assert.equal(pendingTl.pendingAdminApproval, true);

  // Pending approval grants Read-Only Dashboard & Inbox, and locks Audit Logs + all writes
  assert.equal(hasModulePermission('AGENT', {}, 'dashboard', 'read', true), true);
  assert.equal(hasModulePermission('AGENT', {}, 'inbox', 'read', true), true);
  assert.equal(hasModulePermission('AGENT', {}, 'audit_logs', 'read', true), false);
  assert.equal(hasModulePermission('AGENT', {}, 'inbox', 'write', true), false);
  assert.equal(hasModulePermission('TEAM_LEADER', {}, 'broadcasts', 'read', true), false);

  const approvedAgent = await harness.usersController.approvePendingAgent(
    adminCtx,
    pendingAgent.id,
    {},
  );
  assert.equal(approvedAgent.pendingAdminApproval, false);
  assert.deepEqual(approvedAgent.permissions, DEFAULT_AGENT_PERMISSIONS);
  assert.equal(harness.getDrainedCount(), 1);

  const approvedTl = await harness.usersController.approvePendingAgent(adminCtx, pendingTl.id, {});
  assert.equal(approvedTl.pendingAdminApproval, false);
  assert.deepEqual(approvedTl.permissions, DEFAULT_TEAM_LEADER_PERMISSIONS);
});
