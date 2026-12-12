import React from 'react';
import { AuthSessionProvider } from '@/providers/auth-session-provider';
import { DashboardShell } from '@/components/layout/dashboard-shell';

export default function DashboardGroupLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthSessionProvider>
      <DashboardShell>{children}</DashboardShell>
    </AuthSessionProvider>
  );
}
