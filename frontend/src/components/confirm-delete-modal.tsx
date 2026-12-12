'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, Loader2, ShieldCheck, Trash2, X } from 'lucide-react';

export interface ConfirmDeleteModalProps {
  open: boolean;
  title?: string;
  subtitle: string;
  itemLabel?: string;
  itemSubLabel?: string;
  /** Clear explanation of exactly what WILL be deleted or changed. */
  deletedSummary: string | string[];
  /** Clear explanation of what WILL NOT be deleted or how active data is preserved. */
  preservedSummary?: string | string[];
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

function renderLines(value: string | string[]) {
  if (Array.isArray(value)) {
    return (
      <ul className="mt-1 space-y-1 text-left">
        {value.map((line, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-80" />
            <span>{line}</span>
          </li>
        ))}
      </ul>
    );
  }
  return <p className="mt-1 font-medium">{value}</p>;
}

export function ConfirmDeleteModal({
  open,
  title = 'Are you sure?',
  subtitle,
  itemLabel,
  itemSubLabel,
  deletedSummary,
  preservedSummary,
  confirmLabel = 'Yes, Delete',
  cancelLabel = 'No, Cancel',
  loading = false,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-modal-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel();
      }}
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-red-500/35 bg-[var(--card)] p-6 shadow-2xl shadow-red-950/30">
        {/* Subtle top ambient accent bar */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-red-500/60 via-rose-400 to-amber-500/60" />

        <button
          type="button"
          disabled={loading}
          onClick={onCancel}
          aria-label="Close confirmation"
          className="absolute right-4 top-4 rounded-xl p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--card-2)] hover:text-[var(--fg)] disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-red-500/35 bg-gradient-to-br from-red-500/20 to-rose-500/10 text-red-400 shadow-inner">
            <Trash2 className="h-7 w-7" />
          </div>

          <h3
            id="confirm-delete-modal-title"
            className="mt-4 text-lg font-extrabold tracking-tight text-[var(--fg)]"
          >
            {title}
          </h3>
          <p className="mt-1 text-xs font-semibold text-[var(--fg-muted)]">{subtitle}</p>

          {(itemLabel || itemSubLabel) && (
            <div className="mt-3 inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card-2)] px-3.5 py-1 text-xs font-extrabold text-[var(--fg)]">
              {itemLabel && <span className="truncate max-w-[230px]">{itemLabel}</span>}
              {itemLabel && itemSubLabel && <span className="opacity-40">·</span>}
              {itemSubLabel && (
                <span className="font-mono text-[11px] font-semibold text-[var(--fg-muted)]">
                  {itemSubLabel}
                </span>
              )}
            </div>
          )}

          {/* Impact: What gets deleted */}
          <div className="mt-4 w-full rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-left text-xs leading-relaxed text-red-300">
            <div className="flex items-center gap-1.5 font-extrabold uppercase tracking-wider text-[10px] text-red-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>What gets deleted</span>
            </div>
            <div className="text-[var(--fg)]/90">{renderLines(deletedSummary)}</div>
          </div>

          {/* Safety: What stays intact */}
          {preservedSummary && (
            <div className="mt-2.5 w-full rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-left text-xs leading-relaxed text-emerald-300">
              <div className="flex items-center gap-1.5 font-extrabold uppercase tracking-wider text-[10px] text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>What stays safe</span>
              </div>
              <div className="text-[var(--fg)]/90">{renderLines(preservedSummary)}</div>
            </div>
          )}
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="mk-card-2 rounded-xl border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold text-[var(--fg)] transition hover:border-[var(--fg-muted)] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onConfirm()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm shadow-red-600/30 transition hover:bg-red-700 disabled:opacity-50"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
