'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Palette,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Tag as TagIcon,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { AppearanceCard } from '@/components/appearance-card';
import { NotificationToneCard } from '@/components/notification-tone-card';
import {
  WhatsAppMobilePreview,
  type PreviewButtonItem,
  type PreviewMediaType,
} from '@/components/whatsapp-mobile-preview';
import {
  InteractiveButtonsBuilder,
  MediaAttachmentPicker,
} from '@/components/interactive-buttons-builder';
import { toast } from 'sonner';

interface WaConfigData {
  metaAppId?: string | null;
  hasMetaAppSecret?: boolean;
  metaConfigId?: string | null;
  phoneNumberId?: string | null;
  wabaId?: string | null;
  displayPhoneNumber?: string | null;
  verifiedName?: string | null;
  verifyToken?: string | null;
  status?: string;
  registeredAt?: string | null;
  subscribedAppsAt?: string | null;
  lastRegistrationError?: string | null;
}

interface DiscoveredPhone {
  wabaId: string;
  wabaName: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
}

function SettingsInner() {
  const { user } = useAuthSession();
  const searchParams = useSearchParams();
  const router = useRouter();

  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'whatsapp' | 'templates' | 'api' | 'appearance'>(
    initialTab === 'templates' || initialTab === 'api' || initialTab === 'appearance'
      ? initialTab
      : 'whatsapp',
  );

  // Meta App OAuth credentials (one-time)
  const [metaAppId, setMetaAppId] = useState('');
  const [metaAppSecret, setMetaAppSecret] = useState('');
  const [hasMetaAppSecret, setHasMetaAppSecret] = useState(false);
  const [metaConfigId, setMetaConfigId] = useState('');
  const [connectingFacebook, setConnectingFacebook] = useState(false);

  // Multi-phone OAuth picker
  const [selectionToken, setSelectionToken] = useState<string | null>(null);
  const [discoveredPhones, setDiscoveredPhones] = useState<DiscoveredPhone[]>([]);

  // WhatsApp manual/connected state
  const [waStatus, setWaStatus] = useState('disconnected');
  const [displayPhone, setDisplayPhone] = useState<string | null>(null);
  const [verifiedName, setVerifiedName] = useState<string | null>(null);
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [verifyToken, setVerifyToken] = useState('meadowkart_verify_token');
  const [health, setHealth] = useState<{
    state: string;
    displayPhoneNumber: string | null;
    quality: string;
  } | null>(null);

  const [templates, setTemplates] = useState<
    Array<{
      id: string;
      name: string;
      status: string;
      category: string;
      language: string;
      bodyText: string;
      footerText?: string | null;
      headerContent?: string | null;
      headerType?: string | null;
      headerMediaUrl?: string | null;
      buttons?: Array<{ type?: string; text?: string; url?: string; phone_number?: string }> | null;
    }>
  >([]);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<'MARKETING' | 'UTILITY' | 'AUTHENTICATION'>('MARKETING');
  const [tplLanguage, setTplLanguage] = useState('en_US');
  const [tplHeader, setTplHeader] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [tplFooter, setTplFooter] = useState('');
  const [tplMediaType, setTplMediaType] = useState<PreviewMediaType>('none');
  const [tplMediaUrl, setTplMediaUrl] = useState('');
  const [tplMediaFilename, setTplMediaFilename] = useState('');
  const [tplMediaMime, setTplMediaMime] = useState('');
  const [tplButtons, setTplButtons] = useState<PreviewButtonItem[]>([]);

  const [apiKeys, setApiKeys] = useState<
    Array<{ id: string; name: string; keyPrefix: string; revokedAt: string | null }>
  >([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKeyRaw, setCreatedKeyRaw] = useState('');

  const load = useCallback(async () => {
    try {
      const [cfg, h, tpls] = await Promise.all([
        apiFetch<WaConfigData | null>('/api/whatsapp/config').catch(() => null),
        apiFetch<{ state: string; displayPhoneNumber: string | null; quality: string }>(
          '/api/whatsapp/health',
        ).catch(() => null),
        apiFetch<
          Array<{ id: string; name: string; status: string; category: string; language: string; bodyText: string }>
        >('/api/whatsapp/templates').catch(() => []),
      ]);
      if (cfg) {
        if (cfg.metaAppId) setMetaAppId(cfg.metaAppId);
        setHasMetaAppSecret(Boolean(cfg.hasMetaAppSecret));
        if (cfg.metaConfigId) setMetaConfigId(cfg.metaConfigId);
        if (cfg.phoneNumberId) setPhoneNumberId(cfg.phoneNumberId);
        if (cfg.wabaId) setWabaId(cfg.wabaId);
        if (cfg.verifyToken) setVerifyToken(cfg.verifyToken);
        if (cfg.status) setWaStatus(cfg.status);
        setDisplayPhone(cfg.displayPhoneNumber ?? null);
        setVerifiedName(cfg.verifiedName ?? null);
      }
      if (h) setHealth(h);
      setTemplates(tpls);
      if (user?.role === 'ADMIN') {
        const keys = await apiFetch<
          Array<{ id: string; name: string; keyPrefix: string; revokedAt: string | null }>
        >('/api/account/api-keys').catch(() => []);
        setApiKeys(keys);
      }
    } catch {
      // ignore
    }
  }, [user?.role]);

  useEffect(() => {
    void load();
  }, [load]);

  // Handle OAuth return params
  useEffect(() => {
    const oauthState = searchParams.get('oauth');
    const oauthErr = searchParams.get('oauth_error');
    const sel = searchParams.get('selection');
    const connectedPhone = searchParams.get('phone');

    if (oauthState === 'connected') {
      toast.success(
        connectedPhone
          ? `WhatsApp (${connectedPhone}) automatically connected via Facebook!`
          : 'WhatsApp connected automatically via Facebook!',
      );
      router.replace('/settings?tab=whatsapp');
      void load();
    } else if (oauthErr) {
      toast.error(oauthErr);
      router.replace('/settings?tab=whatsapp');
    } else if (oauthState === 'select' && sel) {
      setSelectionToken(sel);
      void apiFetch<{ phones: DiscoveredPhone[] }>(
        `/api/whatsapp/oauth/selection?token=${encodeURIComponent(sel)}`,
      )
        .then((res) => setDiscoveredPhones(res.phones))
        .catch(() => toast.error('Could not load discovered WhatsApp numbers'));
    }
  }, [searchParams, router, load]);

  const handleSaveMetaApp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/whatsapp/meta-app', {
        method: 'PUT',
        body: JSON.stringify({
          metaAppId,
          metaAppSecret: metaAppSecret || undefined,
          metaConfigId: metaConfigId || undefined,
        }),
      });
      toast.success('Meta App credentials saved');
      setMetaAppSecret('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save Meta App');
    }
  };

  const handleConnectWithFacebook = async () => {
    setConnectingFacebook(true);
    try {
      const { url } = await apiFetch<{ url: string }>('/api/whatsapp/oauth/url');
      // Redirect browser directly to Facebook Allow/Accept dialog
      window.location.href = url;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to start Facebook login');
      setConnectingFacebook(false);
    }
  };

  const handleSelectOAuthPhone = async (chosenPhoneNumberId: string) => {
    if (!selectionToken) return;
    try {
      await apiFetch('/api/whatsapp/oauth/select', {
        method: 'POST',
        body: JSON.stringify({ selectionToken, phoneNumberId: chosenPhoneNumberId }),
      });
      toast.success('WhatsApp Business number connected & subscribed!');
      setSelectionToken(null);
      setDiscoveredPhones([]);
      router.replace('/settings?tab=whatsapp');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to bind number');
    }
  };

  const handleSaveWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/whatsapp/config', {
        method: 'PUT',
        body: JSON.stringify({
          phoneNumberId,
          wabaId,
          accessToken: accessToken || undefined,
          verifyToken,
        }),
      });
      toast.success('WhatsApp configuration saved securely');
      setAccessToken('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const handleVerifyMeta = async () => {
    try {
      await apiFetch('/api/whatsapp/config/verify-registration', { method: 'POST' });
      toast.success('Meta registration & webhook subscription verified!');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleSubmitTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<{ name: string; status: string }>(
        '/api/whatsapp/templates/submit',
        {
          method: 'POST',
          body: JSON.stringify({
            name: tplName.trim().toLowerCase().replace(/\s+/g, '_'),
            category: tplCategory,
            language: tplLanguage,
            headerType:
              tplMediaType !== 'none'
                ? (tplMediaType.toUpperCase() as 'IMAGE' | 'DOCUMENT' | 'VIDEO')
                : tplHeader.trim()
                  ? 'TEXT'
                  : 'NONE',
            headerText: tplMediaType === 'none' ? tplHeader.trim() || undefined : undefined,
            headerMediaUrl: tplMediaType !== 'none' ? tplMediaUrl.trim() || undefined : undefined,
            headerFilename: tplMediaType !== 'none' ? tplMediaFilename || undefined : undefined,
            headerMimeType: tplMediaType !== 'none' ? tplMediaMime || undefined : undefined,
            bodyText: tplBody,
            footerText: tplFooter.trim() || undefined,
            buttons: tplButtons.length > 0 ? tplButtons : undefined,
          }),
        },
      );
      setTplName('');
      setTplHeader('');
      setTplBody('');
      setTplFooter('');
      setTplMediaType('none');
      setTplMediaUrl('');
      setTplMediaFilename('');
      setTplMediaMime('');
      setTplButtons([]);
      toast.success(`Submitted "${created.name}" to Meta (${created.status})`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Submit failed');
    }
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ key: string }>('/api/account/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          name: newKeyName,
          scopes: [
            'contacts:read',
            'contacts:write',
            'conversations:read',
            'messages:send',
            'webhooks:manage',
          ],
        }),
      });
      setCreatedKeyRaw(res.key);
      setNewKeyName('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://app.meadowkart.com';
  const webhookUrl = `${origin}/api/whatsapp/webhook`;
  const oauthRedirectUrl = `${origin}/api/whatsapp/oauth/callback`;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Workspace Settings</h1>
        <p className="text-sm text-[var(--fg-muted)]">
          One-Click Facebook WhatsApp Connection, Templates, API Keys, and Dark/Light Brand Appearance.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['whatsapp', 'templates', 'api', 'appearance'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold capitalize ${
              tab === t ? 'bg-[var(--primary)] text-white' : 'mk-card text-[var(--fg-muted)]'
            }`}
          >
            {t === 'whatsapp' && <PlugZap className="h-3.5 w-3.5" />}
            {t === 'templates' && <TagIcon className="h-3.5 w-3.5" />}
            {t === 'api' && <KeyRound className="h-3.5 w-3.5" />}
            {t === 'appearance' && <Palette className="h-3.5 w-3.5" />}
            {t}
          </button>
        ))}
      </div>

      {tab === 'whatsapp' && (
        <div className="space-y-6">
          {/* One-Click Facebook Redirect Auto-Connect Banner */}
          <div className="mk-card rounded-2xl border border-[#1877F2]/40 p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1877F2]/15 px-3 py-1 text-[11px] font-bold text-[#4599FF]">
                    One-Click OAuth Auto-Setup
                  </span>
                  {waStatus === 'connected' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                      {displayPhone ? ` · ${displayPhone}` : ''}
                      {verifiedName ? ` (${verifiedName})` : ''}
                    </span>
                  )}
                </div>
                <h2 className="mt-2.5 text-lg font-extrabold">
                  Connect WhatsApp Automatically with Facebook
                </h2>
                <p className="mt-1 text-xs text-[var(--fg-muted)] max-w-2xl">
                  Click below to redirect to Facebook, click Allow / Accept, and MeadowKart CRM will
                  automatically discover your WABA ID, Phone Number ID, save your token encrypted, and
                  subscribe webhooks.
                </p>
              </div>

              {user?.role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={handleConnectWithFacebook}
                  disabled={connectingFacebook}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#1877F2] px-5 py-3 text-sm font-bold text-white shadow-lg shadow-[#1877F2]/30 transition hover:bg-[#166FE5] disabled:opacity-60"
                >
                  <ExternalLink className="h-4 w-4" />
                  {connectingFacebook ? 'Redirecting to Facebook...' : 'Connect with Facebook'}
                </button>
              )}
            </div>

            {/* 1-Time Meta App Credentials Form (or .env) */}
            {user?.role === 'ADMIN' && (
              <form
                onSubmit={handleSaveMetaApp}
                className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--card-2)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <ShieldCheck className="h-4 w-4 text-[var(--primary)]" />
                    Step 1 (One-Time): Meta App ID & Secret (required by Facebook for OAuth redirect)
                  </div>
                  {metaAppId && hasMetaAppSecret && (
                    <span className="text-[11px] font-semibold text-emerald-400">
                      Ready for Facebook OAuth
                    </span>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <input
                    value={metaAppId}
                    onChange={(e) => setMetaAppId(e.target.value)}
                    placeholder="Meta App ID"
                    required
                    className="mk-input rounded-xl px-3 py-2 text-xs"
                  />
                  <input
                    type="password"
                    value={metaAppSecret}
                    onChange={(e) => setMetaAppSecret(e.target.value)}
                    placeholder={hasMetaAppSecret ? 'App Secret saved (enter to change)' : 'Meta App Secret'}
                    className="mk-input rounded-xl px-3 py-2 text-xs"
                  />
                  <input
                    value={metaConfigId}
                    onChange={(e) => setMetaConfigId(e.target.value)}
                    placeholder="Embedded Config ID (optional)"
                    className="mk-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[11px] text-[var(--fg-muted)]">
                    <span>Add in Meta App → Valid OAuth Redirect URIs:</span>
                    <code className="rounded bg-[var(--card)] px-2 py-0.5 font-mono text-[var(--fg)]">
                      {oauthRedirectUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(oauthRedirectUrl);
                        toast.success('Copied OAuth Redirect URI');
                      }}
                      className="rounded p-1 hover:bg-[var(--card)]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <button
                    type="submit"
                    className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
                  >
                    Save Meta App Credentials
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Manual Fallback Form */}
            <form onSubmit={handleSaveWhatsApp} className="mk-card rounded-2xl p-6 space-y-4">
              <h2 className="text-base font-bold">Manual / Connected Phone Configuration</h2>
              <input
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                placeholder="Phone Number ID"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <input
                value={wabaId}
                onChange={(e) => setWabaId(e.target.value)}
                placeholder="WhatsApp Business Account (WABA) ID"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="Access Token (auto-filled by Facebook OAuth, or paste manually)"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <input
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
                placeholder="Webhook Verify Token"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              {user?.role === 'ADMIN' && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
                  >
                    Save Configuration
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleVerifyMeta()}
                    className="mk-card-2 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> Verify Registration
                  </button>
                </div>
              )}
            </form>

            {/* Webhook & Health */}
            <div className="mk-card rounded-2xl p-6 space-y-4">
              <h2 className="text-base font-bold">Webhook Endpoint & Health</h2>
              <div className="mk-card-2 rounded-xl p-3 text-xs space-y-1">
                <p className="font-bold text-[var(--fg-muted)]">Callback URL (Current Origin):</p>
                <div className="flex items-center justify-between gap-2 font-mono">
                  <span className="truncate">{webhookUrl}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(webhookUrl);
                      toast.success('Copied webhook URL');
                    }}
                    className="rounded p-1 hover:bg-[var(--card)]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mk-card-2 rounded-xl p-3 text-xs">
                <p className="font-bold text-[var(--fg-muted)]">Production Webhook & OAuth URLs:</p>
                <p className="mt-1 break-all font-mono text-[var(--primary)]">
                  https://app.meadowkart.com/api/whatsapp/webhook
                </p>
                <p className="mt-0.5 break-all font-mono text-[var(--fg-muted)]">
                  https://app.meadowkart.com/api/whatsapp/oauth/callback
                </p>
              </div>
              {health && (
                <div className="mk-card-2 rounded-xl p-3 text-xs space-y-1">
                  <p>
                    Connection State: <strong className="uppercase">{health.state}</strong>
                  </p>
                  {health.displayPhoneNumber && <p>Phone: {health.displayPhoneNumber}</p>}
                  <p>Quality Rating: {health.quality}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'templates' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12 items-start">
            <form onSubmit={handleSubmitTemplate} className="mk-card rounded-2xl p-5 sm:p-6 space-y-3.5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold">Submit Message Template to Meta</h3>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch('/api/whatsapp/templates/sync', { method: 'POST' });
                    toast.success('Synced templates from Meta');
                    await load();
                  }}
                  className="mk-card-2 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold"
                >
                  <RefreshCw className="h-3 w-3" /> Sync from Meta
                </button>
              </div>
              <input
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="template_name"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
              <div className="grid gap-2.5 sm:grid-cols-2">
                <select
                  value={tplCategory}
                  onChange={(e) =>
                    setTplCategory(e.target.value as 'MARKETING' | 'UTILITY' | 'AUTHENTICATION')
                  }
                  className="mk-input rounded-xl px-3 py-2 text-xs font-semibold"
                >
                  <option value="MARKETING">MARKETING</option>
                  <option value="UTILITY">UTILITY</option>
                  <option value="AUTHENTICATION">AUTHENTICATION</option>
                </select>
                <input
                  value={tplLanguage}
                  onChange={(e) => setTplLanguage(e.target.value)}
                  placeholder="Language (en_US)"
                  className="mk-input rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
              {tplMediaType === 'none' && (
                <input
                  value={tplHeader}
                  onChange={(e) => setTplHeader(e.target.value)}
                  placeholder="Header text (optional)"
                  className="mk-input w-full rounded-xl px-3 py-2 text-xs"
                />
              )}
              <textarea
                rows={4}
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                placeholder="Hi {{1}}, your MeadowKart order is confirmed!"
                required
                className="mk-input w-full rounded-xl p-3 text-xs"
              />
              <input
                value={tplFooter}
                onChange={(e) => setTplFooter(e.target.value)}
                placeholder="Footer text (optional)"
                className="mk-input w-full rounded-xl px-3 py-2 text-xs"
              />
              <MediaAttachmentPicker
                mediaType={tplMediaType}
                mediaUrl={tplMediaUrl}
                filename={tplMediaFilename}
                optionalLabel="Media Header (Optional)"
                onChange={(next) => {
                  setTplMediaType(next.mediaType);
                  setTplMediaUrl(next.mediaUrl);
                  setTplMediaFilename(next.filename);
                  setTplMediaMime(next.mimeType || '');
                }}
              />
              <InteractiveButtonsBuilder
                buttons={tplButtons}
                onChange={setTplButtons}
                mode="template"
              />
              <button
                type="submit"
                className="w-full rounded-xl bg-[var(--primary)] px-4 py-2.5 text-xs font-extrabold text-white"
              >
                Submit Template to Meta
              </button>
            </form>

            <div className="lg:col-span-5">
              <WhatsAppMobilePreview
                recipientLabel={tplName.trim() || 'Meta Template'}
                statusSubtitle={`${tplCategory} · ${tplLanguage}`}
                mediaType={tplMediaType}
                mediaUrl={tplMediaUrl}
                mediaFilename={tplMediaFilename || 'Template_Attachment.pdf'}
                headerText={tplMediaType === 'none' ? tplHeader : ''}
                bodyText={tplBody}
                footerText={tplFooter}
                buttons={tplButtons}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {templates.map((t) => (
              <div key={t.id} className="mk-card rounded-2xl p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong className="font-mono">{t.name} ({t.language})</strong>
                  <span className="rounded bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--primary)]">
                    {t.status}
                  </span>
                </div>
                <p className="mt-1.5 text-[var(--fg-muted)]">{t.bodyText}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'api' && (
        <div className="mk-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold">Public REST API Keys (/api/v1)</h2>
          {user?.role === 'ADMIN' && (
            <form onSubmit={handleCreateApiKey} className="flex flex-col sm:flex-row gap-2 max-w-md">
              <input
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Key label (e.g. MeadowKart Store)"
                required
                className="mk-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="shrink-0 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
              >
                Create Key
              </button>
            </form>
          )}
          {createdKeyRaw && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 font-mono text-xs text-amber-300">
              Copy once: {createdKeyRaw}
            </div>
          )}
          <div className="space-y-2">
            {apiKeys.map((k) => (
              <div key={k.id} className="mk-card-2 flex items-center justify-between rounded-xl p-3 text-xs">
                <div>
                  <strong>{k.name}</strong> · <span className="font-mono">{k.keyPrefix}…</span>
                </div>
                <span className="text-[var(--fg-muted)]">{k.revokedAt ? 'Revoked' : 'Active'}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'appearance' && (
        <div className="space-y-6">
          <AppearanceCard />
          <NotificationToneCard />
        </div>
      )}

      {/* Multi-phone selection modal if Facebook returned >1 WhatsApp numbers */}
      {selectionToken && discoveredPhones.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card w-full max-w-lg rounded-2xl p-6">
            <h3 className="text-base font-bold">Select WhatsApp Business Phone Number</h3>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              Multiple WhatsApp numbers were found on your Facebook account. Pick the one to connect:
            </p>
            <div className="mt-4 space-y-2.5">
              {discoveredPhones.map((p) => (
                <button
                  key={p.phoneNumberId}
                  type="button"
                  onClick={() => void handleSelectOAuthPhone(p.phoneNumberId)}
                  className="mk-card-2 flex w-full items-center justify-between rounded-xl p-3 text-left hover:ring-2 hover:ring-[var(--primary)]"
                >
                  <div>
                    <p className="text-sm font-bold">{p.displayPhoneNumber}</p>
                    <p className="text-xs text-[var(--fg-muted)]">
                      {p.verifiedName} · WABA: {p.wabaName} ({p.wabaId})
                    </p>
                  </div>
                  <span className="rounded-lg bg-[var(--primary)] px-3 py-1 text-xs font-bold text-white">
                    Connect
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsInner />
    </Suspense>
  );
}
