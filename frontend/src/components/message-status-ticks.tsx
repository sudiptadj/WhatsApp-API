'use client';

import React from 'react';
import { AlertTriangle, Check, CheckCheck, Clock } from 'lucide-react';

interface MessageStatusTicksProps {
  status?: string | null;
  errorTitle?: string | null;
  /** Render compactly inside conversation sidebar lists */
  compact?: boolean;
  /** Optional readable label alongside the tick icon */
  showLabel?: boolean;
}

export function MessageStatusTicks({
  status,
  errorTitle,
  compact = false,
  showLabel = false,
}: MessageStatusTicksProps) {
  const st = (status || 'sent').toLowerCase();
  const iconSize = compact ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5';

  if (st === 'failed') {
    if (compact) {
      return (
        <span title={errorTitle || 'Delivery failed'} className="inline-flex shrink-0 items-center text-red-500">
          <AlertTriangle className="h-3 w-3" />
        </span>
      );
    }
    return (
      <span
        title={errorTitle || 'Delivery failed'}
        className="inline-flex items-center gap-0.5 rounded bg-red-500/20 px-1.5 py-0.5 font-bold text-red-700 dark:text-red-200"
      >
        <AlertTriangle className="h-2.5 w-2.5" /> Failed
      </span>
    );
  }

  if (st === 'sending' || st === 'pending') {
    return (
      <span title="Sending..." className="inline-flex shrink-0 items-center gap-1 opacity-75">
        <Clock className="h-3 w-3" />
        {showLabel && <span>Sending</span>}
      </span>
    );
  }

  if (st === 'read') {
    return (
      <span
        title="Read (2 Blue Ticks)"
        className="inline-flex shrink-0 items-center gap-1 font-bold text-[#0284c7] dark:text-[#38bdf8]"
      >
        <CheckCheck className={iconSize} strokeWidth={2.75} />
        {showLabel && <span className="uppercase">Read</span>}
      </span>
    );
  }

  if (st === 'delivered') {
    return (
      <span
        title="Delivered (2 Grey Ticks)"
        className="inline-flex shrink-0 items-center gap-1 text-slate-500 dark:text-slate-300"
      >
        <CheckCheck className={iconSize} strokeWidth={2.3} />
        {showLabel && <span className="uppercase">Delivered</span>}
      </span>
    );
  }

  // Default: single grey tick ('sent')
  return (
    <span
      title="Sent (1 Grey Tick)"
      className="inline-flex shrink-0 items-center gap-1 text-slate-500 dark:text-slate-300/80"
    >
      <Check className={iconSize} strokeWidth={2.3} />
      {showLabel && <span className="uppercase">Sent</span>}
    </span>
  );
}

export function RecipientStatusBadge({ status }: { status?: string | null }) {
  const st = (status || 'pending').toLowerCase();

  if (st === 'read') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#53bdeb]/35 bg-[#53bdeb]/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#0284c7] dark:text-[#53bdeb]">
        <CheckCheck className="h-3 w-3" strokeWidth={2.5} />
        Read
      </span>
    );
  }

  if (st === 'delivered') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-slate-400/30 bg-slate-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-slate-600 dark:text-slate-200">
        <CheckCheck className="h-3 w-3" strokeWidth={2.2} />
        Delivered
      </span>
    );
  }

  if (st === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-emerald-600 dark:text-emerald-400">
        <Check className="h-3 w-3" strokeWidth={2.3} />
        Sent
      </span>
    );
  }

  if (st === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-red-500">
        <AlertTriangle className="h-3 w-3" />
        Failed
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-amber-500">
      <Clock className="h-3 w-3" />
      Pending
    </span>
  );
}
