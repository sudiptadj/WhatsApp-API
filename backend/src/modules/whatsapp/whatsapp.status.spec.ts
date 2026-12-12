import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDynamicTypingDelayMs } from '../ai/ai.module';
import { WhatsAppService } from './whatsapp.service';

test('computeDynamicTypingDelayMs scales proportionally with message length within [1200, 5000]ms', () => {
  const shortDelay = computeDynamicTypingDelayMs('Hi!');
  const mediumDelay = computeDynamicTypingDelayMs(
    'Hello Priya, your order #MK-1042 has been dispatched and will arrive tomorrow.',
  );
  const longDelay = computeDynamicTypingDelayMs('A'.repeat(300));

  assert.equal(shortDelay, 1200);
  assert.ok(mediumDelay > shortDelay && mediumDelay < 5000);
  assert.equal(longDelay, 5000);
});

test('WhatsApp status webhooks enforce sent -> delivered -> read monotonic progression and update broadcast recipient logs', async () => {
  const messages = [
    {
      id: 'msg-1',
      messageId: 'wamid.test.1',
      conversationId: 'conv-1',
      status: 'sent',
      errorCode: null as number | null,
      errorTitle: null as string | null,
      errorDetails: null as string | null,
    },
  ];
  const broadcastRecipients = [
    {
      id: 'br-1',
      broadcastId: 'bcast-1',
      whatsappMessageId: 'wamid.test.1',
      status: 'sent',
      sentAt: new Date('2026-12-07T08:00:00Z'),
      deliveredAt: null as Date | null,
      readAt: null as Date | null,
      errorMessage: null as string | null,
    },
  ];
  const broadcastStats = {
    sentCount: 1,
    deliveredCount: 0,
    readCount: 0,
    failedCount: 0,
  };
  const emitted: Array<{ event: string; payload: any }> = [];

  const prismaMock: any = {
    whatsAppConfig: {
      findUnique: async ({ where }: any) =>
        where.phoneNumberId === 'pn-1' ? { id: 'cfg-1', accountId: 'acc-1', phoneNumberId: 'pn-1' } : null,
    },
    message: {
      findUnique: async ({ where }: any) => {
        const m = messages.find((x) => x.messageId === where.messageId);
        return m ? { ...m, conversation: { accountId: 'acc-1' } } : null;
      },
      update: async ({ where, data }: any) => {
        const m = messages.find((x) => x.id === where.id)!;
        Object.assign(m, data);
        return m;
      },
    },
    pendingMessageStatus: { upsert: async () => undefined },
    broadcastRecipient: {
      findUnique: async ({ where }: any) => {
        const r = broadcastRecipients.find((x) => x.whatsappMessageId === where.whatsappMessageId);
        return r ? { ...r, broadcast: { accountId: 'acc-1' } } : null;
      },
      update: async ({ where, data }: any) => {
        const r = broadcastRecipients.find((x) => x.id === where.id)!;
        Object.assign(r, data);
        return r;
      },
      count: async ({ where }: any) => {
        const list = broadcastRecipients.filter((x) => x.broadcastId === where.broadcastId);
        if (typeof where.status === 'string') {
          return list.filter((x) => x.status === where.status).length;
        }
        if (Array.isArray(where.status?.in)) {
          return list.filter((x) => where.status.in.includes(x.status)).length;
        }
        return list.length;
      },
    },
    broadcast: {
      update: async ({ data }: any) => {
        Object.assign(broadcastStats, data);
      },
    },
  };

  const service = new WhatsAppService(
    prismaMock,
    {} as any,
    { log: async () => undefined } as any,
    {
      emitToAccount: (_acc: string, event: string, payload: any) => {
        emitted.push({ event, payload });
      },
    } as any,
    {} as any,
    {} as any,
  );

  // 1) Webhook reports delivered -> Message & BroadcastRecipient advance to delivered (2 grey ticks)
  await service.processWebhookPayload({
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn-1' },
              statuses: [{ id: 'wamid.test.1', status: 'delivered' }],
            },
          },
        ],
      },
    ],
  });
  assert.equal(messages[0].status, 'delivered');
  assert.equal(broadcastRecipients[0].status, 'delivered');
  assert.ok(broadcastRecipients[0].deliveredAt instanceof Date);
  assert.equal(broadcastStats.deliveredCount, 1);
  assert.equal(broadcastStats.readCount, 0);

  // 2) Webhook reports read -> advances to read (2 blue ticks)
  await service.processWebhookPayload({
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn-1' },
              statuses: [{ id: 'wamid.test.1', status: 'read' }],
            },
          },
        ],
      },
    ],
  });
  assert.equal(messages[0].status, 'read');
  assert.equal(broadcastRecipients[0].status, 'read');
  assert.ok(broadcastRecipients[0].readAt instanceof Date);
  assert.equal(broadcastStats.readCount, 1);

  // 3) Out-of-order delayed 'delivered' webhook must NEVER downgrade 'read' back to 'delivered'
  await service.processWebhookPayload({
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn-1' },
              statuses: [{ id: 'wamid.test.1', status: 'delivered' }],
            },
          },
        ],
      },
    ],
  });
  assert.equal(messages[0].status, 'read');
  assert.equal(broadcastRecipients[0].status, 'read');
  assert.ok(emitted.some((e) => e.event === 'message:status' && e.payload.status === 'read'));
  assert.ok(emitted.some((e) => e.event === 'broadcast:updated'));
});
