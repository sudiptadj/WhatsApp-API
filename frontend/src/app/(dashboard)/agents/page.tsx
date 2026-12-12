'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Bot, Send, Settings2, Sparkles } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuthSession } from '@/providers/auth-session-provider';
import { toast } from 'sonner';

interface KbDoc {
  id: string;
  title: string;
  content: string;
  _count?: { chunks: number };
}

export default function AiAgentsPage() {
  const { can } = useAuthSession();
  const [tab, setTab] = useState<'playground' | 'setup' | 'knowledge' | 'usage'>('playground');

  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('gpt-4o-mini');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [autoReplyMax, setAutoReplyMax] = useState(3);

  const [prompt, setPrompt] = useState('');
  const [reply, setReply] = useState('');
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [docTitle, setDocTitle] = useState('');
  const [docContent, setDocContent] = useState('');
  const [totalTokens, setTotalTokens] = useState(0);

  const canWrite = can('ai_agents', 'write');

  const load = useCallback(async () => {
    try {
      const [cfg, kb, usage] = await Promise.all([
        apiFetch<{
          configured: boolean;
          provider?: string;
          model?: string;
          baseUrl?: string;
          systemPrompt?: string;
          isActive?: boolean;
          autoReplyEnabled?: boolean;
          autoReplyMaxPerConversation?: number;
        }>('/api/ai/config'),
        apiFetch<KbDoc[]>('/api/ai/knowledge'),
        apiFetch<{ totalTokens: number }>('/api/ai/usage'),
      ]);
      if (cfg.configured) {
        if (cfg.provider) setProvider(cfg.provider);
        if (cfg.model) setModel(cfg.model);
        if (cfg.baseUrl) setBaseUrl(cfg.baseUrl);
        if (cfg.systemPrompt) setSystemPrompt(cfg.systemPrompt);
        setIsActive(Boolean(cfg.isActive));
        setAutoReplyEnabled(Boolean(cfg.autoReplyEnabled));
        setAutoReplyMax(cfg.autoReplyMaxPerConversation ?? 3);
      }
      setDocs(kb);
      setTotalTokens(usage.totalTokens);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/ai/config', {
        method: 'PUT',
        body: JSON.stringify({
          provider,
          model,
          baseUrl: baseUrl || undefined,
          apiKey: apiKey || undefined,
          systemPrompt,
          isActive,
          autoReplyEnabled,
          autoReplyMaxPerConversation: autoReplyMax,
        }),
      });
      toast.success('AI configuration saved (BYO key encrypted)');
      setApiKey('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const handleTestPlayground = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ reply: string }>('/api/ai/playground', {
        method: 'POST',
        body: JSON.stringify({ prompt }),
      });
      setReply(res.reply);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Playground failed');
    }
  };

  const handleAddDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/ai/knowledge', {
      method: 'POST',
      body: JSON.stringify({ title: docTitle, content: docContent }),
    });
    setDocTitle('');
    setDocContent('');
    toast.success('Knowledge document indexed');
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">AI Reply Assistant & RAG</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            BYO OpenAI / Anthropic / OpenAI-Compatible assistant with automatic handover into Human Round-Robin.
          </p>
        </div>
        <div className="mk-card rounded-xl px-4 py-2 text-xs font-bold">
          Total Tokens Used: <span className="text-[var(--primary)]">{totalTokens.toLocaleString()}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['playground', 'setup', 'knowledge'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold capitalize ${
              tab === t ? 'bg-[var(--primary)] text-white' : 'mk-card text-[var(--fg-muted)]'
            }`}
          >
            {t === 'playground' && <Sparkles className="h-3.5 w-3.5" />}
            {t === 'setup' && <Settings2 className="h-3.5 w-3.5" />}
            {t === 'knowledge' && <BookOpen className="h-3.5 w-3.5" />}
            {t}
          </button>
        ))}
      </div>

      {tab === 'playground' && (
        <div className="mk-card max-w-2xl rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-[var(--primary)]" />
            <h2 className="text-base font-bold">Test AI Reply Playground</h2>
          </div>
          <form onSubmit={handleTestPlayground} className="flex flex-col sm:flex-row gap-2">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask a customer question..."
              required
              className="mk-input min-w-0 flex-1 rounded-xl px-3 py-2.5 text-sm"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2.5 text-xs font-bold text-white"
            >
              <Send className="h-3.5 w-3.5" /> Test
            </button>
          </form>
          {reply && (
            <div className="mk-card-2 rounded-xl p-4 text-sm whitespace-pre-wrap">{reply}</div>
          )}
        </div>
      )}

      {tab === 'setup' && (
        <form onSubmit={handleSaveConfig} className="mk-card max-w-2xl rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold">Provider & Auto-Reply Setup</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="mk-input rounded-xl px-3 py-2 text-sm"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="openai_compatible">OpenAI-Compatible</option>
            </select>
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Model (e.g. gpt-4o-mini)"
              className="mk-input rounded-xl px-3 py-2 text-sm"
            />
          </div>
          {provider === 'openai_compatible' && (
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="Base URL (e.g. https://api.groq.com/openai/v1)"
              className="mk-input w-full rounded-xl px-3 py-2 text-sm"
            />
          )}
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Paste API Key (AES-256-GCM encrypted at rest)"
            className="mk-input w-full rounded-xl px-3 py-2 text-sm"
          />
          <textarea
            rows={4}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="Custom system instructions..."
            className="mk-input w-full rounded-xl p-3 text-sm"
          />
          <div className="flex flex-wrap gap-6 text-xs font-semibold">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 accent-[var(--primary)]"
              />
              Enable AI Assistant
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoReplyEnabled}
                onChange={(e) => setAutoReplyEnabled(e.target.checked)}
                className="h-4 w-4 accent-[var(--primary)]"
              />
              Enable Auto-Reply Bot (Hands off to Round-Robin on completion)
            </label>
          </div>
          {canWrite && (
            <button
              type="submit"
              className="rounded-xl bg-[var(--primary)] px-5 py-2.5 text-xs font-bold text-white"
            >
              Save AI Configuration
            </button>
          )}
        </form>
      )}

      {tab === 'knowledge' && (
        <div className="grid gap-6 lg:grid-cols-2">
          {canWrite && (
            <form onSubmit={handleAddDoc} className="mk-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold">Add Knowledge Base Document</h3>
              <input
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="Document Title (e.g. Return Policy)"
                required
                className="mk-input w-full rounded-xl px-3 py-2 text-sm"
              />
              <textarea
                rows={6}
                value={docContent}
                onChange={(e) => setDocContent(e.target.value)}
                placeholder="Paste FAQs, shipping rules, or product info..."
                required
                className="mk-input w-full rounded-xl p-3 text-sm"
              />
              <button
                type="submit"
                className="rounded-xl bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
              >
                Save & Index
              </button>
            </form>
          )}
          <div className="space-y-3">
            {docs.map((d) => (
              <div key={d.id} className="mk-card rounded-2xl p-4">
                <p className="text-sm font-bold">{d.title}</p>
                <p className="mt-1 line-clamp-3 text-xs text-[var(--fg-muted)]">{d.content}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
