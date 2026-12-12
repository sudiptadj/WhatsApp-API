'use client';

import React from 'react';
import { BellRing } from 'lucide-react';
import { NotificationToneCard } from '@/components/notification-tone-card';
import { useAuthSession } from '@/providers/auth-session-provider';

export default function NotificationTonesPage() {
  const { user } = useAuthSession();

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#00a884]/15 text-[#00a884]">
          <BellRing className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Notification Tones</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            {user?.role === 'ADMIN'
              ? 'Select your incoming message ringtone and upload custom tones for your team.'
              : 'Choose the incoming WhatsApp message ringtone for your workspace.'}
          </p>
        </div>
      </div>

      <NotificationToneCard />
    </div>
  );
}
