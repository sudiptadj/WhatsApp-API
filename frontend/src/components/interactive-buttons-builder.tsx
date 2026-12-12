'use client';

import React, { useState } from 'react';
import {
  CornerUpLeft,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Paperclip,
  Phone,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import type { PreviewButtonItem, PreviewMediaType } from './whatsapp-mobile-preview';
import { toast } from 'sonner';

export function MediaAttachmentPicker({
  mediaType,
  mediaUrl,
  filename,
  onChange,
  optionalLabel = 'Media Attachment (Optional)',
}: {
  mediaType: PreviewMediaType;
  mediaUrl: string;
  filename: string;
  onChange: (next: {
    mediaType: PreviewMediaType;
    mediaUrl: string;
    filename: string;
    mimeType?: string;
  }) => void;
  optionalLabel?: string;
}) {
  const [uploading, setUploading] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryItems, setLibraryItems] = useState<
    Array<{ id: string; filename: string; url: string; mimeType: string; mediaKind: string }>
  >([]);

  const openLibraryPicker = async () => {
    setShowLibrary((v) => !v);
    if (!showLibrary) {
      setLibraryLoading(true);
      try {
        const kindParam = mediaType !== 'none' ? `?kind=${mediaType}` : '';
        const rows = await apiFetch<
          Array<{ id: string; filename: string; url: string; mimeType: string; mediaKind: string }>
        >(`/api/media${kindParam}`);
        setLibraryItems(rows);
      } catch {
        setLibraryItems([]);
      } finally {
        setLibraryLoading(false);
      }
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const form = new FormData();
    form.append('file', file);
    setUploading(true);
    try {
      const uploaded = await apiFetch<{
        url: string;
        filename: string;
        mimeType: string;
      }>('/api/whatsapp/upload', {
        method: 'POST',
        body: form,
      });
      onChange({
        mediaType,
        mediaUrl: uploaded.url,
        filename: uploaded.filename || file.name,
        mimeType: uploaded.mimeType || file.type,
      });
      toast.success(`Uploaded "${uploaded.filename || file.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const acceptForType =
    mediaType === 'image'
      ? 'image/*'
      : mediaType === 'video'
        ? 'video/*'
        : '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip';

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/50 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs font-bold text-[var(--fg)]">
          <Paperclip className="h-4 w-4 text-[#00a884]" />
          {optionalLabel}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'none' as const, label: 'Plain', Icon: null },
            { id: 'image' as const, label: 'Image', Icon: ImageIcon },
            { id: 'document' as const, label: 'PDF Doc', Icon: FileText },
            { id: 'video' as const, label: 'Video', Icon: Film },
          ]).map(({ id, label, Icon }) => {
            const active = mediaType === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() =>
                  onChange({
                    mediaType: id,
                    mediaUrl: id === 'none' ? '' : mediaUrl,
                    filename: id === 'none' ? '' : filename,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'border-[#00a884] bg-[#00a884] text-white shadow-2xs'
                    : 'mk-card text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {Icon && <Icon className="h-3.5 w-3.5" />}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {mediaType !== 'none' && (
        <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#00a884]/50 bg-[#00a884]/15 px-3.5 py-2 text-xs font-extrabold text-[#00a884] transition hover:bg-[#00a884]/25">
              <Upload className="h-3.5 w-3.5" />
              <span>{uploading ? 'Uploading...' : 'Upload from Desktop'}</span>
              <input
                type="file"
                accept={acceptForType}
                disabled={uploading}
                className="hidden"
                onChange={(e) => void handleFileUpload(e)}
              />
            </label>

            <button
              type="button"
              onClick={() => void openLibraryPicker()}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs font-bold text-[var(--fg)] transition hover:border-[#00a884]"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#00a884]" />
              <span>Library</span>
            </button>

            <span className="text-center text-[10.5px] font-bold uppercase text-[var(--fg-muted)]">
              OR
            </span>

            <input
              value={mediaUrl}
              onChange={(e) =>
                onChange({
                  mediaType,
                  mediaUrl: e.target.value,
                  filename: filename || e.target.value.split('/').pop() || 'attachment',
                })
              }
              placeholder={
                mediaType === 'image'
                  ? 'Paste public image URL (https://...)'
                  : mediaType === 'document'
                    ? 'Paste public PDF / document URL (https://...)'
                    : 'Paste public video URL (https://...)'
              }
              className="mk-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs"
            />
          </div>

          {mediaUrl && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-[11px]">
              <span className="truncate font-mono text-[var(--fg)]">
                Attached: <strong>{filename || mediaUrl}</strong>
              </span>
              <button
                type="button"
                onClick={() => onChange({ mediaType, mediaUrl: '', filename: '' })}
                className="shrink-0 text-[var(--fg-muted)] hover:text-red-400"
                title="Remove uploaded media"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {showLibrary && (
            <div className="rounded-xl border border-[#00a884]/35 bg-[var(--card)] p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold">
                <span className="flex items-center gap-1.5 text-[#00a884]">
                  <FolderOpen className="h-3.5 w-3.5" /> Pick from Media Library
                </span>
                <button
                  type="button"
                  onClick={() => setShowLibrary(false)}
                  className="text-[var(--fg-muted)] hover:text-[var(--fg)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {libraryLoading ? (
                <p className="text-[11px] text-[var(--fg-muted)]">Loading Media Library...</p>
              ) : libraryItems.length === 0 ? (
                <p className="text-[11px] text-[var(--fg-muted)]">
                  No saved {mediaType} files in Media Library yet.
                </p>
              ) : (
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {libraryItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onChange({
                          mediaType:
                            item.mediaKind === 'image'
                              ? 'image'
                              : item.mediaKind === 'video'
                                ? 'video'
                                : 'document',
                          mediaUrl: item.url,
                          filename: item.filename,
                          mimeType: item.mimeType,
                        });
                        setShowLibrary(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] hover:bg-[#00a884]/15"
                    >
                      <span className="truncate font-semibold">{item.filename}</span>
                      <span className="shrink-0 rounded bg-[var(--card-2)] px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-[#00a884]">
                        Use
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function InteractiveButtonsBuilder({
  buttons,
  onChange,
  mode = 'quick-send',
}: {
  buttons: PreviewButtonItem[];
  onChange: (next: PreviewButtonItem[]) => void;
  mode?: 'quick-send' | 'template';
}) {
  const addButton = (type: PreviewButtonItem['type']) => {
    if (buttons.length >= 3) {
      toast.info('WhatsApp supports up to 3 footer action buttons');
      return;
    }
    const defaultLabel =
      type === 'URL'
        ? 'Visit Website'
        : type === 'PHONE_NUMBER'
          ? 'Call Support'
          : 'Know More';
    onChange([
      ...buttons,
      {
        type,
        text: defaultLabel,
        ...(type === 'URL' ? { url: 'https://meadowkart.com' } : {}),
        ...(type === 'PHONE_NUMBER' ? { phoneNumber: '+919876543210' } : {}),
        ...(type === 'QUICK_REPLY' ? { nextStepText: '' } : {}),
      },
    ]);
  };

  const updateAt = (index: number, patch: Partial<PreviewButtonItem>) => {
    const next = buttons.map((b, i) => (i === index ? { ...b, ...patch } : b));
    onChange(next);
  };

  const removeAt = (index: number) => {
    onChange(buttons.filter((_, i) => i !== index));
  };

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-2)]/50 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-[var(--fg)]">
            Footer Action Buttons ({buttons.length} / 3)
          </p>
          <p className="text-[10.5px] text-[var(--fg-muted)]">
            {mode === 'template'
              ? 'Submitted to Meta with your template — URL redirects, Calls & Quick Reply buttons.'
              : 'Interactive footer buttons sent on WhatsApp (URL redirect opens link; Quick Reply goes to next option).'}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={buttons.length >= 3}
            onClick={() => addButton('URL')}
            className="mk-card inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-[#00a884] hover:border-[#00a884] disabled:opacity-40"
          >
            <ExternalLink className="h-3 w-3" /> + Redirect URL
          </button>
          <button
            type="button"
            disabled={buttons.length >= 3}
            onClick={() => addButton('QUICK_REPLY')}
            className="mk-card inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-[var(--primary)] hover:border-[var(--primary)] disabled:opacity-40"
          >
            <CornerUpLeft className="h-3 w-3" /> + Option Button
          </button>
          <button
            type="button"
            disabled={buttons.length >= 3}
            onClick={() => addButton('PHONE_NUMBER')}
            className="mk-card inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-[var(--fg)] hover:border-[var(--primary)] disabled:opacity-40"
          >
            <Phone className="h-3 w-3" /> + Call
          </button>
        </div>
      </div>

      {buttons.length > 0 && (
        <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
          {buttons.map((btn, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-black text-[var(--primary)]">
                    Button #{idx + 1}
                  </span>
                  <select
                    value={btn.type}
                    onChange={(e) =>
                      updateAt(idx, {
                        type: e.target.value as PreviewButtonItem['type'],
                      })
                    }
                    className="mk-input rounded-lg px-2 py-1 text-[11px] font-bold"
                  >
                    <option value="URL">Redirect URL</option>
                    <option value="QUICK_REPLY">Next Option (Quick Reply)</option>
                    <option value="PHONE_NUMBER">Call Phone Number</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => removeAt(idx)}
                  className="rounded-lg p-1 text-[var(--fg-muted)] hover:bg-red-500/15 hover:text-red-400"
                  title="Remove button"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  value={btn.text}
                  onChange={(e) => updateAt(idx, { text: e.target.value })}
                  maxLength={25}
                  required
                  placeholder="Button Label (max 25 chars)"
                  className="mk-input w-full rounded-xl px-3 py-1.5 text-xs font-semibold"
                />

                {btn.type === 'URL' && (
                  <input
                    value={btn.url || ''}
                    onChange={(e) => updateAt(idx, { url: e.target.value })}
                    required
                    placeholder="Redirect URL (https://...)"
                    className="mk-input w-full rounded-xl px-3 py-1.5 text-xs"
                  />
                )}

                {btn.type === 'PHONE_NUMBER' && (
                  <input
                    value={btn.phoneNumber || ''}
                    onChange={(e) => updateAt(idx, { phoneNumber: e.target.value })}
                    required
                    placeholder="Phone (+919876543210)"
                    className="mk-input w-full rounded-xl px-3 py-1.5 text-xs font-mono"
                  />
                )}

                {btn.type === 'QUICK_REPLY' && (
                  <input
                    value={btn.nextStepText || ''}
                    onChange={(e) => updateAt(idx, { nextStepText: e.target.value })}
                    placeholder="Next step message preview on click (optional)"
                    className="mk-input w-full rounded-xl px-3 py-1.5 text-xs"
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {buttons.length === 0 && (
        <button
          type="button"
          onClick={() => addButton('URL')}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--border-strong)] py-2 text-xs font-semibold text-[var(--fg-muted)] transition hover:border-[#00a884] hover:text-[#00a884]"
        >
          <Plus className="h-3.5 w-3.5" /> Click to add Footer Button (Redirect URL / Option / Call)
        </button>
      )}
    </div>
  );
}
