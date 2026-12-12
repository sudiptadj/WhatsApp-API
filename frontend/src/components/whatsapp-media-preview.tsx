'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  MapPin,
  Maximize2,
  Music,
  User,
  X,
} from 'lucide-react';

export interface MediaPreviewTarget {
  url: string;
  contentType: string;
  mediaType?: string | null;
  filename: string;
}

export interface MediaMessageLike {
  id: string;
  contentType: string;
  contentText: string | null;
  mediaUrl: string | null;
  mediaType?: string | null;
  interactivePayload?: Record<string, unknown> | null;
}

function getExtFromUrlOrName(nameOrUrl: string): string {
  const clean = nameOrUrl.split('?')[0].split('#')[0];
  const dot = clean.lastIndexOf('.');
  if (dot === -1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

export function getMediaFilename(m: MediaMessageLike): string {
  const payloadName =
    m.interactivePayload && typeof m.interactivePayload.filename === 'string'
      ? m.interactivePayload.filename
      : null;
  if (payloadName) return payloadName;
  if (m.contentText && !m.contentText.startsWith('[')) {
    const ext = getExtFromUrlOrName(m.contentText);
    if (ext) return m.contentText;
  }
  if (m.mediaUrl) {
    const tail = m.mediaUrl.split('?')[0].split('/').pop();
    if (tail && tail.includes('.')) return tail;
  }
  const mime = (m.mediaType || '').split(';')[0].trim().toLowerCase();
  const extMap: Record<string, string> = {
    'application/pdf': 'document.pdf',
    'image/jpeg': 'image.jpg',
    'image/png': 'image.png',
    'image/webp': 'sticker.webp',
    'video/mp4': 'video.mp4',
    'audio/ogg': 'voice-note.ogg',
    'audio/mpeg': 'audio.mp3',
    'audio/mp4': 'voice-note.m4a',
  };
  return extMap[mime] || `${m.contentType || 'file'}`;
}

export function classifyPreviewKind(target: {
  contentType: string;
  mediaType?: string | null;
  filename: string;
  url: string;
}): 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'other' {
  const mime = (target.mediaType || '').split(';')[0].trim().toLowerCase();
  const ext = getExtFromUrlOrName(target.filename) || getExtFromUrlOrName(target.url);

  if (target.contentType === 'image' || mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext)) {
    return 'image';
  }
  if (target.contentType === 'video' || mime.startsWith('video/') || ['mp4', 'webm', '3gp', 'mov'].includes(ext)) {
    return 'video';
  }
  if (target.contentType === 'audio' || mime.startsWith('audio/') || ['ogg', 'opus', 'mp3', 'm4a', 'aac', 'wav', 'amr'].includes(ext)) {
    return 'audio';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    ['txt', 'csv', 'json', 'log', 'md', 'xml'].includes(ext)
  ) {
    return 'text';
  }
  return 'other';
}

function getDownloadHref(url: string): string {
  if (url.startsWith('/api/whatsapp/media/')) {
    return url.includes('?') ? `${url}&download=1` : `${url}?download=1`;
  }
  return url;
}

export function MediaAttachmentBubble({
  message,
  isCustomer,
  onPreview,
}: {
  message: MediaMessageLike;
  isCustomer: boolean;
  onPreview: (target: MediaPreviewTarget) => void;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const [mediaBroken, setMediaBroken] = useState(false);

  useEffect(() => {
    setImgBroken(false);
    setMediaBroken(false);
  }, [message.mediaUrl]);

  if (message.contentType === 'location' && message.interactivePayload) {
    const lat = message.interactivePayload.latitude;
    const lng = message.interactivePayload.longitude;
    const name = typeof message.interactivePayload.name === 'string' ? message.interactivePayload.name : null;
    const addr = typeof message.interactivePayload.address === 'string' ? message.interactivePayload.address : null;
    const mapsUrl =
      lat !== undefined && lng !== undefined
        ? `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`
        : null;

    return (
      <div className="mb-2 rounded-xl border border-black/10 bg-black/10 p-2.5 text-xs">
        <div className="flex items-center gap-2 font-semibold">
          <MapPin className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{name || 'Shared Location'}</span>
        </div>
        {addr && <p className="mt-1 opacity-80">{addr}</p>}
        {mapsUrl && (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 font-semibold underline"
          >
            Open in Google Maps <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    );
  }

  if (message.contentType === 'contacts' && message.interactivePayload) {
    const contacts = Array.isArray(message.interactivePayload.contacts)
      ? (message.interactivePayload.contacts as Array<{
          name?: { formatted_name?: string };
          phones?: Array<{ phone?: string }>;
        }>)
      : [];
    return (
      <div className="mb-2 space-y-1.5 rounded-xl border border-black/10 bg-black/10 p-2.5 text-xs">
        {contacts.map((c, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <User className="h-4 w-4 shrink-0 opacity-80" />
            <div>
              <p className="font-semibold">{c.name?.formatted_name || 'Contact'}</p>
              {c.phones?.[0]?.phone && <p className="font-mono opacity-80">{c.phones[0].phone}</p>}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (!message.mediaUrl) return null;

  const filename = getMediaFilename(message);
  const kind = classifyPreviewKind({
    contentType: message.contentType,
    mediaType: message.mediaType,
    filename,
    url: message.mediaUrl,
  });

  const target: MediaPreviewTarget = {
    url: message.mediaUrl,
    contentType: message.contentType,
    mediaType: message.mediaType,
    filename,
  };

  if (kind === 'image') {
    if (imgBroken) {
      return (
        <div className="mb-2 flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
          <ImageIcon className="h-5 w-5 shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Image preview unavailable</p>
            <p className="text-[11px] opacity-75">
              Meta media could not be downloaded (check WhatsApp token in Settings).
            </p>
          </div>
        </div>
      );
    }
    return (
      <div className="group relative mb-2">
        <button
          type="button"
          onClick={() => onPreview(target)}
          className="block overflow-hidden rounded-xl focus:outline-none"
          title="Click to preview full image"
        >
          <img
            src={message.mediaUrl}
            alt={filename}
            onError={() => setImgBroken(true)}
            className="max-h-64 max-w-full rounded-xl object-cover transition group-hover:opacity-90"
          />
          <span className="absolute right-2 top-2 rounded-lg bg-black/60 p-1.5 text-white opacity-0 transition group-hover:opacity-100">
            <Maximize2 className="h-3.5 w-3.5" />
          </span>
        </button>
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <div className="mb-2 space-y-1.5">
        {mediaBroken ? (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
            <Film className="h-4 w-4 text-amber-400" />
            <span>Video unavailable ({filename})</span>
          </div>
        ) : (
          <video
            controls
            playsInline
            preload="metadata"
            src={message.mediaUrl}
            onError={() => setMediaBroken(true)}
            className="max-h-64 w-full rounded-xl bg-black"
          />
        )}
        <div className="flex items-center gap-3 text-[11px]">
          <button
            type="button"
            onClick={() => onPreview(target)}
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            <Maximize2 className="h-3 w-3" /> Preview
          </button>
          <a
            href={getDownloadHref(message.mediaUrl)}
            download={filename}
            className="inline-flex items-center gap-1 underline"
          >
            <Download className="h-3 w-3" /> Download
          </a>
        </div>
      </div>
    );
  }

  if (kind === 'audio') {
    return (
      <div className="mb-2 max-w-full space-y-1.5 overflow-hidden rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-black/15 p-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold opacity-90">
          <Music className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{filename}</span>
        </div>
        {mediaBroken ? (
          <div className="flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>Audio could not load in browser.</span>
          </div>
        ) : (
          <audio
            controls
            preload="metadata"
            src={message.mediaUrl}
            onError={() => setMediaBroken(true)}
            className="h-9 w-full sm:w-56 max-w-full"
          />
        )}
        <div className="flex items-center gap-3 text-[11px]">
          <button
            type="button"
            onClick={() => onPreview(target)}
            className="inline-flex items-center gap-1 underline opacity-90 hover:opacity-100"
          >
            <Maximize2 className="h-3 w-3" /> Open Player
          </button>
          <a
            href={getDownloadHref(message.mediaUrl)}
            download={filename}
            className="inline-flex items-center gap-1 underline opacity-90 hover:opacity-100"
          >
            <Download className="h-3 w-3" /> Download
          </a>
        </div>
      </div>
    );
  }

  // Document card (PDF, Word, Excel, PowerPoint, Text, CSV, ZIP, etc.)
  const ext = (getExtFromUrlOrName(filename) || 'FILE').toUpperCase();
  const isSheet = ['XLS', 'XLSX', 'CSV'].includes(ext);
  const isZip = ['ZIP', 'RAR', '7Z'].includes(ext);

  return (
    <div
      className={`mb-2 rounded-xl border p-3 text-xs ${
        isCustomer
          ? 'border-slate-200 dark:border-[#2a3942] bg-slate-50 dark:bg-[#111b21]'
          : 'border-emerald-700/20 dark:border-white/20 bg-black/5 dark:bg-black/15'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#00a884]/20 text-[#00a884]">
          {isSheet ? (
            <FileSpreadsheet className="h-5 w-5" />
          ) : isZip ? (
            <FileArchive className="h-5 w-5" />
          ) : (
            <FileText className="h-5 w-5" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{filename}</p>
          <span className="mt-0.5 inline-block rounded bg-black/10 dark:bg-black/25 px-1.5 py-0.5 text-[10px] font-bold tracking-wider">
            {ext}
          </span>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onPreview(target)}
          className="inline-flex items-center gap-1 rounded-lg bg-black/10 dark:bg-white/15 px-2.5 py-1 text-[11px] font-semibold hover:bg-black/15 dark:hover:bg-white/25"
        >
          <Maximize2 className="h-3 w-3" /> Preview
        </button>
        <a
          href={message.mediaUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-lg bg-black/5 dark:bg-white/10 px-2.5 py-1 text-[11px] font-semibold hover:bg-black/10 dark:hover:bg-white/20"
        >
          <ExternalLink className="h-3 w-3" /> Open
        </a>
        <a
          href={getDownloadHref(message.mediaUrl)}
          download={filename}
          className="inline-flex items-center gap-1 rounded-lg bg-black/5 dark:bg-white/10 px-2.5 py-1 text-[11px] font-semibold hover:bg-black/10 dark:hover:bg-white/20"
        >
          <Download className="h-3 w-3" /> Download
        </a>
      </div>
    </div>
  );
}

export function MediaPreviewModal({
  target,
  onClose,
}: {
  target: MediaPreviewTarget | null;
  onClose: () => void;
}) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);

  const kind = target ? classifyPreviewKind(target) : null;

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  useEffect(() => {
    setTextContent(null);
    setTextError(null);
    if (!target || kind !== 'text') return;

    let cancelled = false;
    fetch(target.url, { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((txt) => {
        if (!cancelled) setTextContent(txt);
      })
      .catch((err) => {
        if (!cancelled) setTextError(err instanceof Error ? err.message : 'Unable to load preview');
      });

    return () => {
      cancelled = true;
    };
  }, [target, kind]);

  if (!target || !kind) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="mk-card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{target.filename}</p>
            <p className="text-[11px] text-[var(--fg-muted)]">
              {target.mediaType || target.contentType.toUpperCase()}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={target.url}
              target="_blank"
              rel="noreferrer"
              className="mk-card-2 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open
            </a>
            <a
              href={getDownloadHref(target.url)}
              download={target.filename}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 py-1.5 text-xs font-bold text-white"
            >
              <Download className="h-3.5 w-3.5" /> Download
            </a>
            <button
              type="button"
              onClick={onClose}
              className="mk-card-2 rounded-xl p-1.5 text-[var(--fg-muted)] hover:text-[var(--fg)]"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-black/30 p-4">
          {kind === 'image' && (
            <img
              src={target.url}
              alt={target.filename}
              className="max-h-[76vh] max-w-full rounded-xl object-contain"
            />
          )}

          {kind === 'video' && (
            <video
              controls
              autoPlay
              playsInline
              src={target.url}
              className="max-h-[76vh] w-full rounded-xl bg-black"
            />
          )}

          {kind === 'audio' && (
            <div className="mk-card w-full max-w-md rounded-2xl p-6 text-center space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--primary)]/20 text-[var(--primary)]">
                <Music className="h-7 w-7" />
              </div>
              <p className="text-sm font-semibold">{target.filename}</p>
              <audio controls autoPlay src={target.url} className="w-full" />
            </div>
          )}

          {kind === 'pdf' && (
            <iframe
              src={target.url}
              title={target.filename}
              className="h-[76vh] w-full rounded-xl border border-[var(--border)] bg-white"
            />
          )}

          {kind === 'text' && (
            <div className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
              {textError ? (
                <p className="text-xs text-red-400">{textError}</p>
              ) : textContent === null ? (
                <p className="text-xs text-[var(--fg-muted)]">Loading text preview...</p>
              ) : (
                <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap font-mono text-xs">
                  {textContent}
                </pre>
              )}
            </div>
          )}

          {kind === 'other' && (
            <div className="mk-card max-w-md rounded-2xl p-6 text-center space-y-3">
              <FileText className="mx-auto h-10 w-10 text-[var(--primary)]" />
              <p className="text-sm font-bold">{target.filename}</p>
              <p className="text-xs text-[var(--fg-muted)]">
                This binary document format cannot be rendered inline by the browser. Click Download
                to open it with your system app.
              </p>
              <a
                href={getDownloadHref(target.url)}
                download={target.filename}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
              >
                <Download className="h-4 w-4" /> Download File
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
