'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Background, Controls, ReactFlow, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Plus, Workflow } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { toast } from 'sonner';

interface FlowSummary {
  id: string;
  name: string;
  isActive: boolean;
  runCount: number;
}

interface FlowDetail extends FlowSummary {
  nodes: Array<{
    id: string;
    nodeKey: string;
    nodeType: string;
    label: string | null;
    config: { next_node_key?: string; text?: string };
    positionX: number;
    positionY: number;
  }>;
}

export default function FlowsPage() {
  const { can } = useAuthSession();
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [selected, setSelected] = useState<FlowDetail | null>(null);
  const [newName, setNewName] = useState('');
  const [keywords, setKeywords] = useState('start, menu');

  const canWrite = can('flows', 'write');

  const loadList = useCallback(async () => {
    const rows = await apiFetch<FlowSummary[]>('/api/flows').catch(() => []);
    setFlows(rows);
  }, []);

  const openFlow = async (id: string) => {
    const f = await apiFetch<FlowDetail>(`/api/flows/${id}`);
    setSelected(f);
  };

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = await apiFetch<FlowDetail>('/api/flows', {
      method: 'POST',
      body: JSON.stringify({
        name: newName.trim(),
        triggerConfig: { keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean) },
      }),
    });
    setNewName('');
    setSelected(created);
    await loadList();
    toast.success('Flow created with Start → Welcome → Human Handoff');
  };

  const toggleActive = async () => {
    if (!selected || !canWrite) return;
    const updated = await apiFetch<FlowDetail>(`/api/flows/${selected.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !selected.isActive }),
    });
    setSelected(updated);
    await loadList();
  };

  const rfNodes: Node[] = (selected?.nodes ?? []).map((n) => ({
    id: n.nodeKey,
    position: { x: n.positionX, y: n.positionY },
    data: { label: `${n.label || n.nodeType} (${n.nodeType})` },
  }));

  const rfEdges: Edge[] = (selected?.nodes ?? [])
    .filter((n) => n.config?.next_node_key)
    .map((n) => ({
      id: `${n.nodeKey}->${n.config.next_node_key}`,
      source: n.nodeKey,
      target: String(n.config.next_node_key),
      animated: true,
    }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Visual Conversation Flows</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            Interactive node-graph bot flows with clean handoff into Human Round-Robin.
          </p>
        </div>
        {canWrite && (
          <form onSubmit={handleCreate} className="flex w-full flex-wrap gap-2 sm:w-auto">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New Flow Name"
              className="mk-input min-w-[140px] flex-1 rounded-xl px-3 py-2 text-xs sm:flex-none"
            />
            <input
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="Keywords"
              className="mk-input min-w-[110px] flex-1 rounded-xl px-3 py-2 text-xs sm:w-36 sm:flex-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" /> Create Flow
            </button>
          </form>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="mk-card rounded-2xl p-4 space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--fg-muted)]">
            Flows ({flows.length})
          </h2>
          {flows.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => void openFlow(f.id)}
              className={`mk-card-2 flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs ${
                selected?.id === f.id ? 'ring-2 ring-[var(--primary)]' : ''
              }`}
            >
              <span className="flex items-center gap-2 font-bold">
                <Workflow className="h-4 w-4 text-[var(--primary)]" /> {f.name}
              </span>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                  f.isActive ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-500/15 text-[var(--fg-muted)]'
                }`}
              >
                {f.isActive ? 'Active' : 'Draft'}
              </span>
            </button>
          ))}
        </div>

        <div className="mk-card rounded-2xl p-4 lg:col-span-2">
          {!selected ? (
            <div className="flex h-80 items-center justify-center text-xs text-[var(--fg-muted)]">
              Select or create a Flow to inspect its visual node graph.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">{selected.name}</h3>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => void toggleActive()}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                      selected.isActive
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'bg-[var(--primary)] text-white'
                    }`}
                  >
                    {selected.isActive ? 'Active (Click to Pause)' : 'Activate Flow'}
                  </button>
                )}
              </div>
              <div className="h-80 w-full overflow-hidden rounded-xl border border-[var(--border)]">
                <ReactFlow nodes={rfNodes} edges={rfEdges} fitView>
                  <Background />
                  <Controls />
                </ReactFlow>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
