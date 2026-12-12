'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, Check, Music, Play, ShieldCheck, Trash2, Upload, Volume2, VolumeX } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import {
  DEFAULT_BUILTIN_TONES,
  playNotificationTone,
  type BuiltInToneItem,
  type CustomToneItem,
} from '@/lib/notification-sound';
import { toast } from 'sonner';

export function NotificationToneSelectorCard({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const { user, socket, refreshMe } = useAuthSession();
  const [builtInTones, setBuiltInTones] = useState<BuiltInToneItem[]>(DEFAULT_BUILTIN_TONES);
  const [customTones, setCustomTones] = useState<CustomToneItem[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>(user?.notificationToneKey || 'builtin:chime');
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{
        selectedToneKey: string;
        builtInTones: BuiltInToneItem[];
        customTones: CustomToneItem[];
      }>('/api/notification-tones');
      setSelectedKey(res.selectedToneKey || 'builtin:chime');
      setBuiltInTones(res.builtInTones ?? DEFAULT_BUILTIN_TONES);
      setCustomTones(res.customTones ?? []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  useEffect(() => {
    if (!socket) return;
    const reload = () => void load();
    socket.on('tones:updated', reload);
    socket.on('tone:preference_updated', reload);
    return () => {
      socket.off('tones:updated', reload);
      socket.off('tone:preference_updated', reload);
    };
  }, [socket, load]);

  const handleSelectTone = async (toneKey: string) => {
    setSavingKey(toneKey);
    try {
      await apiFetch('/api/notification-tones/preference', {
        method: 'PUT',
        body: JSON.stringify({ toneKey }),
      });
      setSelectedKey(toneKey);
      playNotificationTone(toneKey, customTones);
      await refreshMe();
      toast.success('Notification tone updated for your account');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save tone');
    } finally {
      setSavingKey(null);
    }
  };

  const allOptions: Array<{ key: string; name: string }> = [
    ...customTones.map((t) => ({
      key: `custom:${t.id}`,
      name: t.name,
    })),
    ...builtInTones.map((t) => ({
      key: t.key,
      name: t.name,
    })),
  ];

  return (
    <div className="mk-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
            <BellRing className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-bold">Message Notification Tone</h2>
            <p className="text-xs text-[var(--fg-muted)]">
              Select which sound plays when a new WhatsApp message arrives for you.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => playNotificationTone(selectedKey, customTones)}
          className="mk-card-2 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold hover:border-[var(--primary)]"
        >
          {selectedKey === 'mute' ? (
            <VolumeX className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          ) : (
            <Volume2 className="h-3.5 w-3.5 text-[var(--primary)]" />
          )}
          Test Active
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {allOptions.map((opt) => {
          const active = selectedKey === opt.key;
          return (
            <div
              key={opt.key}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                active
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)]'
                  : 'border-[var(--border)] bg-[var(--card-2)]'
              }`}
            >
              <button
                type="button"
                disabled={savingKey === opt.key}
                onClick={() => void handleSelectTone(opt.key)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                    active
                      ? 'border-[var(--primary)] bg-[var(--primary)] text-white'
                      : 'border-[var(--border)]'
                  }`}
                >
                  {active && <Check className="h-3 w-3" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[var(--fg)]">{opt.name}</p>
                </div>
              </button>

              {opt.key !== 'mute' && (
                <button
                  type="button"
                  onClick={() => playNotificationTone(opt.key, customTones)}
                  title="Preview tone"
                  className="shrink-0 rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--card)] hover:text-[var(--fg)]"
                >
                  <Play className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AdminToneUploadCard({ onChanged }: { onChanged?: () => void }) {
  const { user, socket } = useAuthSession();
  const [customTones, setCustomTones] = useState<CustomToneItem[]>([]);
  const [toneName, setToneName] = useState('');
  const [toneFile, setToneFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ customTones: CustomToneItem[] }>('/api/notification-tones');
      setCustomTones(res.customTones ?? []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (user?.role === 'ADMIN') void load();
  }, [user?.role, load]);

  useEffect(() => {
    if (!socket || user?.role !== 'ADMIN') return;
    const reload = () => void load();
    socket.on('tones:updated', reload);
    return () => {
      socket.off('tones:updated', reload);
    };
  }, [socket, user?.role, load]);

  if (user?.role !== 'ADMIN') return null;

  const handleUploadTone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toneFile) return;
    const form = new FormData();
    form.append('file', toneFile);
    if (toneName.trim()) form.append('name', toneName.trim());

    setUploading(true);
    try {
      const created = await apiFetch<CustomToneItem>('/api/notification-tones', {
        method: 'POST',
        body: form,
      });
      setToneName('');
      setToneFile(null);
      toast.success(`Uploaded notification tone "${created.name}"`);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteTone = async (id: string, name: string) => {
    try {
      await apiFetch(`/api/notification-tones/${id}`, { method: 'DELETE' });
      toast.success(`Deleted "${name}"`);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div className="mk-card rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Upload className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-bold">Upload Notification Tone</h2>
            <p className="text-xs text-[var(--fg-muted)]">
              Upload custom audio files (.mp3, .wav, .ogg, .m4a) for all team members to choose from.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-400">
          <ShieldCheck className="h-3 w-3" /> Admin Only
        </span>
      </div>

      <form onSubmit={handleUploadTone} className="space-y-2.5">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <input
            value={toneName}
            onChange={(e) => setToneName(e.target.value)}
            placeholder="Tone name (e.g. Meadow Alert)"
            className="mk-input w-full rounded-xl px-3 py-2 text-xs"
          />
          <label className="mk-card-2 flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold hover:border-[var(--primary)]">
            <span className="truncate">
              {toneFile ? toneFile.name : 'Select audio file (.mp3, .wav, .ogg)'}
            </span>
            <Upload className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
            <input
              type="file"
              accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.opus"
              className="hidden"
              onChange={(e) => setToneFile(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={!toneFile || uploading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white transition hover:bg-[var(--primary-hover)] disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" />
          {uploading ? 'Uploading...' : 'Upload Notification Tone'}
        </button>
      </form>

      <div className="space-y-2">
        <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
          Uploaded Custom Tones ({customTones.length})
        </p>
        {customTones.length === 0 ? (
          <p className="text-xs text-[var(--fg-muted)]">
            No custom tones uploaded yet.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {customTones.map((t) => (
              <div
                key={t.id}
                className="mk-card-2 flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Music className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />
                  <span className="truncate font-semibold">{t.name}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => playNotificationTone(`custom:${t.id}`, customTones)}
                    title="Preview uploaded tone"
                    className="rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--card)] hover:text-[var(--fg)]"
                  >
                    <Play className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTone(t.id, t.name)}
                    title="Delete uploaded tone"
                    className="rounded-lg p-1.5 text-red-400 hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function NotificationToneCard() {
  const { user } = useAuthSession();
  const [refreshSignal, setRefreshSignal] = useState(0);

  return (
    <div className={`grid gap-6 ${user?.role === 'ADMIN' ? 'lg:grid-cols-2' : ''}`}>
      <NotificationToneSelectorCard refreshSignal={refreshSignal} />
      {user?.role === 'ADMIN' && (
        <AdminToneUploadCard onChanged={() => setRefreshSignal((s) => s + 1)} />
      )}
    </div>
  );
}
