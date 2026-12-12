'use client';

import React from 'react';
import { Palette } from 'lucide-react';
import { AppearanceCard } from '@/components/appearance-card';

export default function AppearancePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)]">
          <Palette className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Appearance</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            Set your personal Light/Dark theme and accent color — saved individually for your account.
          </p>
        </div>
      </div>

      <AppearanceCard />
    </div>
  );
}
