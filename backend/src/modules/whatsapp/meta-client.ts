import { createHmac, timingSafeEqual } from 'node:crypto';

const META_API_VERSION = 'v21.0';
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`;

export class MetaApiError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly fbtraceId?: string,
    readonly details?: string,
  ) {
    super(message);
    this.name = 'MetaApiError';
  }
}

export function verifyMetaSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  extraSecrets: string[] = [],
): boolean {
  const envSecrets = (process.env.META_APP_SECRET?.trim() ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const secrets = Array.from(new Set([...envSecrets, ...extraSecrets.filter(Boolean)]));

  if (secrets.length === 0) {
    // Only allow unsigned webhook if explicitly in local dev test mode
    return process.env.NODE_ENV !== 'production' && process.env.ALLOW_UNSIGNED_WEBHOOK_DEV === 'true';
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const providedHex = signatureHeader.slice(7).trim();
  const providedBuf = Buffer.from(providedHex, 'hex');

  for (const secret of secrets) {
    const expected = createHmac('sha256', secret).update(rawBody).digest();
    if (expected.length === providedBuf.length && timingSafeEqual(expected, providedBuf)) {
      return true;
    }
  }
  return false;
}

export function normalizePhoneDigits(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

async function metaFetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body && typeof init.body === 'string'
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(init?.headers ?? {}),
    },
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: {
      message?: string;
      error_user_title?: string;
      error_user_msg?: string;
      code?: number;
      fbtrace_id?: string;
      error_data?: { details?: string };
    };
  } & T;

  if (!res.ok) {
    const detailed = [
      json.error?.error_user_msg || json.error?.message || `Meta API HTTP ${res.status}`,
      json.error?.error_data?.details,
    ]
      .filter(Boolean)
      .join(' — ');
    throw new MetaApiError(
      detailed,
      json.error?.code,
      json.error?.fbtrace_id,
      json.error?.error_data?.details,
    );
  }
  return json;
}

export async function metaSendPayload(opts: {
  phoneNumberId: string;
  accessToken: string;
  payload: Record<string, unknown>;
}): Promise<{ messageId: string }> {
  const data = await metaFetch<{ messages?: Array<{ id: string }> }>(
    `${META_API_BASE}/${encodeURIComponent(opts.phoneNumberId)}/messages`,
    opts.accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ messaging_product: 'whatsapp', ...opts.payload }),
    },
  );
  return { messageId: data.messages?.[0]?.id ?? '' };
}

export async function metaMarkMessageRead(opts: {
  phoneNumberId: string;
  accessToken: string;
  messageId: string;
  typing?: boolean;
}): Promise<void> {
  await metaFetch(`${META_API_BASE}/${encodeURIComponent(opts.phoneNumberId)}/messages`, opts.accessToken, {
    method: 'POST',
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: opts.messageId,
      ...(opts.typing ? { typing_indicator: { type: 'text' } } : {}),
    }),
  });
}

export async function metaGetPhoneHealth(opts: { phoneNumberId: string; accessToken: string }) {
  return metaFetch<{
    id: string;
    display_phone_number?: string;
    verified_name?: string;
    quality_rating?: string;
    whatsapp_business_manager_messaging_limit?: string;
  }>(
    `${META_API_BASE}/${encodeURIComponent(opts.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,whatsapp_business_manager_messaging_limit`,
    opts.accessToken,
  );
}

export async function metaRegisterAndSubscribe(opts: {
  phoneNumberId: string;
  wabaId?: string | null;
  accessToken: string;
  pin?: string;
}): Promise<{ registered: boolean; subscribed: boolean; warning: string | null }> {
  let registered = false;
  let subscribed = false;
  const warnings: string[] = [];

  try {
    await metaFetch(`${META_API_BASE}/${encodeURIComponent(opts.phoneNumberId)}/register`, opts.accessToken, {
      method: 'POST',
      body: JSON.stringify({ messaging_product: 'whatsapp', pin: opts.pin || '000000' }),
    });
    registered = true;
  } catch (err) {
    warnings.push(err instanceof Error ? err.message : 'Phone register skipped (may already be connected with existing 2FA PIN)');
  }

  if (opts.wabaId) {
    try {
      await metaFetch(
        `${META_API_BASE}/${encodeURIComponent(opts.wabaId)}/subscribed_apps`,
        opts.accessToken,
        { method: 'POST' },
      );
      subscribed = true;
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : 'WABA webhook subscription failed');
    }
  }

  if (!registered && !subscribed && warnings.length > 0) {
    throw new Error(warnings.join(' | '));
  }

  return {
    registered,
    subscribed,
    warning: warnings.length > 0 ? warnings.join(' | ') : null,
  };
}

export async function metaFetchMediaUrl(mediaId: string, accessToken: string): Promise<string> {
  const data = await metaFetch<{ url: string }>(
    `${META_API_BASE}/${encodeURIComponent(mediaId)}`,
    accessToken,
  );
  return data.url;
}

export async function metaDownloadMedia(
  mediaUrl: string,
  accessToken: string,
): Promise<{ buffer: Buffer; contentType: string }> {
  const res = await fetch(mediaUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to download media (${res.status})`);
  }
  const ab = await res.arrayBuffer();
  return {
    buffer: Buffer.from(ab),
    contentType: res.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function metaUploadMedia(opts: {
  phoneNumberId: string;
  accessToken: string;
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<string> {
  const cleanMime = opts.mimeType.split(';')[0].trim() || 'application/octet-stream';
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('file', new Blob([new Uint8Array(opts.buffer)], { type: cleanMime }), opts.filename);

  const res = await fetch(`${META_API_BASE}/${encodeURIComponent(opts.phoneNumberId)}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.accessToken}` },
    body: form,
  });

  const json = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string; code?: number; fbtrace_id?: string; error_data?: { details?: string } };
  };

  if (!res.ok || !json.id) {
    throw new MetaApiError(
      json.error?.message || `Meta media upload failed (${res.status})`,
      json.error?.code,
      json.error?.fbtrace_id,
      json.error?.error_data?.details,
    );
  }
  return json.id;
}

export async function metaUploadResumableHandle(opts: {
  appId: string;
  accessToken: string;
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<string> {
  const cleanMime = opts.mimeType.split(';')[0].trim() || 'application/octet-stream';
  const sessionUrl = `${META_API_BASE}/${encodeURIComponent(opts.appId)}/uploads?file_name=${encodeURIComponent(opts.filename)}&file_length=${opts.buffer.byteLength}&file_type=${encodeURIComponent(cleanMime)}`;
  const session = await metaFetch<{ id?: string }>(sessionUrl, opts.accessToken, {
    method: 'POST',
  });
  if (!session.id) {
    throw new MetaApiError('Meta resumable upload session failed to return session id');
  }

  const uploadRes = await fetch(`${META_API_BASE}/${encodeURIComponent(session.id)}`, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${opts.accessToken}`,
      file_offset: '0',
      'Content-Type': cleanMime,
    },
    body: new Uint8Array(opts.buffer),
  });
  const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
    h?: string;
    error?: { message?: string };
  };
  if (!uploadRes.ok || !uploadJson.h) {
    throw new MetaApiError(uploadJson.error?.message || 'Meta resumable media upload failed');
  }
  return uploadJson.h;
}

export async function metaListTemplates(wabaId: string, accessToken: string) {
  return metaFetch<{
    data: Array<{
      id: string;
      name: string;
      category: string;
      language: string;
      status: string;
      quality_score?: { score?: string };
      rejected_reason?: string;
      components?: Array<Record<string, unknown>>;
    }>;
  }>(`${META_API_BASE}/${encodeURIComponent(wabaId)}/message_templates?limit=100`, accessToken);
}

export async function metaCreateTemplate(
  wabaId: string,
  accessToken: string,
  body: Record<string, unknown>,
) {
  return metaFetch<{ id: string; status?: string }>(
    `${META_API_BASE}/${encodeURIComponent(wabaId)}/message_templates`,
    accessToken,
    { method: 'POST', body: JSON.stringify(body) },
  );
}

export interface DiscoveredWhatsAppPhone {
  wabaId: string;
  wabaName: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
}

export async function metaExchangeCodeForToken(opts: {
  appId: string;
  appSecret: string;
  redirectUri: string;
  code: string;
}): Promise<string> {
  const params = new URLSearchParams({
    client_id: opts.appId,
    client_secret: opts.appSecret,
    redirect_uri: opts.redirectUri,
    code: opts.code,
  });
  const res = await fetch(`${META_API_BASE}/oauth/access_token?${params.toString()}`);
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.access_token) {
    throw new MetaApiError(json.error?.message || 'Facebook OAuth token exchange failed');
  }

  // Upgrade short-lived token to 60-day long-lived token when possible
  try {
    const llParams = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: opts.appId,
      client_secret: opts.appSecret,
      fb_exchange_token: json.access_token,
    });
    const llRes = await fetch(`${META_API_BASE}/oauth/access_token?${llParams.toString()}`);
    const llJson = (await llRes.json().catch(() => ({}))) as { access_token?: string };
    if (llRes.ok && llJson.access_token) {
      return llJson.access_token;
    }
  } catch {
    // keep initial token
  }
  return json.access_token;
}

export async function metaDiscoverWhatsAppPhones(opts: {
  accessToken: string;
  appId: string;
  appSecret: string;
}): Promise<DiscoveredWhatsAppPhone[]> {
  const wabaMap = new Map<string, string>();

  // 1. Inspect granted granular scopes via debug_token (catches WABAs selected in Embedded Signup / Facebook dialog)
  try {
    const appToken = `${opts.appId}|${opts.appSecret}`;
    const dbg = await metaFetch<{
      data?: {
        granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
      };
    }>(
      `${META_API_BASE}/debug_token?input_token=${encodeURIComponent(opts.accessToken)}&access_token=${encodeURIComponent(appToken)}`,
      opts.accessToken,
    );
    for (const gs of dbg.data?.granular_scopes ?? []) {
      if (
        gs.scope === 'whatsapp_business_management' ||
        gs.scope === 'whatsapp_business_messaging'
      ) {
        for (const id of gs.target_ids ?? []) {
          if (id && !wabaMap.has(id)) wabaMap.set(id, `WABA ${id}`);
        }
      }
    }
  } catch {
    // continue with /me/businesses discovery
  }

  // 2. Query /me/businesses -> owned & client WABAs
  try {
    const bizRes = await metaFetch<{ data?: Array<{ id: string; name?: string }> }>(
      `${META_API_BASE}/me/businesses?fields=id,name`,
      opts.accessToken,
    );
    for (const biz of bizRes.data ?? []) {
      for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
        try {
          const wabas = await metaFetch<{ data?: Array<{ id: string; name?: string }> }>(
            `${META_API_BASE}/${encodeURIComponent(biz.id)}/${edge}?fields=id,name`,
            opts.accessToken,
          );
          for (const w of wabas.data ?? []) {
            wabaMap.set(w.id, w.name || biz.name || `WABA ${w.id}`);
          }
        } catch {
          // ignore edge if not accessible
        }
      }
    }
  } catch {
    // ignore if business_management wasn't needed
  }

  // 3. Fetch phone numbers under every discovered WABA
  const phones: DiscoveredWhatsAppPhone[] = [];
  for (const [wabaId, wabaName] of wabaMap.entries()) {
    try {
      const pRes = await metaFetch<{
        data?: Array<{
          id: string;
          display_phone_number?: string;
          verified_name?: string;
        }>;
      }>(
        `${META_API_BASE}/${encodeURIComponent(wabaId)}/phone_numbers?fields=id,display_phone_number,verified_name`,
        opts.accessToken,
      );
      for (const p of pRes.data ?? []) {
        phones.push({
          wabaId,
          wabaName,
          phoneNumberId: p.id,
          displayPhoneNumber: p.display_phone_number || p.id,
          verifiedName: p.verified_name || wabaName,
        });
      }
    } catch {
      // skip inaccessible WABA
    }
  }

  return phones;
}
