'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  FileCheck2,
  Lock,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Send,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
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

interface ContactRow {
  id: string;
  name: string | null;
  phone: string;
}

interface TemplateRow {
  id: string;
  name: string;
  category: string;
  language: string;
  headerType?: string | null;
  headerContent?: string | null;
  headerMediaUrl?: string | null;
  bodyText: string;
  footerText?: string | null;
  buttons?: Array<{
    type?: string;
    text?: string;
    url?: string;
    phone_number?: string;
  }> | null;
  status: string;
}

const COUNTRY_CODES = [
  { code: '+91', label: '🇮🇳 +91 (India)' },
  { code: '+880', label: '🇧🇩 +880 (Bangladesh)' },
  { code: '+1', label: '🇺🇸 +1 (US / Canada)' },
  { code: '+44', label: '🇬🇧 +44 (UK)' },
  { code: '+971', label: '🇦🇪 +971 (UAE)' },
  { code: '+65', label: '🇸🇬 +65 (Singapore)' },
  { code: '+966', label: '🇸🇦 +966 (Saudi Arabia)' },
];

const QUICK_INSERTS = ['👍 OK', '🙏 Thanks', '🎉 Welcome', '📦 Shipped', '✅ Verified'];

export default function QuickSendPage() {
  const { socket, can } = useAuthSession();
  const [mode, setMode] = useState<'freeform' | 'template'>('freeform');

  const [countryCode, setCountryCode] = useState('+91');
  const [phoneInput, setPhoneInput] = useState('');
  const [recipients, setRecipients] = useState<string[]>(['+919876543210']);
  const [contacts, setContacts] = useState<ContactRow[]>([]);

  // Direct Freeform Text fields
  const [bodyText, setBodyText] = useState(
    'Hello! Thank you for contacting our WhatsApp support.',
  );
  const [footerText, setFooterText] = useState('');
  const [mediaType, setMediaType] = useState<PreviewMediaType>('none');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaFilename, setMediaFilename] = useState('');
  const [mediaMimeType, setMediaMimeType] = useState('');
  const [buttons, setButtons] = useState<PreviewButtonItem[]>([]);

  // Approved Meta Template fields
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [selectedTplId, setSelectedTplId] = useState('');
  const [tplParams, setTplParams] = useState<string[]>([]);
  const [syncingTemplates, setSyncingTemplates] = useState(false);

  const [sending, setSending] = useState(false);

  const canSend = can('quick_send', 'write');

  const loadData = useCallback(async () => {
    try {
      const [cRows, tRows] = await Promise.all([
        apiFetch<ContactRow[]>('/api/contacts').catch(() => []),
        apiFetch<TemplateRow[]>('/api/whatsapp/templates').catch(() => []),
      ]);
      setContacts(cRows);
      setTemplates(tRows);
      const firstApproved = tRows.find((t) => t.status.toUpperCase() === 'APPROVED');
      if (firstApproved && !selectedTplId) {
        setSelectedTplId(firstApproved.id);
      }
    } catch {
      // ignore
    }
  }, [selectedTplId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!socket) return;
    const reloadTemplates = () => {
      void apiFetch<TemplateRow[]>('/api/whatsapp/templates')
        .then(setTemplates)
        .catch(() => undefined);
    };
    socket.on('templates:updated', reloadTemplates);
    return () => {
      socket.off('templates:updated', reloadTemplates);
    };
  }, [socket]);

  const approvedTemplates = useMemo(
    () => templates.filter((t) => t.status.toUpperCase() === 'APPROVED'),
    [templates],
  );

  const selectedTemplate = useMemo(
    () => approvedTemplates.find((t) => t.id === selectedTplId) || approvedTemplates[0] || null,
    [approvedTemplates, selectedTplId],
  );

  const tplVarIndices = useMemo(() => {
    const body = selectedTemplate?.bodyText || '';
    const matches = Array.from(body.matchAll(/\{\{(\d+)\}\}/g)).map((m) => Number(m[1]));
    const maxVar = matches.length > 0 ? Math.max(...matches) : 0;
    return Array.from({ length: maxVar }, (_, i) => i + 1);
  }, [selectedTemplate]);

  useEffect(() => {
    setTplParams((prev) => tplVarIndices.map((_, idx) => prev[idx] ?? ''));
  }, [tplVarIndices.length]);

  const addRecipient = () => {
    const raw = phoneInput.trim();
    if (!raw) return;
    const digits = raw.replace(/[^\d]/g, '');
    if (digits.length < 7) {
      toast.error('Please enter a valid phone number');
      return;
    }
    const formatted = raw.startsWith('+')
      ? `+${digits}`
      : `${countryCode}${digits}`;
    if (!recipients.includes(formatted)) {
      setRecipients((prev) => [...prev, formatted]);
    }
    setPhoneInput('');
  };

  const handleSelectContact = (phone: string) => {
    if (!phone) return;
    const digits = phone.replace(/[^\d]/g, '');
    const formatted = phone.startsWith('+') ? phone : `+${digits}`;
    if (!recipients.includes(formatted)) {
      setRecipients((prev) => [...prev, formatted]);
    }
  };

  const handleSyncTemplates = async () => {
    setSyncingTemplates(true);
    try {
      const synced = await apiFetch<TemplateRow[]>('/api/whatsapp/templates/sync', {
        method: 'POST',
      });
      setTemplates(synced);
      const firstApproved = synced.find((t) => t.status.toUpperCase() === 'APPROVED');
      if (firstApproved) setSelectedTplId(firstApproved.id);
      toast.success(`Synced ${synced.length} template(s) from Meta`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncingTemplates(false);
    }
  };

  const handleReset = () => {
    setBodyText('');
    setFooterText('');
    setMediaType('none');
    setMediaUrl('');
    setMediaFilename('');
    setMediaMimeType('');
    setButtons([]);
    setTplParams([]);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (recipients.length === 0) {
      toast.error('Add at least one recipient phone number');
      return;
    }
    if (mode === 'template' && !selectedTemplate) {
      toast.error('Select an APPROVED Meta template first');
      return;
    }
    setSending(true);
    try {
      const res = await apiFetch<{
        sentCount: number;
        failedCount: number;
        results: Array<{ phone: string; status: string; error?: string }>;
      }>('/api/whatsapp/quick-send', {
        method: 'POST',
        body: JSON.stringify(
          mode === 'freeform'
            ? {
                recipients,
                mode: 'freeform',
                bodyText,
                footerText: footerText.trim() || undefined,
                mediaType,
                mediaUrl: mediaType !== 'none' ? mediaUrl : undefined,
                filename: mediaType !== 'none' ? mediaFilename : undefined,
                mimeType: mediaType !== 'none' ? mediaMimeType : undefined,
                buttons: buttons.length > 0 ? buttons : undefined,
              }
            : {
                recipients,
                mode: 'template',
                templateName: selectedTemplate!.name,
                templateLanguage: selectedTemplate!.language,
                templateParams: tplParams,
              },
        ),
      });

      if (res.sentCount > 0 && res.failedCount === 0) {
        toast.success(`WhatsApp message dispatched to ${res.sentCount} recipient(s)!`);
      } else if (res.sentCount > 0) {
        toast.warning(`Sent to ${res.sentCount}, failed ${res.failedCount}`);
      } else {
        toast.error(res.results[0]?.error || 'Meta dispatch failed');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Send failed');
    } finally {
      setSending(false);
    }
  };

  const templateButtonsForPreview: PreviewButtonItem[] = useMemo(() => {
    if (!selectedTemplate?.buttons || !Array.isArray(selectedTemplate.buttons)) return [];
    return selectedTemplate.buttons.map((b) => ({
      type:
        b.type === 'URL'
          ? 'URL'
          : b.type === 'PHONE_NUMBER'
            ? 'PHONE_NUMBER'
            : 'QUICK_REPLY',
      text: b.text || 'Action',
      url: b.url,
      phoneNumber: b.phone_number,
    }));
  }, [selectedTemplate]);

  const templateMediaTypeForPreview: PreviewMediaType = useMemo(() => {
    const ht = selectedTemplate?.headerType?.toUpperCase();
    if (ht === 'IMAGE') return 'image';
    if (ht === 'DOCUMENT') return 'document';
    if (ht === 'VIDEO') return 'video';
    return 'none';
  }, [selectedTemplate]);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header matching localhost:5000 */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/15 text-[#00a884]">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">Quick Single Send</h1>
            <p className="text-xs sm:text-sm text-[var(--fg-muted)]">
              Send direct instant WhatsApp messages with media & footer buttons, or dispatch approved Meta templates.
            </p>
          </div>
        </div>

        <Link
          href="/templates?create=1"
          className="mk-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold hover:border-[#00a884]"
        >
          <FileCheck2 className="h-3.5 w-3.5 text-[#00a884]" />
          Create Meta Template
        </Link>
      </div>

      {/* Two-Column Builder + Real-Time Mobile Phone Simulator */}
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
        {/* Left Form Card (7 cols) */}
        <form
          onSubmit={handleSend}
          className="mk-card rounded-3xl p-4 sm:p-6 space-y-5 lg:col-span-7"
        >
          {/* Dispatch Mode Switcher */}
          <div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
              Message Dispatch Mode
            </p>
            <div className="grid grid-cols-2 gap-1 rounded-2xl bg-[var(--card-2)] p-1">
              <button
                type="button"
                onClick={() => setMode('freeform')}
                className={`inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-extrabold transition ${
                  mode === 'freeform'
                    ? 'bg-[#00a884] text-white shadow-sm'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                <MessageSquare className="h-4 w-4 shrink-0" />
                <span className="truncate">Direct Freeform Text</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('template')}
                className={`inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-extrabold transition ${
                  mode === 'template'
                    ? 'bg-[#00a884] text-white shadow-sm'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                <FileCheck2 className="h-4 w-4 shrink-0" />
                <span className="truncate">Approved Meta Template</span>
              </button>
            </div>
          </div>

          {/* Recipients */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[var(--fg)]">
                Recipients (Phone Number)
              </label>
              <span className="text-xs font-bold text-[#00a884]">
                {recipients.length} added
              </span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="mk-input rounded-xl px-3 py-2.5 text-xs font-bold sm:w-44"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>

              <div className="flex flex-1 gap-2">
                <input
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addRecipient();
                    }
                  }}
                  placeholder="Enter number & press Enter..."
                  className="mk-input min-w-0 flex-1 rounded-xl px-3 py-2.5 text-xs"
                />
                <button
                  type="button"
                  onClick={addRecipient}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#00a884] px-4 py-2.5 text-xs font-extrabold text-white hover:bg-[#008f6f]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
              <span className="shrink-0 text-xs text-[var(--fg-muted)]">Or choose contact:</span>
              <select
                value=""
                onChange={(e) => handleSelectContact(e.target.value)}
                className="mk-input flex-1 rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <option value="">-- Select from Contacts Directory --</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.phone}>
                    {c.name || 'Unnamed'} ({c.phone})
                  </option>
                ))}
              </select>
            </div>

            {recipients.length > 0 && (
              <div className="flex flex-wrap gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/60 p-3">
                {recipients.map((phone) => (
                  <span
                    key={phone}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--card)] px-2.5 py-1 text-xs font-bold text-[#00a884]"
                  >
                    <Phone className="h-3 w-3 shrink-0" />
                    <span className="font-mono">{phone}</span>
                    <button
                      type="button"
                      onClick={() => setRecipients((prev) => prev.filter((p) => p !== phone))}
                      className="rounded-full p-0.5 text-[var(--fg-muted)] hover:text-red-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {mode === 'freeform' ? (
            <>
              {/* Message Body */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[var(--fg)]">Message Text</label>
                  <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                    {bodyText.length} / 1024
                  </span>
                </div>
                <textarea
                  rows={4}
                  maxLength={1024}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder="Type your custom WhatsApp message here..."
                  className="mk-input w-full rounded-2xl p-3.5 text-sm leading-relaxed"
                />
              </div>

              {/* Quick Insert Chips */}
              <div className="space-y-1.5">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
                  Quick Insert
                </p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_INSERTS.map((phrase) => (
                    <button
                      key={phrase}
                      type="button"
                      onClick={() =>
                        setBodyText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${phrase}`)
                      }
                      className="mk-card-2 rounded-xl border border-[var(--border-strong)] px-3 py-1.5 text-xs font-bold transition hover:border-[#00a884]"
                    >
                      {phrase}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Footer */}
              <div>
                <label className="mb-1 block text-xs font-bold text-[var(--fg-muted)]">
                  Footer Text (Optional)
                </label>
                <input
                  value={footerText}
                  onChange={(e) => setFooterText(e.target.value)}
                  maxLength={60}
                  placeholder="e.g. MeadowKart Customer Support"
                  className="mk-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>

              {/* Media Attachment (Plain, Image, PDF Doc, Video + Desktop Upload) */}
              <MediaAttachmentPicker
                mediaType={mediaType}
                mediaUrl={mediaUrl}
                filename={mediaFilename}
                onChange={(next) => {
                  setMediaType(next.mediaType);
                  setMediaUrl(next.mediaUrl);
                  setMediaFilename(next.filename);
                  setMediaMimeType(next.mimeType || '');
                }}
              />

              {/* Footer Action Buttons Builder */}
              <InteractiveButtonsBuilder
                buttons={buttons}
                onChange={setButtons}
                mode="quick-send"
              />
            </>
          ) : (
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-[var(--fg)]">
                  Select Meta Approved Template ({approvedTemplates.length} approved)
                </label>
                <button
                  type="button"
                  onClick={() => void handleSyncTemplates()}
                  disabled={syncingTemplates}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#00a884] hover:underline"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingTemplates ? 'animate-spin' : ''}`} />
                  {syncingTemplates ? 'Syncing...' : 'Sync from Meta'}
                </button>
              </div>

              {approvedTemplates.length === 0 ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-500">
                  <p className="font-bold">No Meta-APPROVED templates available yet.</p>
                  <p className="mt-1 text-[11px]">
                    Go to{' '}
                    <Link href="/templates?create=1" className="underline font-bold">
                      Message Templates → Create Template
                    </Link>{' '}
                    to create and submit a template to Meta first.
                  </p>
                </div>
              ) : (
                <select
                  value={selectedTemplate?.id ?? ''}
                  onChange={(e) => setSelectedTplId(e.target.value)}
                  className="mk-input w-full rounded-xl px-3 py-2.5 text-xs font-bold"
                >
                  {approvedTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · [{t.category}] · {t.language} (APPROVED)
                    </option>
                  ))}
                </select>
              )}

              {tplVarIndices.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-[var(--fg-muted)]">Template Parameters</p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {tplVarIndices.map((num, idx) => (
                      <div key={num}>
                        <label className="mb-1 block text-[11px] font-semibold text-[var(--fg-muted)]">
                          Variable {`{{${num}}}`}
                        </label>
                        <input
                          value={tplParams[idx] ?? ''}
                          onChange={(e) => {
                            const next = [...tplParams];
                            next[idx] = e.target.value;
                            setTplParams(next);
                          }}
                          required
                          placeholder={`Value for {{${num}}}`}
                          className="mk-input w-full rounded-xl px-3 py-2 text-xs"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Submit */}
          <div className="space-y-3 pt-1">
            <button
              type="submit"
              disabled={!canSend || sending || recipients.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00a884] px-5 py-3.5 text-sm font-black text-white shadow-lg shadow-emerald-600/20 transition hover:bg-[#008f6f] active:scale-[0.99] disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              <span>
                {sending
                  ? 'Sending...'
                  : `Send WhatsApp Message Now (${recipients.length} Recipient${recipients.length === 1 ? '' : 's'})`}
              </span>
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3 w-3 text-[#00a884]" />
                Dispatched via Official Meta WhatsApp Cloud API
              </span>
              <button
                type="button"
                onClick={handleReset}
                className="font-semibold underline hover:text-rose-400"
              >
                Reset Form
              </button>
            </div>
          </div>
        </form>

        {/* Right Sticky Real-Time Mobile Phone Simulator (5 cols) */}
        <div className="lg:sticky lg:top-4 lg:col-span-5">
          <WhatsAppMobilePreview
            recipientLabel={recipients[0] || '+919876543210'}
            mediaType={mode === 'freeform' ? mediaType : templateMediaTypeForPreview}
            mediaUrl={mode === 'freeform' ? mediaUrl : selectedTemplate?.headerMediaUrl || ''}
            mediaFilename={mediaFilename || 'Document_Report.pdf'}
            headerText={mode === 'template' ? selectedTemplate?.headerContent || '' : ''}
            bodyText={mode === 'freeform' ? bodyText : selectedTemplate?.bodyText || ''}
            sampleValues={mode === 'template' ? tplParams : []}
            footerText={mode === 'freeform' ? footerText : selectedTemplate?.footerText || ''}
            buttons={mode === 'freeform' ? buttons : templateButtonsForPreview}
          />
        </div>
      </div>
    </div>
  );
}
