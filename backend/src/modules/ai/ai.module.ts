import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  OnModuleInit,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSecret, encryptSecret } from '../../common/crypto/encryption.util';
import { assertSafeOutboundUrl, isSafeExternalUrl } from '../../common/utils/security.util';
import {
  CurrentUser,
  RequirePermission,
  Roles,
  type RequestUserContext,
} from '../../common/decorators/auth.decorators';
import { EventBusService } from '../../common/events/events.module';
import { RoutingService } from '../routing/routing.service';
import { RealtimeGateway } from '../realtime/realtime.module';
import { FlowsModule, FlowsService } from '../flows/flows.module';
import { AutomationsModule, AutomationsService } from '../automations/automations.module';
import { metaMarkMessageRead, metaSendPayload } from '../whatsapp/meta-client';

export function computeDynamicTypingDelayMs(text: string): number {
  const len = (text || '').trim().length;
  // Realistic human-like typing cadence (~38ms/char), clamped cleanly between 1.2s and 5.0s
  return Math.min(5000, Math.max(1200, Math.round(len * 38)));
}

@Injectable()
export class AiService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventBusService,
    private readonly routing: RoutingService,
    private readonly realtime: RealtimeGateway,
    private readonly flows: FlowsService,
    private readonly automations: AutomationsService,
  ) {}

  onModuleInit() {
    this.events.on<{
      accountId: string;
      conversationId: string;
      contactId: string;
      text: string;
    }>('whatsapp.inbound_message', async (evt) => {
      try {
        const flowHandled = await this.flows.handleInbound({
          accountId: evt.accountId,
          conversationId: evt.conversationId,
          contactId: evt.contactId,
          text: evt.text,
        });
        if (flowHandled) return;

        await this.automations.evaluateInbound({
          accountId: evt.accountId,
          contactId: evt.contactId,
          conversationId: evt.conversationId,
          text: evt.text,
        });

        const aiHandled = await this.tryAutoReply(evt.accountId, evt.conversationId, evt.text);
        if (!aiHandled) {
          // Hand off / enter Human Round-Robin routing!
          await this.routing.handleInboundMessage(evt.accountId, evt.conversationId);
        }
      } catch (err) {
        console.error('[AiService] inbound orchestration error:', err);
        await this.routing.handleInboundMessage(evt.accountId, evt.conversationId).catch(() => undefined);
      }
    });
  }

  private async tryAutoReply(accountId: string, conversationId: string, inboundText: string): Promise<boolean> {
    const [cfg, conv] = await Promise.all([
      this.prisma.aiConfig.findUnique({ where: { accountId } }),
      this.prisma.conversation.findUnique({
        where: { id: conversationId },
        include: { contact: true },
      }),
    ]);

    if (!cfg || !cfg.isActive || !cfg.autoReplyEnabled || !conv || conv.aiAutoreplyDisabled) {
      return false;
    }

    if (conv.aiReplyCount >= cfg.autoReplyMaxPerConversation) {
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: {
          aiAutoreplyDisabled: true,
          aiHandoffSummary: 'AI auto-reply limit reached — handed over to human agent.',
        },
      });
      await this.routing.recordTimelineEvent({
        conversationId: conv.id,
        accountId,
        eventType: 'AI_HANDOFF',
        note: 'AI reply cap reached — handed off to Human Round-Robin',
      });
      return false;
    }

    const kbContext = await this.searchKnowledge(accountId, inboundText);
    const history = await this.prisma.message.findMany({
      where: { conversationId: conv.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    const systemPrompt = [
      cfg.systemPrompt ||
        'You are a helpful customer support assistant for MeadowKart. Answer concisely. If you cannot answer or the customer requests a human agent, reply starting with [HANDOFF] followed by a short summary.',
      kbContext ? `\nKnowledge Base:\n${kbContext}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const messages = history
      .reverse()
      .map((m) => ({
        role: (m.senderType === 'customer' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.contentText || '',
      }));

    try {
      const generated = await this.callProvider(cfg, systemPrompt, messages, 'autoreply', conv.id);
      if (generated.text.trim().startsWith('[HANDOFF]')) {
        const summary = generated.text.replace('[HANDOFF]', '').trim() || 'AI requested human handoff.';
        await this.prisma.conversation.update({
          where: { id: conv.id },
          data: { aiAutoreplyDisabled: true, aiHandoffSummary: summary },
        });
        await this.routing.recordTimelineEvent({
          conversationId: conv.id,
          accountId,
          eventType: 'AI_HANDOFF',
          note: `AI Handover to Human: ${summary}`,
        });
        return false; // Let RoutingService immediately assign to online human agent!
      }

      // Automatic AI reply sequence:
      // 1) Mark customer's message Read (Blue Tick) + send official Meta typing_indicator
      // 2) Wait dynamically based on generated reply length while CRM & customer see typing...
      // 3) Clear typing and send the reply
      const waCfg = await this.prisma.whatsAppConfig.findUnique({ where: { accountId } });
      const latestInbound = [...history].reverse().find((m) => m.senderType === 'customer');
      const inboundWamid = latestInbound?.messageId;
      const hasMetaWamid = Boolean(
        inboundWamid &&
          !inboundWamid.startsWith('sim_') &&
          !inboundWamid.startsWith('local_') &&
          !inboundWamid.startsWith('ai_'),
      );

      let markedRead = !hasMetaWamid;
      if (
        hasMetaWamid &&
        inboundWamid &&
        waCfg?.status === 'connected' &&
        waCfg.phoneNumberId &&
        waCfg.accessToken
      ) {
        try {
          await metaMarkMessageRead({
            phoneNumberId: waCfg.phoneNumberId,
            accessToken: decryptSecret(waCfg.accessToken),
            messageId: inboundWamid,
            typing: true,
          });
          markedRead = true;
        } catch {
          // Ignore if Meta typing/read call fails; still proceed cleanly
        }
      }

      if (markedRead) {
        await this.prisma.message
          .updateMany({
            where: { conversationId: conv.id, senderType: 'customer', status: { not: 'read' } },
            data: { status: 'read' },
          })
          .catch(() => undefined);
      }

      this.realtime.emitToAccount(accountId, 'conversation:typing', {
        conversationId: conv.id,
        userId: null,
        actorName: 'MeadowKart AI',
        senderType: 'bot',
        isTyping: true,
      });

      const delayMs = computeDynamicTypingDelayMs(generated.text);
      await new Promise((resolve) => setTimeout(resolve, delayMs));

      this.realtime.emitToAccount(accountId, 'conversation:typing', {
        conversationId: conv.id,
        userId: null,
        actorName: 'MeadowKart AI',
        senderType: 'bot',
        isTyping: false,
      });

      let metaMessageId = `ai_${randomUUID()}`;
      const to =
        conv.contact?.phoneNormalized ||
        conv.contact?.phone?.replace(/[^\d]/g, '') ||
        conv.contact?.waUserId ||
        conv.customerPhoneNormalized ||
        conv.customerPhone?.replace(/[^\d]/g, '') ||
        conv.customerWaUserId;
      if (waCfg?.status === 'connected' && waCfg.phoneNumberId && waCfg.accessToken && to) {
        try {
          const sent = await metaSendPayload({
            phoneNumberId: waCfg.phoneNumberId,
            accessToken: decryptSecret(waCfg.accessToken),
            payload: { recipient_type: 'individual', to, type: 'text', text: { body: generated.text } },
          });
          if (sent.messageId) metaMessageId = sent.messageId;
        } catch {
          // Keep local record even if Meta send fails
        }
      }

      const saved = await this.prisma.message.create({
        data: {
          conversationId: conv.id,
          senderType: 'bot',
          senderDisplayName: 'MeadowKart AI',
          contentType: 'text',
          contentText: generated.text,
          messageId: metaMessageId,
          status: 'sent',
          aiGenerated: true,
        },
      });

      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: {
          aiReplyCount: { increment: 1 },
          lastMessageText: generated.text.slice(0, 200),
          lastMessageAt: new Date(),
        },
      });

      await this.routing.activateFreeEntryWindowIfEligible(conv.id, accountId);

      this.realtime.emitToAccount(accountId, 'message:new', {
        conversationId: conv.id,
        message: saved,
      });

      return true;
    } catch {
      return false;
    }
  }

  async generateDraft(accountId: string, conversationId: string) {
    const cfg = await this.prisma.aiConfig.findUnique({ where: { accountId } });
    if (!cfg || !cfg.isActive) {
      throw new BadRequestException('AI assistant is not configured or active');
    }

    const history = await this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });
    const lastInbound = history.find((m) => m.senderType === 'customer')?.contentText || '';
    const kb = await this.searchKnowledge(accountId, lastInbound);

    const systemPrompt = [
      cfg.systemPrompt || 'Draft a polite, concise WhatsApp reply for a MeadowKart customer support agent.',
      kb ? `\nReference Knowledge:\n${kb}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const turns = history.reverse().map((m) => ({
      role: (m.senderType === 'customer' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.contentText || '',
    }));

    const out = await this.callProvider(cfg, systemPrompt, turns, 'draft', conversationId);
    return { draft: out.text };
  }

  async playground(accountId: string, prompt: string) {
    const cfg = await this.prisma.aiConfig.findUnique({ where: { accountId } });
    if (!cfg) throw new BadRequestException('Configure your AI provider key first');
    const kb = await this.searchKnowledge(accountId, prompt);
    const systemPrompt = [
      cfg.systemPrompt || 'You are MeadowKart customer support AI.',
      kb ? `\nKnowledge Base:\n${kb}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await this.callProvider(
      cfg,
      systemPrompt,
      [{ role: 'user', content: prompt }],
      'playground',
      null,
    );
    return { reply: res.text, kbMatched: Boolean(kb) };
  }

  private async searchKnowledge(accountId: string, queryText: string): Promise<string> {
    const words = queryText
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .slice(0, 6);
    if (words.length === 0) return '';

    const chunks = await this.prisma.aiKnowledgeChunk.findMany({
      where: {
        accountId,
        OR: words.map((w) => ({ content: { contains: w, mode: 'insensitive' } })),
      },
      take: 4,
    });
    return chunks.map((c) => c.content).join('\n---\n');
  }

  private async callProvider(
    cfg: {
      accountId: string;
      provider: string;
      model: string;
      baseUrl: string | null;
      apiKeyEncrypted: string;
    },
    systemPrompt: string,
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    mode: string,
    conversationId: string | null,
  ): Promise<{ text: string }> {
    const apiKey = decryptSecret(cfg.apiKeyEncrypted);
    let replyText = '';
    let promptTokens = 0;
    let completionTokens = 0;

    if (cfg.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: cfg.model || 'claude-3-5-sonnet-latest',
          max_tokens: 512,
          system: systemPrompt,
          messages,
        }),
      });
      const json = (await res.json()) as {
        content?: Array<{ text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
        error?: { message?: string };
      };
      if (!res.ok) throw new BadRequestException(json.error?.message || 'Anthropic request failed');
      replyText = json.content?.[0]?.text || '';
      promptTokens = json.usage?.input_tokens ?? 0;
      completionTokens = json.usage?.output_tokens ?? 0;
    } else {
      let base = 'https://api.openai.com/v1';
      if (cfg.provider === 'openai_compatible' && cfg.baseUrl) {
        try {
          const validated = await assertSafeOutboundUrl(cfg.baseUrl, { allowLocalInDev: true });
          base = validated.toString().replace(/\/$/, '');
        } catch {
          throw new BadRequestException('Unsafe or disallowed AI provider base URL');
        }
      }
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: cfg.model || 'gpt-4o-mini',
          messages: [{ role: 'system', content: systemPrompt }, ...messages],
          max_tokens: 512,
        }),
      });
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        error?: { message?: string };
      };
      if (!res.ok) throw new BadRequestException(json.error?.message || 'AI provider request failed');
      replyText = json.choices?.[0]?.message?.content || '';
      promptTokens = json.usage?.prompt_tokens ?? 0;
      completionTokens = json.usage?.completion_tokens ?? 0;
    }

    await this.prisma.aiUsageLog.create({
      data: {
        accountId: cfg.accountId,
        conversationId,
        provider: cfg.provider,
        model: cfg.model,
        mode,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
    });

    return { text: replyText };
  }
}

@Controller('api/ai')
export class AiController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
  ) {}

  @Get('config')
  @RequirePermission('ai_agents', 'read')
  async getConfig(@CurrentUser() caller: RequestUserContext) {
    const cfg = await this.prisma.aiConfig.findUnique({ where: { accountId: caller.accountId } });
    if (!cfg) return { configured: false };
    return {
      configured: true,
      provider: cfg.provider,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      systemPrompt: cfg.systemPrompt,
      isActive: cfg.isActive,
      autoReplyEnabled: cfg.autoReplyEnabled,
      autoReplyMaxPerConversation: cfg.autoReplyMaxPerConversation,
      hasApiKey: Boolean(cfg.apiKeyEncrypted),
    };
  }

  @Put('config')
  @RequirePermission('ai_agents', 'write')
  async saveConfig(
    @CurrentUser() caller: RequestUserContext,
    @Body()
    body: {
      provider: string;
      model: string;
      baseUrl?: string;
      apiKey?: string;
      systemPrompt?: string;
      isActive?: boolean;
      autoReplyEnabled?: boolean;
      autoReplyMaxPerConversation?: number;
    },
  ) {
    const cleanBaseUrl = body.baseUrl?.trim() || null;
    if (cleanBaseUrl && !isSafeExternalUrl(cleanBaseUrl, { allowLocalInDev: true })) {
      throw new BadRequestException('Unsafe or invalid AI provider base URL');
    }

    const existing = await this.prisma.aiConfig.findUnique({ where: { accountId: caller.accountId } });
    const encryptedKey = body.apiKey?.trim()
      ? encryptSecret(body.apiKey.trim())
      : existing?.apiKeyEncrypted;
    if (!encryptedKey) throw new BadRequestException('Provider API key is required');

    await this.prisma.aiConfig.upsert({
      where: { accountId: caller.accountId },
      create: {
        accountId: caller.accountId,
        provider: body.provider || 'openai',
        model: body.model || 'gpt-4o-mini',
        baseUrl: cleanBaseUrl,
        apiKeyEncrypted: encryptedKey,
        systemPrompt: body.systemPrompt ?? null,
        isActive: body.isActive ?? true,
        autoReplyEnabled: body.autoReplyEnabled ?? false,
        autoReplyMaxPerConversation: body.autoReplyMaxPerConversation ?? 3,
      },
      update: {
        provider: body.provider || 'openai',
        model: body.model || 'gpt-4o-mini',
        baseUrl: cleanBaseUrl,
        apiKeyEncrypted: encryptedKey,
        systemPrompt: body.systemPrompt ?? null,
        isActive: body.isActive ?? true,
        autoReplyEnabled: body.autoReplyEnabled ?? false,
        autoReplyMaxPerConversation: body.autoReplyMaxPerConversation ?? 3,
      },
    });
    return { ok: true };
  }

  @Post('draft')
  @RequirePermission('inbox', 'write')
  async draft(@CurrentUser() caller: RequestUserContext, @Body() body: { conversationId: string }) {
    return this.ai.generateDraft(caller.accountId, body.conversationId);
  }

  @Post('playground')
  @RequirePermission('ai_agents', 'read')
  async playground(@CurrentUser() caller: RequestUserContext, @Body() body: { prompt: string }) {
    return this.ai.playground(caller.accountId, body.prompt);
  }

  @Post('autoreply/:conversationId')
  @RequirePermission('inbox', 'write')
  async toggleThreadAi(
    @CurrentUser() caller: RequestUserContext,
    @Param('conversationId') conversationId: string,
    @Body() body: { disabled: boolean },
  ) {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv || conv.accountId !== caller.accountId) throw new NotFoundException('Conversation not found');
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { aiAutoreplyDisabled: body.disabled },
    });
    return { ok: true };
  }

  @Get('knowledge')
  @RequirePermission('ai_agents', 'read')
  async listKnowledge(@CurrentUser() caller: RequestUserContext) {
    return this.prisma.aiKnowledgeDocument.findMany({
      where: { accountId: caller.accountId },
      include: { _count: { select: { chunks: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post('knowledge')
  @RequirePermission('ai_agents', 'write')
  async addKnowledge(
    @CurrentUser() caller: RequestUserContext,
    @Body() body: { title: string; content: string },
  ) {
    if (!body.title?.trim() || !body.content?.trim()) {
      throw new BadRequestException('Title and content are required');
    }
    const chunks: string[] = [];
    const text = body.content.trim();
    for (let i = 0; i < text.length; i += 800) {
      chunks.push(text.slice(i, i + 800));
    }

    return this.prisma.aiKnowledgeDocument.create({
      data: {
        accountId: caller.accountId,
        title: body.title.trim(),
        content: text,
        chunks: {
          create: chunks.map((c) => ({ accountId: caller.accountId, content: c })),
        },
      },
      include: { _count: { select: { chunks: true } } },
    });
  }

  @Delete('knowledge/:id')
  @Roles('ADMIN')
  async deleteKnowledge(@CurrentUser() caller: RequestUserContext, @Param('id') id: string) {
    await this.prisma.aiKnowledgeDocument.deleteMany({
      where: { id, accountId: caller.accountId },
    });
    return { ok: true };
  }

  @Get('usage')
  @RequirePermission('ai_agents', 'read')
  async usage(@CurrentUser() caller: RequestUserContext) {
    const logs = await this.prisma.aiUsageLog.findMany({
      where: { accountId: caller.accountId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const totalTokens = logs.reduce((s, l) => s + l.totalTokens, 0);
    return { totalTokens, logs };
  }
}

@Module({
  imports: [FlowsModule, AutomationsModule],
  controllers: [AiController],
  providers: [AiService],
  exports: [AiService],
})
export class AiModule {}
