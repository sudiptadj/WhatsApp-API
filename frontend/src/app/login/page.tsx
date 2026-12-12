'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AlertTriangle, KeyRound, Lock, Moon, ShieldAlert, Sun, UserCheck } from 'lucide-react';
import { hasModulePermission, type AuthUserDTO } from '@meadowkart/shared';
import { apiFetch, setStoredToken } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { toast } from 'sonner';

function LoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reason = searchParams.get('reason');
  const { mode, toggleMode } = useTheme();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Mandatory Expired Password Reset State
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [resetPrompt, setResetPrompt] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const redirectAfterAuth = (user?: AuthUserDTO) => {
    const canSeeDashboard =
      user &&
      hasModulePermission(
        user.role,
        user.permissions,
        'dashboard',
        'read',
        Boolean(user.pendingAdminApproval),
      );
    router.replace(canSeeDashboard ? '/dashboard' : '/inbox');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) return;
    setSubmitting(true);
    setLoginError('');
    try {
      const res = await apiFetch<{
        accessToken?: string;
        user?: AuthUserDTO;
        requiresPasswordReset?: boolean;
        message?: string;
        resetToken?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });

      if (res.requiresPasswordReset && res.resetToken) {
        setResetToken(res.resetToken);
        setResetPrompt(
          res.message || 'Your password has expired. Please create a new password to continue.',
        );
        setNewPassword('');
        setConfirmPassword('');
        setResetError('');
        return;
      }

      if (res.accessToken) {
        setStoredToken(res.accessToken);
        redirectAfterAuth(res.user);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      setLoginError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetExpiredPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetToken) return;
    if (newPassword.length < 6) {
      setResetError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setResetError('New password and confirmation do not match.');
      return;
    }
    setResetting(true);
    setResetError('');
    try {
      const res = await apiFetch<{ accessToken: string; user?: AuthUserDTO }>(
        '/api/auth/reset-expired-password',
        {
          method: 'POST',
          body: JSON.stringify({ resetToken, newPassword }),
        },
      );
      setStoredToken(res.accessToken);
      toast.success('Password updated successfully');
      redirectAfterAuth(res.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Password update failed';
      setResetError(msg);
      toast.error(msg);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="relative flex min-h-[100dvh] flex-col justify-center overflow-hidden bg-[var(--bg)] px-4 py-14 sm:py-10">
      {/* Subtle Ambient Glow */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[44rem] -translate-x-1/2 rounded-full bg-[var(--primary)]/20 blur-3xl" />

      {/* Top Right Theme Switch */}
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <button
          type="button"
          onClick={toggleMode}
          className="mk-card flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-[var(--fg)] transition hover:border-[var(--primary)]"
        >
          {mode === 'dark' ? (
            <>
              <Sun className="h-4 w-4 text-[var(--accent-gold)]" />
              Light Mode
            </>
          ) : (
            <>
              <Moon className="h-4 w-4 text-[var(--primary)]" />
              Dark Mode
            </>
          )}
        </button>
      </div>

      <div className="relative mx-auto w-full max-w-md">
        <div className="mk-card rounded-3xl p-6 sm:p-8">
          {/* Logo Header */}
          <div className="flex flex-col items-center text-center">
            <img
              src="/brand/meadow-logo.jpg"
              alt="MeadowKart Logo"
              className="h-20 w-20 rounded-2xl object-cover shadow-xl ring-2 ring-[var(--accent-gold)]"
            />
            <div className="mt-4 flex items-center gap-2">
              <h1 className="text-2xl font-extrabold tracking-tight text-[var(--fg)]">
                MeadowKart CRM
              </h1>
            </div>
            <p className="mt-1 text-xs font-medium text-[var(--fg-muted)]">
              app.meadowkart.com · WhatsApp Business Workspace
            </p>
          </div>

          {reason && (
            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {reason === 'SECOND_LOGIN_ATTEMPT'
                  ? 'You were logged out because your account signed in on another device.'
                  : reason === 'FORCE_LOGOUT'
                    ? 'Your session was ended by an Administrator.'
                    : 'Your session ended. Please sign in again.'}
              </span>
            </div>
          )}

          {resetToken ? (
            <div className="mt-6 space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-400"
              >
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-extrabold">Create New Password</p>
                  <p className="mt-0.5 font-semibold">{resetPrompt}</p>
                </div>
              </div>

              {resetError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs font-semibold text-red-400"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{resetError}</span>
                </div>
              )}

              <form onSubmit={handleResetExpiredPassword} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[var(--fg-muted)]" />
                    <input
                      type="password"
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password (min 6 chars)"
                      required
                      className="mk-input w-full rounded-xl py-2.5 pl-10 pr-4 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[var(--fg-muted)]" />
                    <input
                      type="password"
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      required
                      className="mk-input w-full rounded-xl py-2.5 pl-10 pr-4 text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={resetting}
                  className="w-full rounded-xl bg-[var(--primary)] py-3 text-sm font-bold text-white shadow-lg shadow-[var(--primary)]/25 transition hover:bg-[var(--primary-hover)] disabled:opacity-60"
                >
                  {resetting ? 'Updating Password...' : 'Save New Password & Continue'}
                </button>
              </form>
            </div>
          ) : (
            <>
              {loginError && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs font-semibold text-red-400"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Username or Email ID
                  </label>
                  <div className="relative">
                    <UserCheck className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[var(--fg-muted)]" />
                    <input
                      type="text"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Enter admin-assigned Username or Email"
                      required
                      className="mk-input w-full rounded-xl py-2.5 pl-10 pr-4 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[var(--fg-muted)]" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      required
                      className="mk-input w-full rounded-xl py-2.5 pl-10 pr-4 text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !hydrated}
                  className="mt-2 w-full rounded-xl bg-[var(--primary)] py-3 text-sm font-bold text-white shadow-lg shadow-[var(--primary)]/25 transition hover:bg-[var(--primary-hover)] disabled:opacity-60"
                >
                  {!hydrated ? 'Loading...' : submitting ? 'Signing in...' : 'Sign In to Workspace'}
                </button>
              </form>
            </>
          )}

          <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--card-2)] p-3 text-center text-[11px] text-[var(--fg-muted)]">
            Agent accounts are provisioned by your <strong className="text-[var(--fg)]">Admin</strong>. Public self-signup is disabled.
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginInner />
    </Suspense>
  );
}
