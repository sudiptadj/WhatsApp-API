'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Zap } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { toast } from 'sonner';

interface AutomationRow {
  id: string;
  name: string;
  triggerType: string;
  isActive: boolean;
  executionCount: number;
}

export default function AutomationsPage() {
  const { can } = useAuthSession();
  const [items, setItems] = useState<AutomationRow[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState('keyword_match');
  const [keywords, setKeywords] = useState('price, order, help');

  const canWrite = can('automations', 'write');

  const load = useCallback(async () => {
    const res = await apiFetch<AutomationRow[]>('/api/automations').catch(() => []);
    setItems(res);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/automations', {
        method: 'POST',
        body: JSON.stringify({
          name,
          triggerType,
          isActive: true,
          triggerConfig: {
            keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean),
            match_type: 'contains',
          },
        }),
      });
      toast.success('Automation created');
      setShowNew(false);
      setName('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    }
  };

  const toggleActive = async (a: AutomationRow) => {
    if (!canWrite) return;
    await apiFetch(`/api/automations/${a.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !a.isActive }),
    });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">Automations</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            Trigger-based WhatsApp workflows on inbound messages, keywords & tags.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setShowNew(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" /> New Automation
          </button>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {items.map((a) => (
          <div key={a.id} className="mk-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
                <Zap className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold">{a.name}</h3>
                <p className="text-xs text-[var(--fg-muted)]">
                  Trigger: {a.triggerType} · Runs: {a.executionCount}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => void toggleActive(a)}
              className={`rounded-lg px-3 py-1 text-xs font-bold ${
                a.isActive
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-slate-500/15 text-[var(--fg-muted)]'
              }`}
            >
              {a.isActive ? 'Active' : 'Paused'}
            </button>
          </div>
        ))}
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card w-full max-w-md rounded-2xl p-6">
            <h3 className="text-base font-bold">New Automation</h3>
            <form onSubmit={handleCreate} className="mt-4 space-y-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Automation Name"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <select
                value={triggerType}
                onChange={(e) => setTriggerType(e.target.value)}
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              >
                <option value="keyword_match">Keyword Match</option>
                <option value="new_message_received">Every Inbound Message</option>
              </select>
              <input
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                placeholder="Keywords (comma separated)"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNew(false)}
                  className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white">
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
