'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCheck,
  CornerUpLeft,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Lock,
  Mic,
  MoreVertical,
  Phone,
  RotateCcw,
  Smile,
  Video,
  Wifi,
} from 'lucide-react';
import { toast } from 'sonner';

export type PreviewMediaType = 'none' | 'image' | 'document' | 'video';

export interface PreviewButtonItem {
  type: 'URL' | 'QUICK_REPLY' | 'PHONE_NUMBER';
  text: string;
  url?: string;
  phoneNumber?: string;
  nextStepText?: string;
}

interface WhatsAppMobilePreviewProps {
  recipientLabel?: string;
  statusSubtitle?: string;
  mediaType?: PreviewMediaType;
  mediaUrl?: string;
  mediaFilename?: string;
  headerText?: string;
  bodyText: string;
  sampleValues?: string[];
  footerText?: string;
  buttons?: PreviewButtonItem[];
  captionLabel?: string;
}

export function WhatsAppMobilePreview({
  recipientLabel = '+919876543210',
  statusSubtitle = 'online',
  mediaType = 'none',
  mediaUrl = '',
  mediaFilename = 'Document_Report.pdf',
  headerText = '',
  bodyText,
  sampleValues = [],
  footerText = '',
  buttons = [],
  captionLabel = 'Real-Time Mobile Simulator · Live Meta Preview',
}: WhatsAppMobilePreviewProps) {
  const [simulatedTap, setSimulatedTap] = useState<{
    userReply: string;
    followUp?: string;
  } | null>(null);

  const renderedBody = useMemo(() => {
    let text = bodyText || 'Type your WhatsApp message to preview live...';
    if (sampleValues.length > 0) {
      text = text.replace(/\{\{(\d+)\}\}/g, (_, numStr: string) => {
        const idx = Number(numStr) - 1;
        const val = sampleValues[idx]?.trim();
        return val || `{{${numStr}}}`;
      });
    }
    return text;
  }, [bodyText, sampleValues]);

  const activeButtons = buttons.filter((b) => b.text.trim().length > 0).slice(0, 3);
  const cleanMediaUrl = mediaUrl.trim();

  const handleSimulatedButtonClick = (btn: PreviewButtonItem) => {
    if (btn.type === 'URL') {
      const target = (btn.url || '').trim();
      const normalized = target
        ? /^https?:\/\//i.test(target)
          ? target
          : `https://${target}`
        : '';
      if (normalized) {
        toast.success(`Redirect button clicked → Opening ${normalized}`);
        window.open(normalized, '_blank', 'noopener,noreferrer');
      } else {
        toast.info(`"${btn.text}" URL Redirect clicked (enter a URL to open link)`);
      }
      return;
    }

    if (btn.type === 'PHONE_NUMBER') {
      toast.info(`Call button clicked → ${btn.phoneNumber || 'Phone number'}`);
      return;
    }

    // QUICK_REPLY simulates customer clicking the button -> triggers reply + next step option!
    setSimulatedTap({
      userReply: btn.text,
      followUp:
        btn.nextStepText?.trim() ||
        `Thanks for choosing "${btn.text}"! A new option / response flow will be sent automatically.`,
    });
  };

  return (
    <div className="flex flex-col items-center">
      {/* Realistic Phone Bezel (matches localhost:5000 Dark + crisp Light styling) */}
      <div className="w-full max-w-[340px] rounded-[46px] border-4 border-slate-300 bg-slate-800 p-2.5 shadow-2xl ring-1 ring-black/20 dark:border-[#2a3942] dark:bg-[#1f2c34] dark:ring-black/40">
        {/* Top Phone Status Bar & Dynamic Island */}
        <div className="relative flex items-center justify-between px-5 pb-2 pt-1 text-[11px] font-bold text-white">
          <span className="font-mono">9:41</span>
          <div className="h-4 w-20 rounded-full bg-black flex items-center justify-end pr-2">
            <span className="h-2 w-2 rounded-full bg-[#111b21]" />
          </div>
          <div className="flex items-center gap-1.5 text-[10px]">
            <Wifi className="h-3 w-3" />
            <span className="inline-block h-2.5 w-4 rounded-xs border border-white/70 p-[1px]">
              <span className="block h-full w-3/4 bg-emerald-400" />
            </span>
          </div>
        </div>

        {/* Inner Screen */}
        <div className="overflow-hidden rounded-[34px] border border-black/15 bg-white dark:border-[#222e35] dark:bg-[#0b141a]">
          {/* WhatsApp Header */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 dark:border-[#222e35] dark:bg-[#202c33]">
            <div className="flex min-w-0 items-center gap-2">
              <ArrowLeft className="h-4 w-4 shrink-0 text-slate-600 dark:text-[#aebac1]" />
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[11px] font-black text-white">
                WA
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-extrabold text-slate-900 dark:text-white">
                  {recipientLabel || '+919876543210'}
                </p>
                <p className="text-[10px] font-semibold text-[#00a884]">{statusSubtitle}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2.5 text-slate-500 dark:text-[#aebac1]">
              <Video className="h-3.5 w-3.5" />
              <Phone className="h-3.5 w-3.5" />
              <MoreVertical className="h-3.5 w-3.5" />
            </div>
          </div>

          {/* WhatsApp Chat Canvas */}
          <div className="wa-chat-canvas flex min-h-[380px] max-h-[430px] flex-col justify-between overflow-y-auto p-3 custom-scrollbar">
            <div className="space-y-2.5">
              {/* Encryption Notice */}
              <div className="mx-auto max-w-[92%] rounded-xl border border-amber-500/25 bg-amber-50/95 px-2.5 py-1.5 text-center text-[9.5px] leading-snug text-amber-800 shadow-2xs dark:bg-[#182229]/90 dark:text-amber-200/90">
                <Lock className="mr-1 inline h-2.5 w-2.5" />
                Messages and calls are end-to-end encrypted. No one outside of this chat can read or listen to them.
              </div>

              {/* Outgoing Message Bubble */}
              <div className="ml-auto flex max-w-[92%] flex-col items-end">
                <div className="w-full overflow-hidden rounded-2xl rounded-tr-xs border border-[#bbf7d0] bg-[#d9fdd3] p-2.5 text-slate-900 shadow-xs dark:border-[#025144] dark:bg-[#005c4b] dark:text-white">
                  {/* Optional Media Header */}
                  {mediaType === 'image' && (
                    <div className="mb-2 overflow-hidden rounded-xl border border-black/10 bg-black/5 dark:border-emerald-600/30 dark:bg-[#0b141a]/60">
                      {cleanMediaUrl ? (
                        <img
                          src={cleanMediaUrl}
                          alt="Attachment preview"
                          className="h-32 w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-28 flex-col items-center justify-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <ImageIcon className="h-6 w-6" />
                          <span>Image Attachment Preview</span>
                        </div>
                      )}
                    </div>
                  )}

                  {mediaType === 'document' && (
                    <div className="mb-2 flex items-center gap-2.5 rounded-xl border border-black/10 bg-white/70 p-2.5 dark:border-emerald-600/30 dark:bg-[#0b141a]/60">
                      <FileText className="h-6 w-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-bold">
                          {mediaFilename || 'Document_Report.pdf'}
                        </p>
                        <p className="text-[9.5px] opacity-75">PDF Document</p>
                      </div>
                    </div>
                  )}

                  {mediaType === 'video' && (
                    <div className="mb-2 overflow-hidden rounded-xl border border-black/10 bg-black/10 dark:border-emerald-600/30 dark:bg-[#0b141a]/60">
                      {cleanMediaUrl ? (
                        <video
                          src={cleanMediaUrl}
                          controls
                          playsInline
                          className="h-32 w-full bg-black object-cover"
                        />
                      ) : (
                        <div className="flex h-28 flex-col items-center justify-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <Film className="h-6 w-6" />
                          <span>Video Attachment Preview</span>
                        </div>
                      )}
                    </div>
                  )}

                  {headerText.trim() && (
                    <p className="mb-1 text-xs font-extrabold">{headerText}</p>
                  )}

                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">
                    {renderedBody}
                  </p>

                  {footerText.trim() && (
                    <p className="mt-1.5 text-[10px] opacity-75">{footerText}</p>
                  )}

                  <div className="mt-1 flex items-center justify-end gap-1 text-[9.5px] font-semibold text-emerald-800/75 dark:text-emerald-100/85">
                    <span>10:45 PM</span>
                    <CheckCheck className="h-3 w-3 text-sky-500 dark:text-[#53bdeb]" />
                  </div>
                </div>

                {/* Interactive Footer Buttons right below the bubble */}
                {activeButtons.length > 0 && (
                  <div className="mt-1.5 w-full space-y-1">
                    {activeButtons.map((btn, idx) => (
                      <button
                        key={`${btn.type}-${idx}`}
                        type="button"
                        onClick={() => handleSimulatedButtonClick(btn)}
                        title={
                          btn.type === 'URL'
                            ? `Redirect to ${btn.url || 'URL'}`
                            : btn.type === 'PHONE_NUMBER'
                              ? `Call ${btn.phoneNumber || ''}`
                              : 'Simulate clicking Quick Reply option'
                        }
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#00a884] shadow-2xs transition hover:bg-emerald-50 active:scale-[0.99] dark:border-[#2a3942] dark:bg-[#202c33] dark:text-[#00a884] dark:hover:bg-[#2a3942]"
                      >
                        {btn.type === 'URL' ? (
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        ) : btn.type === 'PHONE_NUMBER' ? (
                          <Phone className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <CornerUpLeft className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">{btn.text}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Simulated Interactive Flow Response when a Quick Reply button is clicked */}
              {simulatedTap && (
                <div className="space-y-2 pt-1">
                  <div className="mr-auto max-w-[82%] rounded-2xl rounded-tl-xs border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 shadow-xs dark:border-[#2a3942] dark:bg-[#202c33] dark:text-white">
                    <p className="font-semibold">{simulatedTap.userReply}</p>
                    <p className="mt-0.5 text-right text-[9px] text-slate-400">10:45 PM</p>
                  </div>
                  {simulatedTap.followUp && (
                    <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-xs border border-[#bbf7d0] bg-[#d9fdd3] px-3 py-2 text-xs text-slate-900 shadow-xs dark:border-[#025144] dark:bg-[#005c4b] dark:text-white">
                      <p>{simulatedTap.followUp}</p>
                      <button
                        type="button"
                        onClick={() => setSimulatedTap(null)}
                        className="mt-1 inline-flex items-center gap-1 text-[9.5px] font-bold underline opacity-80"
                      >
                        <RotateCcw className="h-2.5 w-2.5" /> Reset interactive tap
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Composer Pill */}
          <div className="flex items-center gap-2 bg-slate-100 px-2.5 py-2 dark:bg-[#111b21]">
            <div className="flex flex-1 items-center gap-2 rounded-full bg-white px-3 py-1.5 text-xs text-slate-400 shadow-2xs dark:bg-[#202c33] dark:text-slate-500">
              <Smile className="h-4 w-4 shrink-0" />
              <span>Message</span>
            </div>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white">
              <Mic className="h-4 w-4" />
            </div>
          </div>
        </div>
      </div>

      {/* Caption Below Phone */}
      <p className="mt-3 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-[#8696a0]">
        <span className="h-2 w-2 rounded-full bg-[#00a884]" />
        {captionLabel}
      </p>
    </div>
  );
}
