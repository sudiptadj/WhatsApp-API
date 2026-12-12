import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { hasModulePermission } from '@meadowkart/shared';
import { JwtService } from '@nestjs/jwt';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { decryptSecret, encryptSecret } from '../../common/crypto/encryption.util';
import { assertSafeOutboundUrl } from '../../common/utils/security.util';
import { AuditService } from '../audit/audit.module';
import { RealtimeGateway } from '../realtime/realtime.module';
import { RoutingService } from '../routing/routing.service';
import { EventBusService } from '../../common/events/events.module';
import type { RequestUserContext } from '../../common/decorators/auth.decorators';
import {
  MetaApiError,
  metaCreateTemplate,
  metaDiscoverWhatsAppPhones,
  metaDownloadMedia,
  metaExchangeCodeForToken,
  metaFetchMediaUrl,
  metaGetPhoneHealth,
  metaListTemplates,
  metaRegisterAndSubscribe,
  metaSendPayload,
  metaUploadMedia,
  metaUploadResumableHandle,
  normalizePhoneDigits,
  type DiscoveredWhatsAppPhone,
} from './meta-client';

@Injectable()
export class WhatsAppService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly routing: RoutingService,
    private readonly events: EventBusService,
  ) {}

  async getConfig(accountId: string) {
    const cfg = await this.prisma.whatsAppConfig.findUnique({ where: { accountId } });
    const envAppId = process.env.META_APP_ID?.trim() || null;
    const envHasSecret = Boolean(process.env.META_APP_SECRET?.trim());
    if (!cfg) {
      return {
        id: null,
        metaAppId: envAppId,
        hasMetaAppSecret: envHasSecret,
        metaConfigId: null,
        phoneNumberId: null,
        wabaId: null,
        displayPhoneNumber: null,
        verifiedName: null,
        verifyToken: null,
        status: 'disconnected',
        connectedAt: null,
        registeredAt: null,
        subscribedAppsAt: null,
        lastRegistrationError: null,
        mirrorInboundMedia: true,
        hasAccessToken: false,
      };
    }
    return {
      id: cfg.id,
      metaAppId: cfg.metaAppId || envAppId,
      hasMetaAppSecret: Boolean(cfg.metaAppSecretEncrypted) || envHasSecret,
      metaConfigId: cfg.metaConfigId,
      phoneNumberId: cfg.phoneNumberId,
      wabaId: cfg.wabaId,
      displayPhoneNumber: cfg.displayPhoneNumber,
      verifiedName: cfg.verifiedName,
      verifyToken: cfg.verifyToken,
      status: cfg.status,
      connectedAt: cfg.connectedAt,
      registeredAt: cfg.registeredAt,
      subscribedAppsAt: cfg.subscribedAppsAt,
      lastRegistrationError: cfg.lastRegistrationError,
      mirrorInboundMedia: cfg.mirrorInboundMedia,
      hasAccessToken: Boolean(cfg.accessToken),
    };
  }

  async saveMetaApp(
    caller: RequestUserContext,
    input: { metaAppId: string; metaAppSecret?: string; metaConfigId?: string },
  ) {
    const appId = input.metaAppId?.trim();
    if (!appId) throw new BadRequestException('Meta App ID is required');

    const existing = await this.prisma.whatsAppConfig.findUnique({
      where: { accountId: caller.accountId },
    });
    const encryptedSecret = input.metaAppSecret?.trim()
      ? encryptSecret(input.metaAppSecret.trim())
      : existing?.metaAppSecretEncrypted;
    if (!encryptedSecret && !process.env.META_APP_SECRET?.trim()) {
      throw new BadRequestException('Meta App Secret is required');
    }

    await this.prisma.whatsAppConfig.upsert({
      where: { accountId: caller.accountId },
      create: {
        accountId: caller.accountId,
        metaAppId: appId,
        metaAppSecretEncrypted: encryptedSecret ?? null,
        metaConfigId: input.metaConfigId?.trim() || null,
        verifyToken: `mk_verify_${randomUUID().slice(0, 12)}`,
      },
      update: {
        metaAppId: appId,
        ...(encryptedSecret ? { metaAppSecretEncrypted: encryptedSecret } : {}),
        metaConfigId: input.metaConfigId?.trim() || null,
      },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'META_APP_CREDENTIALS_SAVED',
      category: 'WHATSAPP',
      metadata: { metaAppId: appId },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return this.getConfig(caller.accountId);
  }

  private async resolveAppCredentials(accountId: string) {
    const cfg = await this.prisma.whatsAppConfig.findUnique({ where: { accountId } });
    const appId = cfg?.metaAppId?.trim() || process.env.META_APP_ID?.trim() || '';
    const appSecret = cfg?.metaAppSecretEncrypted
      ? decryptSecret(cfg.metaAppSecretEncrypted)
      : process.env.META_APP_SECRET?.split(',')[0]?.trim() || '';
    const configId = cfg?.metaConfigId?.trim() || process.env.META_EMBEDDED_CONFIG_ID?.trim() || '';
    return { appId, appSecret, configId };
  }

  async getAllMetaAppSecrets(): Promise<string[]> {
    const rows = await this.prisma.whatsAppConfig.findMany({
      where: { metaAppSecretEncrypted: { not: null } },
      select: { metaAppSecretEncrypted: true },
    });
    return rows
      .map((r) => (r.metaAppSecretEncrypted ? decryptSecret(r.metaAppSecretEncrypted) : ''))
      .filter(Boolean);
  }

  async buildOAuthUrl(caller: RequestUserContext, origin: string) {
    const { appId, appSecret, configId } = await this.resolveAppCredentials(caller.accountId);
    if (!appId || !appSecret) {
      throw new BadRequestException(
        'Save your Meta App ID & App Secret first (One-time setup) before connecting with Facebook.',
      );
    }

    const redirectUri = `${origin.replace(/\/$/, '')}/api/whatsapp/oauth/callback`;
    const state = await this.jwtService.signAsync(
      {
        kind: 'wa_oauth_state',
        aid: caller.accountId,
        uid: caller.userId,
        redirectUri,
        origin,
      },
      {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
        expiresIn: '15m',
      },
    );

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state,
      response_type: 'code',
      ...(configId
        ? {
            config_id: configId,
            override_default_response_type: 'true',
          }
        : {
            scope: 'whatsapp_business_management,whatsapp_business_messaging',
          }),
    });

    return {
      url: `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`,
      redirectUri,
    };
  }

  async handleOAuthCallback(input: {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
  }): Promise<{ redirectUrl: string }> {
    let origin = process.env.SITE_URL || 'http://localhost:3000';
    let accountId = '';
    let userId = '';
    let redirectUri = `${origin}/api/whatsapp/oauth/callback`;

    try {
      if (!input.state) throw new Error('Missing OAuth state');
      const decoded = await this.jwtService.verifyAsync<{
        kind: string;
        aid: string;
        uid: string;
        redirectUri: string;
        origin: string;
      }>(input.state, {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
      });
      if (decoded.kind !== 'wa_oauth_state') throw new Error('Invalid OAuth state');
      accountId = decoded.aid;
      userId = decoded.uid;
      redirectUri = decoded.redirectUri;
      origin = decoded.origin || origin;
    } catch {
      return {
        redirectUrl: `${origin}/settings?tab=whatsapp&oauth_error=${encodeURIComponent('OAuth session expired. Please try connecting again.')}`,
      };
    }

    if (input.error) {
      return {
        redirectUrl: `${origin}/settings?tab=whatsapp&oauth_error=${encodeURIComponent(input.errorDescription || input.error)}`,
      };
    }
    if (!input.code) {
      return {
        redirectUrl: `${origin}/settings?tab=whatsapp&oauth_error=${encodeURIComponent('Authorization code not returned by Facebook.')}`,
      };
    }

    try {
      const { appId, appSecret } = await this.resolveAppCredentials(accountId);
      const accessToken = await metaExchangeCodeForToken({
        appId,
        appSecret,
        redirectUri,
        code: input.code,
      });

      const phones = await metaDiscoverWhatsAppPhones({
        accessToken,
        appId,
        appSecret,
      });

      if (phones.length === 0) {
        return {
          redirectUrl: `${origin}/settings?tab=whatsapp&oauth_error=${encodeURIComponent('No WhatsApp Business phone numbers were returned by Facebook for this account.')}`,
        };
      }

      if (phones.length === 1) {
        await this.finalizeOAuthConnection(accountId, userId, accessToken, phones[0]);
        return {
          redirectUrl: `${origin}/settings?tab=whatsapp&oauth=connected&phone=${encodeURIComponent(phones[0].displayPhoneNumber)}`,
        };
      }

      // Multiple phone numbers discovered -> let user pick in 1 click on /settings
      const selectionToken = await this.jwtService.signAsync(
        {
          kind: 'wa_oauth_select',
          aid: accountId,
          uid: userId,
          tokenEnc: encryptSecret(accessToken),
          phones,
        },
        {
          secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
          expiresIn: '15m',
        },
      );

      return {
        redirectUrl: `${origin}/settings?tab=whatsapp&oauth=select&selection=${encodeURIComponent(selectionToken)}`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Facebook OAuth connection failed';
      return {
        redirectUrl: `${origin}/settings?tab=whatsapp&oauth_error=${encodeURIComponent(msg)}`,
      };
    }
  }

  async inspectOAuthSelection(caller: RequestUserContext, selectionToken: string) {
    const decoded = await this.jwtService.verifyAsync<{
      kind: string;
      aid: string;
      phones: DiscoveredWhatsAppPhone[];
    }>(selectionToken, {
      secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
    });
    if (decoded.kind !== 'wa_oauth_select' || decoded.aid !== caller.accountId) {
      throw new BadRequestException('Invalid OAuth selection token');
    }
    return { phones: decoded.phones };
  }

  async completeOAuthSelection(
    caller: RequestUserContext,
    selectionToken: string,
    phoneNumberId: string,
  ) {
    const decoded = await this.jwtService.verifyAsync<{
      kind: string;
      aid: string;
      tokenEnc: string;
      phones: DiscoveredWhatsAppPhone[];
    }>(selectionToken, {
      secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
    });
    if (decoded.kind !== 'wa_oauth_select' || decoded.aid !== caller.accountId) {
      throw new BadRequestException('Invalid OAuth selection token');
    }
    const chosen = decoded.phones.find((p) => p.phoneNumberId === phoneNumberId);
    if (!chosen) throw new BadRequestException('Selected phone number not found');

    const accessToken = decryptSecret(decoded.tokenEnc);
    await this.finalizeOAuthConnection(caller.accountId, caller.userId, accessToken, chosen);
    return this.getConfig(caller.accountId);
  }

  private async finalizeOAuthConnection(
    accountId: string,
    userId: string,
    accessToken: string,
    phone: DiscoveredWhatsAppPhone,
  ) {
    const existing = await this.prisma.whatsAppConfig.findUnique({ where: { accountId } });
    const verifyToken = existing?.verifyToken || `mk_verify_${randomUUID().slice(0, 12)}`;
    const encryptedToken = encryptSecret(accessToken);

    let regError: string | null = null;
    let registeredAt: Date | null = null;
    let subscribedAppsAt: Date | null = null;

    try {
      const regResult = await metaRegisterAndSubscribe({
        phoneNumberId: phone.phoneNumberId,
        wabaId: phone.wabaId,
        accessToken,
      });
      if (regResult.registered) registeredAt = new Date();
      if (regResult.subscribed) subscribedAppsAt = new Date();
      regError = regResult.warning;
    } catch (err) {
      regError = err instanceof Error ? err.message : 'Auto-subscribe warning';
    }

    await this.prisma.whatsAppConfig.upsert({
      where: { accountId },
      create: {
        accountId,
        phoneNumberId: phone.phoneNumberId,
        wabaId: phone.wabaId,
        displayPhoneNumber: phone.displayPhoneNumber,
        verifiedName: phone.verifiedName,
        accessToken: encryptedToken,
        verifyToken,
        status: 'connected',
        connectedAt: new Date(),
        registeredAt,
        subscribedAppsAt,
        lastRegistrationError: regError,
      },
      update: {
        phoneNumberId: phone.phoneNumberId,
        wabaId: phone.wabaId,
        displayPhoneNumber: phone.displayPhoneNumber,
        verifiedName: phone.verifiedName,
        accessToken: encryptedToken,
        verifyToken,
        status: 'connected',
        connectedAt: new Date(),
        registeredAt,
        subscribedAppsAt,
        lastRegistrationError: regError,
      },
    });

    await this.audit.log({
      accountId,
      actorUserId: userId,
      actorUsername: 'facebook-oauth',
      actorRole: 'ADMIN',
      action: 'WHATSAPP_OAUTH_AUTO_CONNECTED',
      category: 'WHATSAPP',
      targetType: 'WhatsAppConfig',
      targetId: phone.phoneNumberId,
      metadata: {
        wabaId: phone.wabaId,
        displayPhoneNumber: phone.displayPhoneNumber,
        verifiedName: phone.verifiedName,
        regError,
      },
    });
  }

  async saveConfig(
    caller: RequestUserContext,
    input: {
      phoneNumberId: string;
      wabaId?: string;
      accessToken?: string;
      verifyToken?: string;
      mirrorInboundMedia?: boolean;
    },
  ) {
    const existing = await this.prisma.whatsAppConfig.findUnique({
      where: { accountId: caller.accountId },
    });
    const encryptedToken = input.accessToken?.trim()
      ? encryptSecret(input.accessToken.trim())
      : existing?.accessToken;
    if (!encryptedToken) {
      throw new BadRequestException('Access token is required');
    }

    const verifyToken = input.verifyToken?.trim() || existing?.verifyToken || `mk_verify_${randomUUID().slice(0, 12)}`;

    const saved = await this.prisma.whatsAppConfig.upsert({
      where: { accountId: caller.accountId },
      create: {
        accountId: caller.accountId,
        phoneNumberId: input.phoneNumberId.trim(),
        wabaId: input.wabaId?.trim() || null,
        accessToken: encryptedToken,
        verifyToken,
        status: 'connected',
        connectedAt: new Date(),
        mirrorInboundMedia: input.mirrorInboundMedia ?? true,
      },
      update: {
        phoneNumberId: input.phoneNumberId.trim(),
        wabaId: input.wabaId?.trim() || null,
        accessToken: encryptedToken,
        verifyToken,
        status: 'connected',
        connectedAt: new Date(),
        mirrorInboundMedia: input.mirrorInboundMedia ?? existing?.mirrorInboundMedia ?? true,
      },
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action: 'WHATSAPP_CONFIG_SAVED',
      category: 'WHATSAPP',
      targetType: 'WhatsAppConfig',
      targetId: saved.id,
      metadata: { phoneNumberId: saved.phoneNumberId, wabaId: saved.wabaId },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return this.getConfig(caller.accountId);
  }

  async verifyRegistration(caller: RequestUserContext) {
    const cfg = await this.prisma.whatsAppConfig.findUnique({
      where: { accountId: caller.accountId },
    });
    if (!cfg || !cfg.phoneNumberId || !cfg.accessToken) {
      throw new NotFoundException('WhatsApp phone number not connected yet');
    }

    try {
      const regResult = await metaRegisterAndSubscribe({
        phoneNumberId: cfg.phoneNumberId,
        wabaId: cfg.wabaId,
        accessToken: decryptSecret(cfg.accessToken),
      });
      await this.prisma.whatsAppConfig.update({
        where: { id: cfg.id },
        data: {
          registeredAt: regResult.registered ? new Date() : cfg.registeredAt,
          subscribedAppsAt: regResult.subscribed ? new Date() : cfg.subscribedAppsAt,
          lastRegistrationError: regResult.warning,
        },
      });
      return { ok: true, ...regResult };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Registration failed';
      await this.prisma.whatsAppConfig.update({
        where: { id: cfg.id },
        data: { lastRegistrationError: message },
      });
      throw new BadRequestException(message);
    }
  }

  async getHealth(accountId: string) {
    const cfg = await this.prisma.whatsAppConfig.findUnique({ where: { accountId } });
    if (!cfg || cfg.status !== 'connected' || !cfg.phoneNumberId || !cfg.accessToken) {
      return { state: 'disconnected', displayPhoneNumber: null, quality: 'UNKNOWN', limit: null };
    }
    try {
      const info = await metaGetPhoneHealth({
        phoneNumberId: cfg.phoneNumberId,
        accessToken: decryptSecret(cfg.accessToken),
      });
      return {
        state: 'connected',
        displayPhoneNumber: info.display_phone_number ?? null,
        verifiedName: info.verified_name ?? null,
        quality: info.quality_rating ?? 'UNKNOWN',
        limit: info.whatsapp_business_manager_messaging_limit ?? null,
      };
    } catch {
      return { state: 'unavailable', displayPhoneNumber: null, quality: 'UNKNOWN', limit: null };
    }
  }

  async verifyWebhookChallenge(mode: string, token: string, challenge: string): Promise<string | null> {
    if (mode !== 'subscribe' || !token) return null;
    const match = await this.prisma.whatsAppConfig.findFirst({
      where: { verifyToken: token },
    });
    return match ? challenge : null;
  }

  async processWebhookPayload(payload: Record<string, unknown>) {
    const entries = Array.isArray(payload.entry) ? payload.entry : [];
    for (const entry of entries as Array<{ changes?: Array<{ field?: string; value?: Record<string, unknown> }> }>) {
      for (const change of entry.changes ?? []) {
        if (change.field === 'message_template_status_update' && change.value) {
          await this.handleTemplateStatusWebhook(change.value);
          continue;
        }
        if (change.field !== 'messages' || !change.value) continue;

        const val = change.value as {
          metadata?: { phone_number_id?: string };
          contacts?: Array<{ wa_id?: string; user_id?: string; profile?: { name?: string }; wa_username?: string }>;
          messages?: Array<Record<string, unknown>>;
          statuses?: Array<Record<string, unknown>>;
        };

        const phoneNumberId = val.metadata?.phone_number_id;
        if (!phoneNumberId) continue;

        const config = await this.prisma.whatsAppConfig.findUnique({
          where: { phoneNumberId },
        });
        if (!config) continue;

        for (const st of val.statuses ?? []) {
          await this.handleStatusWebhook(st as {
            id: string;
            status: string;
            errors?: Array<{ code?: number; title?: string; error_data?: { details?: string } }>;
          });
        }

        const profileMap = new Map<string, string>();
        for (const c of val.contacts ?? []) {
          const key = c.wa_id || c.user_id;
          if (key && c.profile?.name) {
            profileMap.set(key, c.profile.name);
          }
        }

        for (const msg of val.messages ?? []) {
          await this.ingestInboundMessage(config.accountId, config, msg, profileMap);
        }
      }
    }
  }

  async ingestInboundMessage(
    accountId: string,
    config: { accessToken: string; mirrorInboundMedia: boolean } | null,
    msg: Record<string, unknown>,
    profileMap: Map<string, string>,
    opts?: { hoursAgo?: number },
  ) {
    const metaMessageId = typeof msg.id === 'string' ? msg.id : `sim_${randomUUID()}`;
    const existingMsg = await this.prisma.message.findUnique({ where: { messageId: metaMessageId } });
    if (existingMsg) return existingMsg;

    const fromPhoneRaw = typeof msg.from === 'string' ? msg.from : '';
    const fromNormalized = normalizePhoneDigits(fromPhoneRaw);
    const fromUserId = typeof msg.from_user_id === 'string' ? msg.from_user_id : null;
    const metaProfileName =
      profileMap.get(fromPhoneRaw) || profileMap.get(fromUserId ?? '') || null;
    const displayName =
      metaProfileName || (fromNormalized ? `+${fromNormalized}` : fromUserId || 'Customer');

    const rawTextBody =
      msg.type === 'text' ? ((msg.text as { body?: string })?.body ?? '') : '';
    const sharedContactEmail =
      msg.type === 'contacts' && Array.isArray(msg.contacts)
        ? ((
            msg.contacts[0] as
              | { emails?: Array<{ email?: string }> }
              | undefined
          )?.emails?.[0]?.email?.trim() ?? null)
        : null;
    const matchedEmail =
      sharedContactEmail ||
      rawTextBody.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0]?.toLowerCase() ||
      null;

    // Deduplicate Contact strictly: same phone number (even months/years later) NEVER creates a duplicate row
    const localIndianDigits =
      fromNormalized.length === 12 && fromNormalized.startsWith('91')
        ? fromNormalized.slice(2)
        : null;
    const prefixedIndianDigits =
      fromNormalized.length === 10 ? `91${fromNormalized}` : null;
    let contact = await this.prisma.contact.findFirst({
      where: {
        accountId,
        OR: [
          ...(fromNormalized ? [{ phoneNormalized: fromNormalized }] : []),
          ...(localIndianDigits ? [{ phoneNormalized: localIndianDigits }] : []),
          ...(prefixedIndianDigits ? [{ phoneNormalized: prefixedIndianDigits }] : []),
          ...(fromUserId ? [{ waUserId: fromUserId }] : []),
        ],
      },
    });

    const hasAdReferral = Boolean(msg.referral && typeof msg.referral === 'object');
    const contactSource = hasAdReferral ? 'ad' : 'organic';

    if (!contact) {
      contact = await this.prisma.contact.create({
        data: {
          accountId,
          phone: fromNormalized ? `+${fromNormalized}` : '',
          phoneNormalized: fromNormalized,
          waUserId: fromUserId,
          name: displayName,
          email: matchedEmail,
          source: contactSource,
        },
      });
    } else {
      const shouldUpdateName =
        Boolean(metaProfileName) &&
        (!contact.name ||
          contact.name === contact.phone ||
          contact.name.startsWith('+') ||
          contact.name === 'Customer');
      const shouldUpdateEmail = Boolean(matchedEmail && !contact.email);
      const shouldUpdateWaUserId = Boolean(fromUserId && !contact.waUserId);
      const shouldUpdateSource = hasAdReferral && contact.source !== 'ad';
      const shouldNormalizePhone = Boolean(
        localIndianDigits && contact.phoneNormalized === localIndianDigits,
      );
      if (
        shouldUpdateName ||
        shouldUpdateEmail ||
        shouldUpdateWaUserId ||
        shouldUpdateSource ||
        shouldNormalizePhone
      ) {
        contact = await this.prisma.contact.update({
          where: { id: contact.id },
          data: {
            ...(shouldUpdateName ? { name: metaProfileName } : {}),
            ...(shouldUpdateEmail ? { email: matchedEmail } : {}),
            ...(shouldUpdateWaUserId ? { waUserId: fromUserId } : {}),
            ...(shouldUpdateSource ? { source: 'ad' } : {}),
            ...(shouldNormalizePhone
              ? { phone: `+${fromNormalized}`, phoneNormalized: fromNormalized }
              : {}),
          },
        });
      } else {
        // Touch updatedAt so returning repeat customers appear cleanly at top of Contacts list
        contact = await this.prisma.contact.update({
          where: { id: contact.id },
          data: { updatedAt: new Date() },
        });
      }
    }

    this.realtime.emitToAccount(accountId, 'contacts:updated', {
      contactId: contact.id,
    });

    const hoursAgo =
      typeof opts?.hoursAgo === 'number' && Number.isFinite(opts.hoursAgo) && opts.hoursAgo > 0
        ? opts.hoursAgo
        : 0;
    const now = new Date(Date.now() - hoursAgo * 3600_000);
    // Official Meta Customer Service Window is always 24h from the customer's latest message (governs free-form replies).
    // Click-to-WhatsApp Ad / FB CTA referrals (msg.referral) open a separate 72h Free-Entry Point window ONLY after business replies within 24h.
    const nextWindowExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const refObj =
      msg.referral && typeof msg.referral === 'object'
        ? (msg.referral as {
            source_type?: string;
            source_id?: string;
            headline?: string;
            body?: string;
            source_url?: string;
          })
        : null;
    const referralPatch = refObj
      ? {
          freeEntryPendingReferralAt: now,
          referralSourceType: refObj.source_type ?? 'ad',
          referralSourceId: refObj.source_id ?? null,
          referralHeadline: refObj.headline ?? null,
          referralBody: refObj.body ?? null,
          referralSourceUrl: refObj.source_url ?? null,
        }
      : {};

    // Find or create Conversation (1 conversation per contact per account)
    let conversation = await this.prisma.conversation.findUnique({
      where: { accountId_contactId: { accountId, contactId: contact.id } },
    });
    if (!conversation) {
      const variants = [
        ...(fromNormalized ? [fromNormalized] : []),
        ...(localIndianDigits ? [localIndianDigits] : []),
        ...(prefixedIndianDigits ? [prefixedIndianDigits] : []),
      ];
      const detached = await this.prisma.conversation.findFirst({
        where: {
          accountId,
          contactId: null,
          OR: [
            ...(variants.length > 0 ? [{ customerPhoneNormalized: { in: variants } }] : []),
            ...(fromUserId ? [{ customerWaUserId: fromUserId }] : []),
          ],
        },
        orderBy: { updatedAt: 'desc' },
      });
      if (detached) {
        conversation = await this.prisma.conversation.update({
          where: { id: detached.id },
          data: {
            contactId: contact.id,
            customerPhone: contact.phone,
            customerPhoneNormalized: contact.phoneNormalized,
            customerWaUserId: contact.waUserId,
            customerName: contact.name,
          },
        });
      }
    }
    const wasBroadcastInbox = Boolean(conversation && conversation.inboxChannel === 'broadcast');
    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          accountId,
          contactId: contact.id,
          customerPhone: contact.phone,
          customerPhoneNormalized: contact.phoneNormalized,
          customerWaUserId: contact.waUserId,
          customerName: contact.name,
          inboxChannel: 'primary',
          status: 'open',
          lastInboundAt: now,
          lastCustomerMessageAt: now,
          windowExpiresAt: nextWindowExpiresAt,
          ...referralPatch,
        },
      });
    }

    // Parse message type & content
    const msgType = String(msg.type || 'text');
    let contentType = 'text';
    let contentText = '';
    let mediaUrl: string | null = null;
    let mediaType: string | null = null;
    let interactiveReplyId: string | null = null;
    let interactivePayload: Record<string, unknown> | undefined = undefined;

    if (msgType === 'text') {
      contentText = (msg.text as { body?: string })?.body ?? '';
    } else if (msgType === 'image' || msgType === 'video' || msgType === 'document' || msgType === 'audio' || msgType === 'sticker') {
      contentType = msgType === 'sticker' ? 'image' : msgType;
      const mediaObj = msg[msgType] as { id?: string; mime_type?: string; caption?: string; filename?: string } | undefined;
      contentText = mediaObj?.caption || mediaObj?.filename || `[${msgType}]`;
      mediaType = mediaObj?.mime_type ?? null;
      if (mediaObj?.filename || mediaObj?.mime_type || msgType === 'sticker') {
        interactivePayload = {
          ...(mediaObj?.filename ? { filename: mediaObj.filename } : {}),
          ...(mediaObj?.mime_type ? { mimeType: mediaObj.mime_type } : {}),
          ...(msgType === 'sticker' ? { isSticker: true } : {}),
        };
      }
      if (mediaObj?.id) {
        mediaUrl = `/api/whatsapp/media/${mediaObj.id}`;
        if (config?.mirrorInboundMedia && config.accessToken) {
          const mirrored = await this.tryMirrorMedia(
            mediaObj.id,
            decryptSecret(config.accessToken),
            mediaObj.filename,
          );
          if (mirrored) mediaUrl = mirrored;
        }
      }
    } else if (msgType === 'location') {
      contentType = 'location';
      const loc = msg.location as { latitude?: number; longitude?: number; name?: string; address?: string };
      contentText = [loc?.name, loc?.address, `${loc?.latitude},${loc?.longitude}`].filter(Boolean).join(' · ');
      interactivePayload = {
        latitude: loc?.latitude,
        longitude: loc?.longitude,
        name: loc?.name,
        address: loc?.address,
      };
    } else if (msgType === 'contacts') {
      contentType = 'contacts';
      const contactsArr = Array.isArray(msg.contacts) ? msg.contacts : [];
      const first = contactsArr[0] as { name?: { formatted_name?: string }; phones?: Array<{ phone?: string }> } | undefined;
      contentText = first?.name?.formatted_name
        ? `${first.name.formatted_name}${first.phones?.[0]?.phone ? ` (${first.phones[0].phone})` : ''}`
        : '[Shared Contact]';
      interactivePayload = { contacts: contactsArr };
    } else if (msgType === 'interactive') {
      contentType = 'interactive';
      const inter = msg.interactive as {
        button_reply?: { id?: string; title?: string };
        list_reply?: { id?: string; title?: string };
      };
      interactiveReplyId = inter?.button_reply?.id ?? inter?.list_reply?.id ?? null;
      contentText = inter?.button_reply?.title ?? inter?.list_reply?.title ?? '[Interactive reply]';
    } else if (msgType === 'button') {
      contentType = 'interactive';
      const btn = msg.button as { text?: string; payload?: string };
      interactiveReplyId = btn?.payload ?? null;
      contentText = btn?.text ?? '[Template button]';
    } else if (msgType === 'reaction') {
      const react = msg.reaction as { message_id?: string; emoji?: string };
      if (react?.message_id && react?.emoji) {
        const targetMsg = await this.prisma.message.findUnique({ where: { messageId: react.message_id } });
        if (targetMsg) {
          await this.prisma.messageReaction.create({
            data: {
              messageId: targetMsg.id,
              conversationId: conversation.id,
              actorType: 'customer',
              emoji: react.emoji,
            },
          });
          this.realtime.emitToAccount(accountId, 'message:reaction', {
            conversationId: conversation.id,
            messageId: targetMsg.id,
            emoji: react.emoji,
          });
        }
      }
      return null;
    } else {
      contentText = `[Unsupported: ${msgType}]`;
    }

    const inboundContextWamid =
      msg.context && typeof msg.context === 'object'
        ? (msg.context as { id?: string }).id ?? null
        : null;
    const inboundReplyTarget = inboundContextWamid
      ? await this.prisma.message.findFirst({
          where: { conversationId: conversation.id, messageId: inboundContextWamid },
          select: { id: true },
        })
      : null;

    const savedMessage = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        senderType: 'customer',
        senderDisplayName: contact.name || 'Customer',
        contentType,
        contentText,
        mediaUrl,
        mediaType,
        messageId: metaMessageId,
        status: 'delivered',
        replyToMessageId: inboundReplyTarget?.id ?? null,
        interactiveReplyId,
        interactivePayload: (interactivePayload as object) ?? undefined,
        createdAt: now,
      },
    });

    const wasClosed = conversation.status === 'closed';
    conversation = await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        inboxChannel: 'primary',
        status: 'open',
        closedAt: null,
        closedById: null,
        closedByName: null,
        ...(wasBroadcastInbox || wasClosed
          ? {
              chatStartedAt: null,
              chatStartedById: null,
              chatStartedByName: null,
            }
          : {}),
        ...(wasBroadcastInbox
          ? {
              promotedFromBroadcastAt: now,
            }
          : {}),
        lastCustomerMessageAt: now,
        windowExpiresAt: nextWindowExpiresAt,
        ...referralPatch,
        lastMessageText: contentText.slice(0, 200),
        lastMessageAt: now,
        lastInboundAt: now,
        unreadCount: { increment: 1 },
      },
    });

    if (refObj) {
      await this.routing.recordTimelineEvent({
        conversationId: conversation.id,
        accountId,
        eventType: 'AD_REFERRAL',
        note: refObj.headline
          ? `Came from Meta Ad "${refObj.headline}" — reply within 24h to unlock 72h Free Window`
          : 'Came from Meta Ad / CTA — reply within 24h to unlock 72h Free Window',
      });
    }

    if (wasBroadcastInbox) {
      await this.prisma.conversationAssignmentEvent.create({
        data: {
          conversationId: conversation.id,
          accountId,
          eventType: 'PROMOTED_FROM_BROADCAST',
          note: conversation.lastBroadcastName
            ? `Customer replied to broadcast "${conversation.lastBroadcastName}" — moved from Broadcast Inbox to Primary Inbox with full message history`
            : 'Customer replied to broadcast message — moved from Broadcast Inbox to Primary Inbox with full message history',
        },
      });

      const latestRecipient = await this.prisma.broadcastRecipient.findFirst({
        where: {
          contactId: contact.id,
          broadcast: { accountId },
          status: { in: ['sent', 'delivered', 'read'] },
          repliedAt: null,
        },
        orderBy: { sentAt: 'desc' },
      });
      if (latestRecipient) {
        await this.prisma.broadcastRecipient.update({
          where: { id: latestRecipient.id },
          data: { repliedAt: now },
        });
        const repliedCount = await this.prisma.broadcastRecipient.count({
          where: { broadcastId: latestRecipient.broadcastId, repliedAt: { not: null } },
        });
        await this.prisma.broadcast.update({
          where: { id: latestRecipient.broadcastId },
          data: { repliedCount },
        });
        this.realtime.emitToAccount(accountId, 'broadcast:updated', {
          broadcastId: latestRecipient.broadcastId,
        });
      }

      this.realtime.emitToAccount(accountId, 'conversation:promoted', {
        conversationId: conversation.id,
      });
      this.realtime.emitToAccount(accountId, 'broadcast_inbox:updated', {
        conversationId: conversation.id,
      });
    }

    this.realtime.emitToAccount(accountId, 'message:new', {
      conversationId: conversation.id,
      assignedAgentId: conversation.assignedAgentId,
      message: savedMessage,
    });

    // Notify event bus for Flows / Automations / AI Auto-Reply;
    // if none takes ownership (or hands off), route to Human Round-Robin!
    this.events.emit('whatsapp.inbound_message', {
      accountId,
      conversationId: conversation.id,
      contactId: contact.id,
      message: savedMessage,
      text: contentText,
      interactiveReplyId,
    });

    return savedMessage;
  }

  async sendMessage(
    caller: RequestUserContext,
    input: {
      conversationId: string;
      contentType: 'text' | 'image' | 'video' | 'document' | 'audio' | 'template' | 'interactive';
      contentText?: string;
      mediaUrl?: string;
      filename?: string;
      mimeType?: string;
      templateName?: string;
      templateLanguage?: string;
      templateParams?: string[];
      interactivePayload?: Record<string, unknown>;
      replyToMessageId?: string;
    },
  ) {
    const [conv, cfg, account] = await Promise.all([
      this.prisma.conversation.findUnique({
        where: { id: input.conversationId },
        include: { contact: true },
      }),
      this.prisma.whatsAppConfig.findUnique({ where: { accountId: caller.accountId } }),
      this.prisma.account.findUniqueOrThrow({ where: { id: caller.accountId } }),
    ]);

    if (!conv || conv.accountId !== caller.accountId) {
      throw new NotFoundException('Conversation not found');
    }

    const effectiveExpiresAt =
      conv.windowExpiresAt ??
      (conv.lastCustomerMessageAt
        ? new Date(conv.lastCustomerMessageAt.getTime() + 24 * 60 * 60 * 1000)
        : null);
    const isExpired24h = !effectiveExpiresAt || effectiveExpiresAt.getTime() <= Date.now();

    if (isExpired24h) {
      if (
        !hasModulePermission(
          caller.role,
          caller.permissions,
          'closed_24h',
          'write',
          Boolean(caller.pendingAdminApproval),
        )
      ) {
        throw new ForbiddenException('Missing 24h Closed Messages write permission');
      }
      if (caller.role === 'AGENT' || caller.role === 'TEAM_LEADER') {
        const limitDays = caller.role === 'AGENT' ? 30 : 60;
        const cutoffMs = Date.now() - limitDays * 24 * 60 * 60 * 1000;
        const refTime = (conv.lastMessageAt ?? conv.updatedAt).getTime();
        if (refTime < cutoffMs) {
          throw new ForbiddenException(
            `Cannot message conversations older than ${limitDays} days for your role`,
          );
        }
      }
    } else if (
      !hasModulePermission(
        caller.role,
        caller.permissions,
        'inbox',
        'write',
        Boolean(caller.pendingAdminApproval),
      )
    ) {
      throw new ForbiddenException('Missing Inbox write permission');
    }

    // Require explicit "Start Chat" (Intervene) acceptance before sending normal replies
    if (input.contentType !== 'template' && (!conv.chatStartedAt || conv.status === 'closed')) {
      throw new BadRequestException('Click Start Chat first to enter and reply to this customer.');
    }

    // Meta WhatsApp Cloud API Rule: non-template freeform replies are ONLY allowed inside the 24h (or 72h Ad) customer service window
    if (input.contentType !== 'template' && isExpired24h) {
      throw new BadRequestException(
        '24 hours are over since the customer last replied. Please send an approved template to start chatting again.',
      );
    }

    if (caller.role === 'AGENT' && conv.assignedAgentId !== caller.userId) {
      throw new BadRequestException('You can only reply to chats assigned to you');
    }

    if (caller.role === 'TEAM_LEADER') {
      // Ensure TL supervises this agent's group (or owns the chat via takeover)
      if (conv.assignedAgentId && conv.assignedAgentId !== caller.userId) {
        const tlGroups = await this.prisma.agentGroupMember.findMany({
          where: { userId: caller.userId },
          select: { groupId: true },
        });
        const shared = await this.prisma.agentGroupMember.findFirst({
          where: {
            groupId: { in: tlGroups.map((g) => g.groupId) },
            userId: conv.assignedAgentId,
          },
        });
        if (!shared) {
          throw new BadRequestException('Chat is outside your supervised groups');
        }
      }
    }

    const replyTarget = input.replyToMessageId
      ? await this.prisma.message.findFirst({
          where: {
            conversationId: conv.id,
            OR: [{ id: input.replyToMessageId }, { messageId: input.replyToMessageId }],
          },
          select: { id: true, messageId: true },
        })
      : null;
    const metaReplyWamid =
      replyTarget?.messageId &&
      !replyTarget.messageId.startsWith('sim_') &&
      !replyTarget.messageId.startsWith('local_') &&
      !replyTarget.messageId.startsWith('ai_')
        ? replyTarget.messageId
        : undefined;

    const to =
      conv.contact?.phoneNormalized ||
      normalizePhoneDigits(conv.contact?.phone || '') ||
      conv.contact?.waUserId ||
      conv.customerPhoneNormalized ||
      normalizePhoneDigits(conv.customerPhone || '') ||
      conv.customerWaUserId;
    let metaMessageId = `local_${randomUUID()}`;
    let status: 'sent' | 'failed' = 'sent';
    let errorCode: number | null = null;
    let errorTitle: string | null = null;
    let errorDetails: string | null = null;

    if (cfg && cfg.status === 'connected' && cfg.phoneNumberId && cfg.accessToken && to) {
      try {
        const accessToken = decryptSecret(cfg.accessToken);
        let metaMediaId: string | undefined;
        if (
          ['image', 'video', 'document', 'audio'].includes(input.contentType) &&
          input.mediaUrl?.startsWith('/api/uploads/')
        ) {
          const rel = input.mediaUrl.replace(/^\/api\/uploads\//, '').replace(/\.\./g, '');
          const uploadsRoot = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads');
          const diskPath = join(uploadsRoot, rel);
          const buf = await readFile(diskPath);
          const inferredMime =
            input.mimeType?.split(';')[0].trim() || this.mimeFromExt(extname(diskPath));
          metaMediaId = await metaUploadMedia({
            phoneNumberId: cfg.phoneNumberId,
            accessToken,
            buffer: buf,
            filename: input.filename || diskPath.split(/[/\\]/).pop() || 'attachment',
            mimeType: inferredMime,
          });
        }
        const payload = this.buildMetaPayload(
          to,
          { ...input, replyToMessageId: metaReplyWamid },
          account.siteUrl,
          metaMediaId,
        );
        const sent = await metaSendPayload({
          phoneNumberId: cfg.phoneNumberId,
          accessToken,
          payload,
        });
        if (sent.messageId) metaMessageId = sent.messageId;
      } catch (err) {
        status = 'failed';
        errorTitle = err instanceof Error ? err.message : 'Send failed';
        if (err instanceof MetaApiError) {
          errorCode = typeof err.code === 'number' ? err.code : null;
          errorDetails = err.details ?? null;
        }
      }
    }

    const senderType =
      caller.role === 'TEAM_LEADER'
        ? 'team_leader'
        : caller.role === 'ADMIN'
          ? 'agent'
          : 'agent';

    let resolvedTemplatePreview = input.contentText || '';
    let resolvedTemplateMediaUrl = input.mediaUrl ?? null;
    let resolvedTemplateMediaType = input.mimeType ?? null;
    let templatePayloadExtras: Record<string, unknown> | undefined;

    if (input.contentType === 'template' && input.templateName) {
      const tpl = await this.prisma.messageTemplate.findFirst({
        where: {
          accountId: caller.accountId,
          name: input.templateName,
          ...(input.templateLanguage ? { language: input.templateLanguage } : {}),
        },
        orderBy: { updatedAt: 'desc' },
      });
      if (tpl) {
        let body = tpl.bodyText || `[Template: ${tpl.name}]`;
        (input.templateParams ?? []).forEach((val, idx) => {
          body = body.replaceAll(`{{${idx + 1}}}`, String(val || ''));
        });
        resolvedTemplatePreview = body;
        if (!resolvedTemplateMediaUrl && tpl.headerMediaUrl) {
          resolvedTemplateMediaUrl = tpl.headerMediaUrl;
          resolvedTemplateMediaType = tpl.headerType ?? null;
        }
        templatePayloadExtras = {
          templateName: tpl.name,
          templateLanguage: tpl.language,
          headerType: tpl.headerType,
          headerText: tpl.headerContent,
          footerText: tpl.footerText,
          buttons: tpl.buttons,
        };
      }
    }

    const previewText =
      resolvedTemplatePreview ||
      input.filename ||
      (input.templateName ? `[Template: ${input.templateName}]` : `[${input.contentType}]`);

    const mergedInteractivePayload =
      input.filename || input.mimeType || input.interactivePayload || templatePayloadExtras
        ? {
            ...(templatePayloadExtras ?? {}),
            ...(input.interactivePayload ?? {}),
            ...(input.filename ? { filename: input.filename } : {}),
            ...(input.mimeType ? { mimeType: input.mimeType } : {}),
          }
        : undefined;

    const earlyStatus = await this.consumePendingWebhookStatus(
      metaMessageId,
      status,
      errorCode,
      errorTitle,
      errorDetails,
    );

    const saved = await this.prisma.message.create({
      data: {
        conversationId: conv.id,
        senderType,
        senderId: caller.userId,
        senderDisplayName: caller.fullName,
        contentType: input.contentType,
        contentText: previewText,
        mediaUrl: resolvedTemplateMediaUrl,
        mediaType: resolvedTemplateMediaType,
        templateName: input.templateName ?? null,
        messageId: metaMessageId,
        status: earlyStatus.status,
        replyToMessageId: replyTarget?.id ?? null,
        interactivePayload: (mergedInteractivePayload as object) ?? undefined,
        errorCode: earlyStatus.errorCode,
        errorTitle: earlyStatus.errorTitle,
        errorDetails: earlyStatus.errorDetails,
      },
    });

    await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        lastMessageText: previewText.slice(0, 200),
        lastMessageAt: new Date(),
        unreadCount: 0,
      },
    });

    // Lock chat to agent if replying (if TL replies without takeover, chat remains with original agent!)
    await this.routing.onHumanReply(conv.id, caller);
    if (status !== 'failed') {
      await this.routing.activateFreeEntryWindowIfEligible(conv.id, caller.accountId);
    }

    this.realtime.emitToAccount(caller.accountId, 'conversation:typing', {
      conversationId: conv.id,
      userId: caller.userId,
      actorName: caller.fullName,
      senderType: caller.role === 'TEAM_LEADER' ? 'team_leader' : 'agent',
      isTyping: false,
    });

    this.realtime.emitToAccount(caller.accountId, 'message:new', {
      conversationId: conv.id,
      message: saved,
    });

    await this.audit.log({
      accountId: caller.accountId,
      actorUserId: caller.userId,
      actorUsername: caller.identifier,
      actorRole: caller.role,
      action:
        caller.role === 'TEAM_LEADER' && conv.assignedAgentId !== caller.userId
          ? 'TL_REPLY_IN_AGENT_CHAT'
          : 'MESSAGE_SENT',
      category: 'INBOX',
      targetType: 'Message',
      targetId: saved.id,
      metadata: {
        conversationId: conv.id,
        contentType: input.contentType,
        status,
      },
      ipAddress: caller.ipAddress,
      browser: caller.browser,
      os: caller.os,
      deviceType: caller.deviceType,
      sessionId: caller.sessionId,
    });

    return saved;
  }

  async reactToMessage(
    caller: RequestUserContext,
    input: { conversationId: string; messageId: string; emoji: string },
  ) {
    const [cfg, conv, msg] = await Promise.all([
      this.prisma.whatsAppConfig.findUnique({ where: { accountId: caller.accountId } }),
      this.prisma.conversation.findUnique({
        where: { id: input.conversationId },
        include: { contact: true },
      }),
      this.prisma.message.findUnique({
        where: { id: input.messageId },
        include: { reactions: true },
      }),
    ]);

    if (!conv || conv.accountId !== caller.accountId || !msg || msg.conversationId !== conv.id) {
      throw new NotFoundException('Message not found');
    }
    if (!conv.chatStartedAt || conv.status === 'closed') {
      throw new BadRequestException('Click Start Chat first before reacting to messages.');
    }
    if (caller.role === 'AGENT' && conv.assignedAgentId !== caller.userId) {
      throw new BadRequestException('You can only react in chats assigned to you');
    }
    if (caller.role === 'TEAM_LEADER' && conv.assignedAgentId && conv.assignedAgentId !== caller.userId) {
      const tlGroups = await this.prisma.agentGroupMember.findMany({
        where: { userId: caller.userId },
        select: { groupId: true },
      });
      const shared = await this.prisma.agentGroupMember.findFirst({
        where: {
          groupId: { in: tlGroups.map((g) => g.groupId) },
          userId: conv.assignedAgentId,
        },
      });
      if (!shared) {
        throw new BadRequestException('Chat is outside your supervised groups');
      }
    }

    const existingSameActor = msg.reactions.filter(
      (r) => r.actorType === 'agent' && r.actorId === caller.userId,
    );
    const cleanedEmoji = (input.emoji || '').trim();
    const isToggleOff =
      !cleanedEmoji || existingSameActor.some((r) => r.emoji === cleanedEmoji);
    const finalEmoji = isToggleOff ? '' : cleanedEmoji;

    await this.prisma.messageReaction.deleteMany({
      where: {
        messageId: msg.id,
        actorType: 'agent',
        actorId: caller.userId,
      },
    });

    if (finalEmoji) {
      await this.prisma.messageReaction.create({
        data: {
          messageId: msg.id,
          conversationId: conv.id,
          actorType: 'agent',
          actorId: caller.userId,
          emoji: finalEmoji,
        },
      });
    }

    const to =
      conv.contact?.phoneNormalized ||
      normalizePhoneDigits(conv.contact?.phone || '') ||
      conv.contact?.waUserId ||
      conv.customerPhoneNormalized ||
      normalizePhoneDigits(conv.customerPhone || '') ||
      conv.customerWaUserId;
    const hasMetaWamid = Boolean(
      msg.messageId &&
        !msg.messageId.startsWith('sim_') &&
        !msg.messageId.startsWith('local_') &&
        !msg.messageId.startsWith('ai_'),
    );

    if (
      cfg &&
      cfg.status === 'connected' &&
      cfg.phoneNumberId &&
      cfg.accessToken &&
      to &&
      hasMetaWamid
    ) {
      try {
        await metaSendPayload({
          phoneNumberId: cfg.phoneNumberId,
          accessToken: decryptSecret(cfg.accessToken),
          payload: {
            recipient_type: 'individual',
            to,
            type: 'reaction',
            reaction: {
              message_id: msg.messageId,
              emoji: finalEmoji,
            },
          },
        });
      } catch {
        // Keep local reaction state even if Meta token lacks live reaction permission
      }
    }

    this.realtime.emitToAccount(caller.accountId, 'message:reaction', {
      conversationId: conv.id,
      messageId: msg.id,
      emoji: finalEmoji,
    });

    const updatedReactions = await this.prisma.messageReaction.findMany({
      where: { messageId: msg.id },
      orderBy: { createdAt: 'asc' },
    });

    return { ok: true, emoji: finalEmoji, reactions: updatedReactions };
  }

  async quickSend(
    caller: RequestUserContext,
    input: {
      recipients: string[];
      mode: 'freeform' | 'template';
      bodyText?: string;
      footerText?: string;
      mediaType?: 'none' | 'image' | 'document' | 'video';
      mediaUrl?: string;
      filename?: string;
      mimeType?: string;
      buttons?: Array<{
        type: 'URL' | 'QUICK_REPLY' | 'PHONE_NUMBER';
        text: string;
        url?: string;
        phoneNumber?: string;
      }>;
      templateName?: string;
      templateLanguage?: string;
      templateParams?: string[];
    },
  ) {
    const cleanedPhones = Array.from(
      new Set(
        (input.recipients ?? [])
          .map((p) => p.trim())
          .filter((p) => normalizePhoneDigits(p).length >= 7),
      ),
    );
    if (cleanedPhones.length === 0) {
      throw new BadRequestException('At least one valid phone number is required');
    }

    const [cfg, account] = await Promise.all([
      this.prisma.whatsAppConfig.findUnique({ where: { accountId: caller.accountId } }),
      this.prisma.account.findUniqueOrThrow({ where: { id: caller.accountId } }),
    ]);

    const mediaType = input.mediaType && input.mediaType !== 'none' ? input.mediaType : null;
    const buttons = (input.buttons ?? [])
      .filter((b) => b.text?.trim())
      .slice(0, 3);

    if (input.mode === 'template') {
      if (!input.templateName?.trim()) {
        throw new BadRequestException('Please select an APPROVED template name');
      }
      const matchedTpl = await this.prisma.messageTemplate.findFirst({
        where: {
          accountId: caller.accountId,
          name: input.templateName.trim(),
          ...(input.templateLanguage?.trim() ? { language: input.templateLanguage.trim() } : {}),
        },
        orderBy: { updatedAt: 'desc' },
      });
      if (matchedTpl && matchedTpl.status.toUpperCase() !== 'APPROVED') {
        throw new BadRequestException(
          `Template "${matchedTpl.name}" status is ${matchedTpl.status}. Wait until Meta approves it before sending.`,
        );
      }
    } else if (!input.bodyText?.trim() && !mediaType) {
      throw new BadRequestException('Message text or media attachment is required');
    }

    // Upload local desktop media file to Meta once and reuse its mediaId across recipients
    let metaMediaId: string | undefined;
    let resolvedPublicMediaUrl: string | undefined = input.mediaUrl?.trim() || undefined;

    if (mediaType && resolvedPublicMediaUrl) {
      if (resolvedPublicMediaUrl.startsWith('/api/uploads/') && cfg?.status === 'connected' && cfg.phoneNumberId && cfg.accessToken) {
        const rel = resolvedPublicMediaUrl.replace(/^\/api\/uploads\//, '').replace(/\.\./g, '');
        const uploadsRoot = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads');
        const diskPath = join(uploadsRoot, rel);
        const buf = await readFile(diskPath);
        const inferredMime =
          input.mimeType?.split(';')[0].trim() || this.mimeFromExt(extname(diskPath));
        metaMediaId = await metaUploadMedia({
          phoneNumberId: cfg.phoneNumberId,
          accessToken: decryptSecret(cfg.accessToken),
          buffer: buf,
          filename: input.filename || diskPath.split(/[/\\]/).pop() || 'attachment',
          mimeType: inferredMime,
        });
      }
      if (resolvedPublicMediaUrl.startsWith('/')) {
        resolvedPublicMediaUrl = `${account.siteUrl.replace(/\/$/, '')}${resolvedPublicMediaUrl}`;
      }
    }

    const results: Array<{ phone: string; status: 'sent' | 'failed'; messageId?: string; error?: string }> = [];

    for (const rawPhone of cleanedPhones) {
      const digits = normalizePhoneDigits(rawPhone);
      const formattedPhone = rawPhone.startsWith('+') ? `+${digits}` : `+${digits}`;

      let contact = await this.prisma.contact.findFirst({
        where: {
          accountId: caller.accountId,
          OR: [{ phoneNormalized: digits }, { phone: formattedPhone }, { phone: rawPhone }],
        },
      });
      if (!contact) {
        contact = await this.prisma.contact.create({
          data: {
            accountId: caller.accountId,
            phone: formattedPhone,
            phoneNormalized: digits,
          },
        });
      }

      let conv = await this.prisma.conversation.findFirst({
        where: { accountId: caller.accountId, contactId: contact.id, status: { not: 'closed' } },
        orderBy: { updatedAt: 'desc' },
      });
      if (!conv) {
        conv = await this.prisma.conversation.create({
          data: {
            accountId: caller.accountId,
            contactId: contact.id,
            customerPhone: contact.phone,
            customerPhoneNormalized: contact.phoneNormalized,
            customerWaUserId: contact.waUserId,
            customerName: contact.name,
            assignedAgentId: caller.role === 'AGENT' ? caller.userId : null,
            status: 'open',
            unreadCount: 0,
            windowExpiresAt: null,
          },
        });
      }

      let payload: Record<string, unknown>;
      let storedContentType: 'text' | 'image' | 'video' | 'document' | 'template' | 'interactive' = 'text';
      let previewText = input.bodyText?.trim() || '';
      let storedInteractive: Record<string, unknown> | undefined;

      if (input.mode === 'template') {
        storedContentType = 'template';
        previewText = `[Template: ${input.templateName}]`;
        payload = this.buildMetaPayload(
          digits,
          {
            contentType: 'template',
            templateName: input.templateName,
            templateLanguage: input.templateLanguage || 'en_US',
            templateParams: input.templateParams,
          },
          account.siteUrl,
        );
      } else if (buttons.length > 0) {
        storedContentType = 'interactive';
        const urlBtn = buttons.find((b) => b.type === 'URL' && b.url?.trim());
        const headerObj =
          mediaType && (metaMediaId || resolvedPublicMediaUrl)
            ? {
                type: mediaType,
                [mediaType]: metaMediaId
                  ? { id: metaMediaId }
                  : {
                      link: resolvedPublicMediaUrl,
                      ...(mediaType === 'document' && input.filename ? { filename: input.filename } : {}),
                    },
              }
            : undefined;

        const interactiveBodyText =
          input.bodyText?.trim() || (mediaType ? 'Please check the attachment below:' : 'Select an option:');
        const footerObj = input.footerText?.trim() ? { text: input.footerText.trim().slice(0, 60) } : undefined;

        if (urlBtn) {
          const targetUrl = urlBtn.url!.trim();
          const normalizedUrl = /^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;
          storedInteractive = {
            type: 'cta_url',
            ...(headerObj ? { header: headerObj } : {}),
            body: { text: interactiveBodyText },
            ...(footerObj ? { footer: footerObj } : {}),
            action: {
              name: 'cta_url',
              parameters: {
                display_text: urlBtn.text.trim().slice(0, 20),
                url: normalizedUrl,
              },
            },
          };
        } else {
          const replyButtons = buttons.map((b, idx) => {
            const title =
              b.type === 'PHONE_NUMBER' && b.phoneNumber
                ? `${b.text.trim()} (${b.phoneNumber.trim()})`.slice(0, 20)
                : b.text.trim().slice(0, 20);
            return {
              type: 'reply',
              reply: {
                id: `btn_${idx + 1}_${b.text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)}`,
                title,
              },
            };
          });
          storedInteractive = {
            type: 'button',
            ...(headerObj ? { header: headerObj } : {}),
            body: { text: interactiveBodyText },
            ...(footerObj ? { footer: footerObj } : {}),
            action: { buttons: replyButtons },
          };
        }
        payload = {
          recipient_type: 'individual',
          to: digits,
          type: 'interactive',
          interactive: storedInteractive,
        };
      } else if (mediaType) {
        storedContentType = mediaType;
        const caption = [input.bodyText?.trim(), input.footerText?.trim()].filter(Boolean).join('\n\n');
        previewText = caption || input.filename || `[${mediaType}]`;
        payload = this.buildMetaPayload(
          digits,
          {
            contentType: mediaType,
            contentText: caption || undefined,
            mediaUrl: input.mediaUrl,
            filename: input.filename,
          },
          account.siteUrl,
          metaMediaId,
        );
      } else {
        storedContentType = 'text';
        const fullText = [input.bodyText?.trim(), input.footerText?.trim()].filter(Boolean).join('\n\n');
        previewText = fullText;
        payload = this.buildMetaPayload(
          digits,
          { contentType: 'text', contentText: fullText },
          account.siteUrl,
        );
      }

      let metaMessageId = `local_${randomUUID()}`;
      let msgStatus: 'sent' | 'failed' = 'sent';
      let errorCode: number | null = null;
      let errorTitle: string | null = null;
      let errorDetails: string | null = null;

      if (cfg && cfg.status === 'connected' && cfg.phoneNumberId && cfg.accessToken) {
        try {
          const sent = await metaSendPayload({
            phoneNumberId: cfg.phoneNumberId,
            accessToken: decryptSecret(cfg.accessToken),
            payload,
          });
          if (sent.messageId) metaMessageId = sent.messageId;
          results.push({ phone: formattedPhone, status: 'sent', messageId: metaMessageId });
        } catch (err) {
          msgStatus = 'failed';
          errorTitle = err instanceof Error ? err.message : 'Send failed';
          if (err instanceof MetaApiError) {
            errorCode = typeof err.code === 'number' ? err.code : null;
            errorDetails = err.details ?? null;
          }
          results.push({ phone: formattedPhone, status: 'failed', error: errorTitle });
        }
      } else {
        msgStatus = 'failed';
        errorTitle = 'WhatsApp Cloud API not connected';
        results.push({ phone: formattedPhone, status: 'failed', error: errorTitle });
      }

      const earlyStatus = await this.consumePendingWebhookStatus(
        metaMessageId,
        msgStatus,
        errorCode,
        errorTitle,
        errorDetails,
      );

      const saved = await this.prisma.message.create({
        data: {
          conversationId: conv.id,
          senderType: caller.role === 'TEAM_LEADER' ? 'team_leader' : 'agent',
          senderId: caller.userId,
          senderDisplayName: caller.fullName,
          contentType: storedContentType,
          contentText: previewText,
          mediaUrl: input.mediaUrl?.trim() || null,
          mediaType: input.mimeType ?? null,
          templateName: input.mode === 'template' ? input.templateName : null,
          messageId: metaMessageId,
          status: earlyStatus.status,
          interactivePayload: (storedInteractive as object) ?? undefined,
          errorCode: earlyStatus.errorCode,
          errorTitle: earlyStatus.errorTitle,
          errorDetails: earlyStatus.errorDetails,
        },
      });

      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: {
          lastMessageText: previewText.slice(0, 200),
          lastMessageAt: new Date(),
          unreadCount: 0,
        },
      });
      if (msgStatus !== 'failed') {
        await this.routing.activateFreeEntryWindowIfEligible(conv.id, caller.accountId);
      }

      this.realtime.emitToAccount(caller.accountId, 'message:new', {
        conversationId: conv.id,
        message: saved,
      });
    }

    const sentCount = results.filter((r) => r.status === 'sent').length;
    const failedCount = results.filter((r) => r.status === 'failed').length;
    return { sentCount, failedCount, results };
  }

  private buildMetaPayload(
    to: string,
    input: {
      contentType: string;
      contentText?: string;
      mediaUrl?: string;
      filename?: string;
      templateName?: string;
      templateLanguage?: string;
      templateParams?: string[];
      interactivePayload?: Record<string, unknown>;
      replyToMessageId?: string;
    },
    siteUrl: string,
    metaMediaId?: string,
  ): Record<string, unknown> {
    const resolvedMediaUrl =
      input.mediaUrl && input.mediaUrl.startsWith('/')
        ? `${siteUrl.replace(/\/$/, '')}${input.mediaUrl}`
        : input.mediaUrl;

    const base: Record<string, unknown> = {
      recipient_type: 'individual',
      to,
      ...(input.replyToMessageId ? { context: { message_id: input.replyToMessageId } } : {}),
    };

    if (input.contentType === 'text') {
      return { ...base, type: 'text', text: { preview_url: true, body: input.contentText ?? '' } };
    }
    if (['image', 'video', 'document', 'audio'].includes(input.contentType)) {
      const mediaObj: Record<string, unknown> = metaMediaId
        ? { id: metaMediaId }
        : { link: resolvedMediaUrl };
      if (input.contentText && input.contentType !== 'audio' && input.contentText !== input.filename) {
        mediaObj.caption = input.contentText;
      }
      if (input.filename && input.contentType === 'document') mediaObj.filename = input.filename;
      return { ...base, type: input.contentType, [input.contentType]: mediaObj };
    }
    if (input.contentType === 'template') {
      const components =
        input.templateParams && input.templateParams.length > 0
          ? [
              {
                type: 'body',
                parameters: input.templateParams.map((text) => ({ type: 'text', text })),
              },
            ]
          : undefined;
      return {
        ...base,
        type: 'template',
        template: {
          name: input.templateName,
          language: { code: input.templateLanguage || 'en_US' },
          ...(components ? { components } : {}),
        },
      };
    }
    return { ...base, type: 'interactive', interactive: input.interactivePayload };
  }

  async listTemplates(
    accountId: string,
    query?: { from?: string; to?: string; status?: string; search?: string },
    callerRole?: string,
  ) {
    const createdAt: { gte?: Date; lte?: Date } = {};
    if (query?.from) {
      const d = new Date(query.from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (query?.to) {
      const d = new Date(query.to);
      if (!Number.isNaN(d.getTime())) createdAt.lte = d;
    }
    const q = query?.search?.trim();
    const st = query?.status?.trim().toUpperCase();

    return this.prisma.messageTemplate.findMany({
      where: {
        accountId,
        ...(createdAt.gte || createdAt.lte ? { createdAt } : {}),
        ...(st && st !== 'ALL' ? { status: st } : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { bodyText: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      ...(callerRole === 'ADMIN'
        ? {
            include: {
              createdBy: {
                select: { id: true, fullName: true, role: true, username: true, email: true },
              },
            },
          }
        : {}),
      orderBy: { createdAt: 'desc' },
    });
  }

  async syncTemplates(caller: RequestUserContext) {
    const cfg = await this.prisma.whatsAppConfig.findUnique({ where: { accountId: caller.accountId } });
    if (!cfg || !cfg.wabaId) {
      throw new BadRequestException('WABA ID and Access Token are required to sync templates');
    }
    const res = await metaListTemplates(cfg.wabaId, decryptSecret(cfg.accessToken));
    for (const tpl of res.data ?? []) {
      const headerComp = tpl.components?.find((c) => c.type === 'HEADER') as
        | { format?: string; text?: string }
        | undefined;
      const bodyComp = tpl.components?.find((c) => c.type === 'BODY') as { text?: string } | undefined;
      const footerComp = tpl.components?.find((c) => c.type === 'FOOTER') as { text?: string } | undefined;
      const buttonsComp = tpl.components?.find((c) => c.type === 'BUTTONS') as
        | { buttons?: Array<Record<string, unknown>> }
        | undefined;
      const buttonsJson = Array.isArray(buttonsComp?.buttons) ? buttonsComp.buttons : [];

      await this.prisma.messageTemplate.upsert({
        where: {
          accountId_name_language: {
            accountId: caller.accountId,
            name: tpl.name,
            language: tpl.language,
          },
        },
        create: {
          accountId: caller.accountId,
          name: tpl.name,
          category: tpl.category,
          language: tpl.language,
          headerType: headerComp?.format || (headerComp?.text ? 'TEXT' : null),
          headerContent: headerComp?.text || null,
          bodyText: bodyComp?.text || '',
          footerText: footerComp?.text || null,
          buttons: buttonsJson as object[],
          status: tpl.status,
          metaTemplateId: tpl.id,
          qualityScore: tpl.quality_score?.score ?? null,
          rejectionReason: tpl.rejected_reason ?? null,
        },
        update: {
          status: tpl.status,
          metaTemplateId: tpl.id,
          headerType: headerComp?.format || (headerComp?.text ? 'TEXT' : null),
          headerContent: headerComp?.text || null,
          bodyText: bodyComp?.text || '',
          footerText: footerComp?.text || null,
          buttons: buttonsJson as object[],
          qualityScore: tpl.quality_score?.score ?? null,
          rejectionReason: tpl.rejected_reason ?? null,
        },
      });
    }
    this.realtime.emitToAccount(caller.accountId, 'templates:updated', {});
    return this.listTemplates(caller.accountId, undefined, caller.role);
  }

  async submitTemplate(
    caller: RequestUserContext,
    input: {
      name: string;
      category: string;
      language: string;
      headerType?: 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO';
      headerText?: string;
      headerMediaUrl?: string;
      headerFilename?: string;
      headerMimeType?: string;
      bodyText: string;
      footerText?: string;
      exampleValues?: string[];
      buttons?: Array<{
        type: 'URL' | 'QUICK_REPLY' | 'PHONE_NUMBER';
        text: string;
        url?: string;
        phoneNumber?: string;
      }>;
    },
  ) {
    const cleanName = (input.name || '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
      .replace(/[^a-z0-9_]/g, '');
    if (!cleanName) {
      throw new BadRequestException(
        'Template name is required (lowercase letters, numbers, and underscores only, e.g. order_offer_2026).',
      );
    }
    const cleanBody = (input.bodyText || '').trim();
    if (!cleanBody) {
      throw new BadRequestException('Template body text is required');
    }

    const cfg = await this.prisma.whatsAppConfig.findUnique({
      where: { accountId: caller.accountId },
    });
    const dryRun = process.env.WHATSAPP_TEMPLATES_DRY_RUN === 'true';

    const resolvedHeaderType =
      input.headerType && input.headerType !== 'NONE'
        ? input.headerType
        : input.headerText?.trim()
          ? 'TEXT'
          : null;

    const normalizedButtons = (input.buttons ?? [])
      .filter((b) => b.text?.trim())
      .slice(0, 3)
      .map((b) => {
        if (b.type === 'URL') {
          const rawUrl = (b.url || '').trim();
          const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
          return { type: 'URL', text: b.text.trim().slice(0, 25), url };
        }
        if (b.type === 'PHONE_NUMBER') {
          return {
            type: 'PHONE_NUMBER',
            text: b.text.trim().slice(0, 25),
            phone_number: (b.phoneNumber || '').trim(),
          };
        }
        return { type: 'QUICK_REPLY', text: b.text.trim().slice(0, 25) };
      });

    let status = 'PENDING';
    let metaTemplateId = `dry-run-${randomUUID()}`;
    let headerHandle: string | null = null;

    if (!dryRun) {
      if (!cfg?.wabaId || !cfg?.accessToken) {
        throw new BadRequestException(
          'WhatsApp Business Account (WABA ID) and Access Token must be connected in Settings before submitting templates to Meta.',
        );
      }
      const decryptedToken = decryptSecret(cfg.accessToken);
      const components: Array<Record<string, unknown>> = [];

      if (resolvedHeaderType === 'TEXT' && input.headerText?.trim()) {
        components.push({
          type: 'HEADER',
          format: 'TEXT',
          text: input.headerText.trim(),
        });
      } else if (
        resolvedHeaderType &&
        ['IMAGE', 'DOCUMENT', 'VIDEO'].includes(resolvedHeaderType)
      ) {
        const appId = cfg.metaAppId || process.env.META_APP_ID;
        if (!appId) {
          throw new BadRequestException(
            'Meta App ID is required in Meta API & Settings to upload a Media Header (Image/PDF/Video) sample for Meta Template approval.',
          );
        }
        let mediaBuf: Buffer | null = null;
        let mime = input.headerMimeType?.split(';')[0].trim() || '';
        let fname = input.headerFilename || 'header_sample';

        const url = input.headerMediaUrl?.trim() || '';
        if (url.startsWith('/api/uploads/')) {
          const rel = url.replace(/^\/api\/uploads\//, '').replace(/\.\./g, '');
          const uploadsRoot = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads');
          const diskPath = join(uploadsRoot, rel);
          mediaBuf = await readFile(diskPath);
          if (!mime) mime = this.mimeFromExt(extname(diskPath));
        } else if (url.startsWith('http://') || url.startsWith('https://')) {
          let parsedUrl: URL;
          try {
            parsedUrl = await assertSafeOutboundUrl(url, { allowLocalInDev: true });
          } catch {
            throw new BadRequestException('Unsafe or disallowed header media URL');
          }
          const fetched = await fetch(parsedUrl.toString(), {
            signal: AbortSignal.timeout(15_000),
          });
          if (!fetched.ok) {
            throw new BadRequestException(`Could not fetch header media URL (HTTP ${fetched.status})`);
          }
          const contentLen = Number(fetched.headers.get('content-length') || '0');
          if (contentLen > 25 * 1024 * 1024) {
            throw new BadRequestException('Header media URL exceeds 25 MB limit');
          }
          mediaBuf = Buffer.from(await fetched.arrayBuffer());
          if (mediaBuf.byteLength > 25 * 1024 * 1024) {
            throw new BadRequestException('Header media exceeds 25 MB limit');
          }
          if (!mime) mime = fetched.headers.get('content-type')?.split(';')[0] || '';
        } else {
          throw new BadRequestException(
            `Please upload a file from desktop or provide a public URL for the ${resolvedHeaderType} header.`,
          );
        }

        if (!mime) {
          mime =
            resolvedHeaderType === 'IMAGE'
              ? 'image/jpeg'
              : resolvedHeaderType === 'VIDEO'
                ? 'video/mp4'
                : 'application/pdf';
        }
        headerHandle = await metaUploadResumableHandle({
          appId,
          accessToken: decryptedToken,
          buffer: mediaBuf,
          filename: fname,
          mimeType: mime,
        });
        components.push({
          type: 'HEADER',
          format: resolvedHeaderType,
          example: { header_handle: [headerHandle] },
        });
      }

      // Extract {{1}}, {{2}} placeholders — Meta requires example.body_text whenever variables exist
      const matches = Array.from(cleanBody.matchAll(/\{\{(\d+)\}\}/g)).map((m) => Number(m[1]));
      const maxVar = matches.length > 0 ? Math.max(...matches) : 0;
      const bodyComponent: Record<string, unknown> = {
        type: 'BODY',
        text: cleanBody,
      };
      if (maxVar > 0) {
        const samples = Array.from({ length: maxVar }, (_, i) => {
          const supplied = input.exampleValues?.[i]?.trim();
          return supplied || `Sample_${i + 1}`;
        });
        bodyComponent.example = { body_text: [samples] };
      }
      components.push(bodyComponent);

      if (input.footerText?.trim()) {
        components.push({ type: 'FOOTER', text: input.footerText.trim() });
      }
      if (normalizedButtons.length > 0) {
        components.push({ type: 'BUTTONS', buttons: normalizedButtons });
      }

      const created = await metaCreateTemplate(cfg.wabaId, decryptedToken, {
        name: cleanName,
        category: (input.category || 'MARKETING').toUpperCase(),
        language: (input.language || 'en_US').trim(),
        components,
      });
      metaTemplateId = created.id;
      status = created.status ?? 'PENDING';
    } else {
      status = 'APPROVED';
    }

    const saved = await this.prisma.messageTemplate.upsert({
      where: {
        accountId_name_language: {
          accountId: caller.accountId,
          name: cleanName,
          language: (input.language || 'en_US').trim(),
        },
      },
      create: {
        accountId: caller.accountId,
        createdByUserId: caller.userId,
        name: cleanName,
        category: (input.category || 'MARKETING').toUpperCase(),
        language: (input.language || 'en_US').trim(),
        headerType: resolvedHeaderType,
        headerContent: input.headerText?.trim() || null,
        headerHandle,
        headerMediaUrl: input.headerMediaUrl?.trim() || null,
        bodyText: cleanBody,
        footerText: input.footerText?.trim() || null,
        buttons: normalizedButtons as object[],
        sampleValues: input.exampleValues ?? [],
        status,
        metaTemplateId,
        rejectionReason: null,
        lastSubmittedAt: new Date(),
      },
      update: {
        category: (input.category || 'MARKETING').toUpperCase(),
        headerType: resolvedHeaderType,
        headerContent: input.headerText?.trim() || null,
        headerHandle,
        headerMediaUrl: input.headerMediaUrl?.trim() || null,
        bodyText: cleanBody,
        footerText: input.footerText?.trim() || null,
        buttons: normalizedButtons as object[],
        sampleValues: input.exampleValues ?? [],
        status,
        metaTemplateId,
        rejectionReason: null,
        lastSubmittedAt: new Date(),
      },
    });

    this.realtime.emitToAccount(caller.accountId, 'templates:updated', {
      id: saved.id,
      name: saved.name,
      status: saved.status,
    });
    return saved;
  }

  private extFromMime(contentType: string, originalFilename?: string): string {
    const fromName = originalFilename ? extname(originalFilename).toLowerCase() : '';
    if (fromName && fromName.length <= 8) return fromName;
    const base = contentType.split(';')[0].trim().toLowerCase();
    const map: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'video/mp4': '.mp4',
      'video/3gpp': '.3gp',
      'video/quicktime': '.mov',
      'audio/ogg': '.ogg',
      'audio/opus': '.opus',
      'audio/mpeg': '.mp3',
      'audio/mp4': '.m4a',
      'audio/aac': '.aac',
      'audio/amr': '.amr',
      'audio/wav': '.wav',
      'audio/webm': '.webm',
      'application/pdf': '.pdf',
      'text/plain': '.txt',
      'text/csv': '.csv',
      'application/json': '.json',
      'application/zip': '.zip',
      'application/msword': '.doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
      'application/vnd.ms-excel': '.xls',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
      'application/vnd.ms-powerpoint': '.ppt',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    };
    if (map[base]) return map[base];
    const sub = base.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
    return `.${sub.slice(0, 6) || 'bin'}`;
  }

  private mimeFromExt(ext: string): string {
    const clean = ext.toLowerCase();
    const map: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.mp4': 'video/mp4',
      '.3gp': 'video/3gpp',
      '.mov': 'video/quicktime',
      '.ogg': 'audio/ogg',
      '.opus': 'audio/ogg',
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.aac': 'audio/aac',
      '.amr': 'audio/amr',
      '.wav': 'audio/wav',
      '.webm': 'audio/webm',
      '.pdf': 'application/pdf',
      '.txt': 'text/plain',
      '.csv': 'text/csv',
      '.json': 'application/json',
      '.zip': 'application/zip',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xls': 'application/vnd.ms-excel',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.ppt': 'application/vnd.ms-powerpoint',
      '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    return map[clean] || 'application/octet-stream';
  }

  async streamMedia(accountId: string, mediaId: string) {
    const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '');
    const cacheDir = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads', 'chat-media');
    try {
      const files = await readdir(cacheDir);
      const hit = files.find((f) => f.startsWith(`${safeId}.`));
      if (hit) {
        const buffer = await readFile(join(cacheDir, hit));
        return { buffer, contentType: this.mimeFromExt(extname(hit)) };
      }
    } catch {
      // cache dir may not exist yet
    }

    const cfg = await this.prisma.whatsAppConfig.findUnique({ where: { accountId } });
    if (!cfg || !cfg.accessToken) throw new NotFoundException('WhatsApp not configured');
    const token = decryptSecret(cfg.accessToken);
    try {
      const url = await metaFetchMediaUrl(safeId, token);
      const downloaded = await metaDownloadMedia(url, token);
      try {
        await mkdir(cacheDir, { recursive: true });
        const ext = this.extFromMime(downloaded.contentType);
        await writeFile(join(cacheDir, `${safeId}${ext}`), downloaded.buffer);
      } catch {
        // non-fatal disk cache failure
      }
      return downloaded;
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : 'Unable to fetch WhatsApp media');
    }
  }

  private async tryMirrorMedia(
    mediaId: string,
    accessToken: string,
    originalFilename?: string,
  ): Promise<string | null> {
    try {
      const url = await metaFetchMediaUrl(mediaId, accessToken);
      const { buffer, contentType } = await metaDownloadMedia(url, accessToken);
      const ext = this.extFromMime(contentType, originalFilename);
      const dir = join(process.cwd(), process.env.MEDIA_STORAGE_DIR || 'uploads', 'chat-media');
      await mkdir(dir, { recursive: true });
      const filename = `${mediaId}${ext}`;
      await writeFile(join(dir, filename), buffer);
      return `/api/uploads/chat-media/${filename}`;
    } catch {
      return null;
    }
  }

  private async consumePendingWebhookStatus(
    metaMessageId: string,
    fallbackStatus: 'sent' | 'failed',
    errorCode: number | null,
    errorTitle: string | null,
    errorDetails: string | null,
  ) {
    if (!metaMessageId || fallbackStatus === 'failed') {
      return { status: fallbackStatus, errorCode, errorTitle, errorDetails };
    }
    const early = await this.prisma.pendingMessageStatus
      .findUnique({ where: { metaMessageId } })
      .catch(() => null);
    if (!early) {
      return { status: fallbackStatus, errorCode, errorTitle, errorDetails };
    }
    await this.prisma.pendingMessageStatus
      .delete({ where: { metaMessageId } })
      .catch(() => undefined);
    return {
      status: early.status || fallbackStatus,
      errorCode: early.errorCode ?? errorCode,
      errorTitle: early.errorTitle ?? errorTitle,
      errorDetails: early.errorDetails ?? errorDetails,
    };
  }

  private async handleStatusWebhook(st: {
    id: string;
    status: string;
    errors?: Array<{ code?: number; title?: string; error_data?: { details?: string } }>;
  }) {
    const err0 = st.errors?.[0];
    const now = new Date();
    const statusRank: Record<string, number> = {
      sending: 0,
      pending: 0,
      sent: 1,
      delivered: 2,
      read: 3,
    };
    const incomingRank = statusRank[st.status];

    const existingMsg = await this.prisma.message.findUnique({
      where: { messageId: st.id },
      select: {
        id: true,
        status: true,
        conversationId: true,
        conversation: { select: { accountId: true } },
      },
    });

    if (existingMsg) {
      const currentRank = statusRank[existingMsg.status] ?? -1;
      const shouldUpdate =
        st.status === 'failed'
          ? existingMsg.status !== 'read'
          : incomingRank === undefined || incomingRank > currentRank || existingMsg.status === 'failed';

      if (shouldUpdate) {
        await this.prisma.message.update({
          where: { id: existingMsg.id },
          data: {
            status: st.status,
            ...(err0
              ? {
                  errorCode: err0.code ?? null,
                  errorTitle: err0.title ?? null,
                  errorDetails: err0.error_data?.details ?? null,
                }
              : {}),
          },
        });
        this.realtime.emitToAccount(existingMsg.conversation.accountId, 'message:status', {
          conversationId: existingMsg.conversationId,
          id: existingMsg.id,
          messageId: st.id,
          status: st.status,
          errorTitle: err0?.title ?? null,
        });
      }
    } else {
      await this.prisma.pendingMessageStatus.upsert({
        where: { metaMessageId: st.id },
        create: {
          metaMessageId: st.id,
          status: st.status,
          errorCode: err0?.code ?? null,
          errorTitle: err0?.title ?? null,
          errorDetails: err0?.error_data?.details ?? null,
        },
        update: { status: st.status },
      });
    }

    // Mirror onto BroadcastRecipient and refresh parent Broadcast aggregate counters
    const matchedRecipient = await this.prisma.broadcastRecipient.findUnique({
      where: { whatsappMessageId: st.id },
      select: {
        id: true,
        status: true,
        sentAt: true,
        deliveredAt: true,
        readAt: true,
        broadcastId: true,
        broadcast: { select: { accountId: true } },
      },
    });
    if (matchedRecipient) {
      const prevRank = statusRank[matchedRecipient.status] ?? -1;
      const canAdvance =
        st.status === 'failed'
          ? matchedRecipient.status !== 'read'
          : incomingRank === undefined || incomingRank > prevRank || matchedRecipient.status === 'failed';

      if (canAdvance) {
        const errDetail = [err0?.title, err0?.error_data?.details].filter(Boolean).join(' — ');
        await this.prisma.broadcastRecipient.update({
          where: { id: matchedRecipient.id },
          data: {
            status: st.status,
            ...((st.status === 'sent' || st.status === 'delivered' || st.status === 'read') &&
            !matchedRecipient.sentAt
              ? { sentAt: now }
              : {}),
            ...((st.status === 'delivered' || st.status === 'read') && !matchedRecipient.deliveredAt
              ? { deliveredAt: now }
              : {}),
            ...(st.status === 'read' && !matchedRecipient.readAt ? { readAt: now } : {}),
            ...(err0 ? { errorMessage: errDetail || 'Delivery failed' } : {}),
          },
        });
      }
      const [sentC, deliveredC, readC, failedC] = await Promise.all([
        this.prisma.broadcastRecipient.count({
          where: {
            broadcastId: matchedRecipient.broadcastId,
            status: { in: ['sent', 'delivered', 'read'] },
          },
        }),
        this.prisma.broadcastRecipient.count({
          where: {
            broadcastId: matchedRecipient.broadcastId,
            status: { in: ['delivered', 'read'] },
          },
        }),
        this.prisma.broadcastRecipient.count({
          where: { broadcastId: matchedRecipient.broadcastId, status: 'read' },
        }),
        this.prisma.broadcastRecipient.count({
          where: { broadcastId: matchedRecipient.broadcastId, status: 'failed' },
        }),
      ]);
      await this.prisma.broadcast.update({
        where: { id: matchedRecipient.broadcastId },
        data: {
          sentCount: sentC,
          deliveredCount: deliveredC,
          readCount: readC,
          failedCount: failedC,
        },
      });
      this.realtime.emitToAccount(matchedRecipient.broadcast.accountId, 'broadcast:updated', {
        broadcastId: matchedRecipient.broadcastId,
      });
    }
  }

  private async handleTemplateStatusWebhook(value: Record<string, unknown>) {
    const name = typeof value.message_template_name === 'string' ? value.message_template_name : '';
    const lang = typeof value.message_template_language === 'string' ? value.message_template_language : '';
    const event = typeof value.event === 'string' ? value.event : '';
    if (!name || !event) return;

    const affected = await this.prisma.messageTemplate.findMany({
      where: { name, ...(lang ? { language: lang } : {}) },
      select: { id: true, accountId: true },
    });
    if (affected.length === 0) return;

    await this.prisma.messageTemplate.updateMany({
      where: { id: { in: affected.map((t) => t.id) } },
      data: {
        status: event,
        rejectionReason: typeof value.reason === 'string' ? value.reason : null,
      },
    });

    const accounts = Array.from(new Set(affected.map((a) => a.accountId)));
    for (const accountId of accounts) {
      this.realtime.emitToAccount(accountId, 'templates:updated', { name, status: event });
    }
  }
}
