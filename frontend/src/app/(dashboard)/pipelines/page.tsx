'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { GitBranch, Plus } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { toast } from 'sonner';

interface DealItem {
  id: string;
  stageId: string;
  title: string;
  value: number;
  currency: string;
  status: string;
  contact?: { id: string; name: string | null } | null;
}

interface StageItem {
  id: string;
  name: string;
  color: string;
  position: number;
}

interface PipelineItem {
  id: string;
  name: string;
  stages: StageItem[];
  deals: DealItem[];
}

export default function PipelinesPage() {
  const { can } = useAuthSession();
  const [pipelines, setPipelines] = useState<PipelineItem[]>([]);
  const [activeId, setActiveId] = useState('');
  const [showNewDeal, setShowNewDeal] = useState(false);
  const [dealTitle, setDealTitle] = useState('');
  const [dealValue, setDealValue] = useState(1500);
  const [stageId, setStageId] = useState('');

  const canWrite = can('pipelines', 'write');

  const load = useCallback(async () => {
    try {
      const list = await apiFetch<PipelineItem[]>('/api/pipelines');
      setPipelines(list);
      if (list.length > 0 && !activeId) {
        setActiveId(list[0].id);
        setStageId(list[0].stages[0]?.id ?? '');
      }
    } catch {
      // ignore
    }
  }, [activeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = pipelines.find((p) => p.id === activeId) ?? pipelines[0];

  const handleCreateDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active) return;
    try {
      await apiFetch('/api/pipelines/deals', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: active.id,
          stageId: stageId || active.stages[0]?.id,
          title: dealTitle,
          value: dealValue,
        }),
      });
      toast.success('Deal created');
      setDealTitle('');
      setShowNewDeal(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    }
  };

  const handleMoveStage = async (dealId: string, nextStageId: string) => {
    if (!canWrite) return;
    await apiFetch(`/api/pipelines/deals/${dealId}`, {
      method: 'PATCH',
      body: JSON.stringify({ stageId: nextStageId }),
    });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Sales Pipelines</h1>
          <p className="text-sm text-[var(--fg-muted)]">Kanban deal stages & conversion tracking.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={active?.id ?? ''}
            onChange={(e) => setActiveId(e.target.value)}
            className="mk-input rounded-xl px-3 py-2 text-xs font-semibold"
          >
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {canWrite && (
            <button
              type="button"
              onClick={() => setShowNewDeal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" /> New Deal
            </button>
          )}
        </div>
      </div>

      {active && (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {active.stages.map((st) => {
            const stageDeals = active.deals.filter((d) => d.stageId === st.id);
            const stageTotal = stageDeals.reduce((s, d) => s + d.value, 0);
            return (
              <div
                key={st.id}
                className="mk-card w-[82vw] sm:w-72 shrink-0 rounded-2xl p-3.5"
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: st.color }} />
                    <h3 className="text-xs font-bold">{st.name}</h3>
                    <span className="rounded bg-[var(--card-2)] px-1.5 py-0.5 text-[10px]">
                      {stageDeals.length}
                    </span>
                  </div>
                  <span className="text-[11px] font-bold text-[var(--fg-muted)]">
                    ₹{stageTotal.toLocaleString()}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {stageDeals.map((d) => (
                    <div key={d.id} className="mk-card-2 rounded-xl p-3 text-xs">
                      <p className="font-bold">{d.title}</p>
                      <p className="mt-1 font-mono text-[var(--primary)] font-semibold">
                        ₹{d.value.toLocaleString()}
                      </p>
                      {d.contact?.name && (
                        <p className="mt-1 text-[11px] text-[var(--fg-muted)]">{d.contact.name}</p>
                      )}
                      {canWrite && (
                        <select
                          value={d.stageId}
                          onChange={(e) => void handleMoveStage(d.id, e.target.value)}
                          className="mk-input mt-2 w-full rounded-lg px-2 py-1 text-[11px]"
                        >
                          {active.stages.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              Move → {opt.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showNewDeal && active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="mk-card w-full max-w-md rounded-2xl p-6">
            <div className="flex flex-wrap items-center gap-2">
              <GitBranch className="h-5 w-5 text-[var(--primary)]" />
              <h3 className="text-base font-bold">New Deal</h3>
            </div>
            <form onSubmit={handleCreateDeal} className="mt-4 space-y-3">
              <input
                value={dealTitle}
                onChange={(e) => setDealTitle(e.target.value)}
                placeholder="Deal Title"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={dealValue}
                onChange={(e) => setDealValue(Number(e.target.value))}
                placeholder="Value"
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <select
                value={stageId}
                onChange={(e) => setStageId(e.target.value)}
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {active.stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewDeal(false)}
                  className="mk-card-2 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white">
                  Create Deal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
