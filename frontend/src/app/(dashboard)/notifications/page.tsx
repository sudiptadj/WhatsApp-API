'use client';

import React, { useEffect, useState } from 'react';
import { Bell, Check } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface NotificationRow {
  id: string;
  title: string;
  body: string | null;
  readAt: string | null;
  createdAt: string;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationRow[]>([]);

  const load = async () => {
    const res = await apiFetch<NotificationRow[]>('/api/notifications').catch(() => []);
    setItems(res);
  };

  useEffect(() => {
    void load();
  }, []);

  const markRead = async (id: string) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    await load();
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Notifications</h1>
        <p className="text-sm text-[var(--fg-muted)]">Assignment & workspace alerts.</p>
      </div>
      <div className="space-y-2.5">
        {items.length === 0 ? (
          <div className="mk-card rounded-2xl p-8 text-center text-xs text-[var(--fg-muted)]">
            <Bell className="mx-auto mb-2 h-6 w-6 opacity-50" />
            No notifications yet.
          </div>
        ) : (
          items.map((n) => (
            <div key={n.id} className="mk-card flex items-center justify-between rounded-2xl p-4">
              <div>
                <p className="text-sm font-bold">{n.title}</p>
                {n.body && <p className="text-xs text-[var(--fg-muted)]">{n.body}</p>}
                <p className="mt-1 text-[10px] text-[var(--fg-muted)]">
                  {new Date(n.createdAt).toLocaleString()}
                </p>
              </div>
              {!n.readAt && (
                <button
                  type="button"
                  onClick={() => void markRead(n.id)}
                  className="mk-card-2 inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                >
                  <Check className="h-3.5 w-3.5" /> Mark Read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
