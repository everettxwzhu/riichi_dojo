import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Code2,
  Copy,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { LlmSettingsPublic, RdmpPacket } from '../types';

interface LlmShareModalProps {
  packet: RdmpPacket;
  /** Optional extra context when explaining a Mortal vs Akochan divergence */
  divergenceContext?: string;
  onClose: () => void;
}

export const LlmShareModal: React.FC<LlmShareModalProps> = ({ packet, divergenceContext, onClose }) => {
  const [tab, setTab] = useState<'coach' | 'prompt' | 'json'>('coach');
  const [copied, setCopied] = useState(false);

  // Direct LLM settings, dynamic model list & streaming state
  const [settings, setSettings] = useState<LlmSettingsPublic | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [provider, setProvider] = useState('deepseek');
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1');
  const [model, setModel] = useState('');
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const [streaming, setStreaming] = useState(false);
  const [answerText, setAnswerText] = useState('');
  const [reasoningText, setReasoningText] = useState('');
  const [streamError, setStreamError] = useState('');
  const [usedModel, setUsedModel] = useState('');
  const [followUp, setFollowUp] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const autoStartedRef = useRef(false);

  const startExplain = useCallback(
    async (extraQ?: string, modelOverride?: string) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setStreaming(true);
      setStreamError('');
      setAnswerText('');
      setReasoningText('');
      setUsedModel('');

      try {
        const chosenModel = (modelOverride !== undefined ? modelOverride : model).trim();
        const resp = await fetch('/api/llm/explain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rdmp_prompt: packet.prompt_markdown,
            extra_question: extraQ?.trim() || undefined,
            divergence_context: divergenceContext || undefined,
            model: chosenModel || undefined,
          }),
          signal: ctrl.signal,
        });
        if (!resp.ok || !resp.body) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buf = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payloadStr = line.slice(5).trim();
            if (!payloadStr) continue;
            try {
              const ev = JSON.parse(payloadStr);
              if (ev.type === 'meta') {
                setUsedModel(String(ev.model || ''));
              } else if (ev.type === 'delta' && ev.text) {
                setAnswerText((prev) => prev + String(ev.text));
              } else if (ev.type === 'reasoning' && ev.text) {
                setReasoningText((prev) => prev + String(ev.text));
              } else if (ev.type === 'error') {
                setStreamError(String(ev.error || '未知错误'));
              }
            } catch {
              // ignore malformed SSE fragment
            }
          }
        }
      } catch (e) {
        if ((e as Error)?.name !== 'AbortError') {
          setStreamError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        setStreaming(false);
      }
    },
    [packet.prompt_markdown, divergenceContext, model],
  );

  const refreshModels = useCallback(
    async (opts?: { provider?: string; base_url?: string; api_key?: string }) => {
      setFetchingModels(true);
      try {
        const res = await api.fetchLlmModels({
          provider: opts?.provider ?? provider,
          base_url: opts?.base_url ?? baseUrl,
          api_key: opts?.api_key !== undefined ? opts.api_key : apiKeyInput.trim() || undefined,
        });
        if (res.ok && res.models.length > 0) {
          setAvailableModels(res.models);
          return res.models;
        }
        if (!res.ok && res.error) {
          setTestResult({ ok: false, msg: res.error });
        }
        return [];
      } catch (e) {
        setTestResult({ ok: false, msg: e instanceof Error ? e.message : String(e) });
        return [];
      } finally {
        setFetchingModels(false);
      }
    },
    [provider, baseUrl, apiKeyInput],
  );

  // Load saved LLM settings on mount; auto-fetch models if empty, and auto-stream if configured!
  useEffect(() => {
    let active = true;
    api
      .getLlmSettings()
      .then(async (s) => {
        if (!active) return;
        setSettings(s);
        setProvider(s.provider);
        setBaseUrl(s.base_url);
        let chosen = s.model || '';
        const cached = s.cached_models || [];
        if (cached.length > 0) {
          setAvailableModels(cached);
          if (!chosen) chosen = cached[0];
        } else if (s.configured) {
          const fetched = await api
            .fetchLlmModels({ provider: s.provider, base_url: s.base_url })
            .catch(() => ({ ok: false, models: [] as string[] }));
          if (!active) return;
          if (fetched.ok && fetched.models.length > 0) {
            setAvailableModels(fetched.models);
            if (!chosen) chosen = fetched.models[0];
          }
        }
        setModel(chosen);
        if (!s.configured) {
          setShowSettings(true);
        } else if (!autoStartedRef.current) {
          autoStartedRef.current = true;
          startExplain(undefined, chosen);
        }
      })
      .catch(() => {
        if (active) setShowSettings(true);
      });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  const activePreset = settings?.presets.find((p) => p.id === provider);

  const modelChoices = useMemo(() => {
    const list = availableModels.length > 0 ? availableModels : activePreset?.suggested_models || [];
    if (model && !list.includes(model)) {
      return [model, ...list];
    }
    return list;
  }, [availableModels, activePreset, model]);

  const handleSelectPreset = (presetId: string) => {
    setProvider(presetId);
    const p = settings?.presets.find((x) => x.id === presetId);
    if (p && presetId !== 'custom') {
      setBaseUrl(p.base_url);
    }
    setAvailableModels([]);
    setModel('');
    setTestResult(null);
  };

  const handleSwitchModel = async (nextModel: string) => {
    setModel(nextModel);
    try {
      const updated = await api.setActiveLlmModel(nextModel);
      setSettings(updated);
    } catch {
      // ignore
    }
    if (settings?.configured && nextModel) {
      startExplain(followUp, nextModel);
    }
  };

  const handleSaveSettings = async (andExplain = false) => {
    setSavingSettings(true);
    setTestResult(null);
    try {
      const updated = await api.saveLlmSettings({
        provider,
        base_url: baseUrl,
        model,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
        cached_models: availableModels.length > 0 ? availableModels : undefined,
      });
      setSettings(updated);
      setApiKeyInput('');
      if (!updated.configured) {
        setTestResult({ ok: false, msg: '请填写 Base URL 与 API Key' });
        return;
      }
      let nextModel = model || updated.model;
      if (availableModels.length === 0) {
        const fetched = await refreshModels({ provider, base_url: baseUrl });
        if (fetched.length > 0 && !nextModel) {
          nextModel = fetched[0];
          setModel(nextModel);
        }
      }
      setShowSettings(false);
      if (andExplain) {
        startExplain(followUp, nextModel);
      }
    } catch (e) {
      setTestResult({ ok: false, msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      await api.saveLlmSettings({
        provider,
        base_url: baseUrl,
        model,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      });
      setApiKeyInput('');
      const fetched = await refreshModels({ provider, base_url: baseUrl });
      const chosen = model || fetched[0] || '';
      if (!model && chosen) setModel(chosen);
      const refreshed = await api.getLlmSettings();
      setSettings(refreshed);
      const res = await api.testLlmSettings(chosen || undefined);
      if (res.ok) {
        setTestResult({
          ok: true,
          msg: `连接成功（${res.model} · 共拉取 ${fetched.length} 个模型）：${res.reply}`,
        });
      } else {
        setTestResult({ ok: false, msg: res.error || '连接失败' });
      }
    } catch (e) {
      setTestResult({ ok: false, msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setTestingConn(false);
    }
  };

  const activeCopyText =
    tab === 'coach'
      ? answerText || packet.prompt_markdown
      : tab === 'prompt'
        ? divergenceContext
          ? `${packet.prompt_markdown}\n\n---\n【多引擎分歧补充信息】\n${divergenceContext}`
          : packet.prompt_markdown
        : JSON.stringify(packet.protocol_json, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeCopyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = activeCopyText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[840px] max-h-[90vh] flex flex-col bg-[#0f1b18] border border-emerald-600/50 rounded-2xl shadow-2xl text-stone-100 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-2 bg-black/25">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="font-bold text-sm text-white truncate">
                AI 教练深度解读（{packet.schema}）
              </h3>
            </div>
            <p className="text-[11px] text-stone-400 mt-0.5 truncate">{packet.summary}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Dynamic live model picker right inside modal header! */}
            {settings?.configured && (
              <div className="flex items-center gap-1">
                <select
                  value={model || usedModel}
                  onChange={(e) => handleSwitchModel(e.target.value)}
                  className="max-w-[200px] bg-[#182521] border border-emerald-500/45 rounded-lg px-2 py-1 text-[11px] font-mono text-emerald-100"
                  title="随时切换当前解读使用的模型"
                >
                  {modelChoices.length === 0 && <option value="">点击右侧拉取模型</option>}
                  {modelChoices.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={() => refreshModels()}
                  title="从接口重新拉取可用模型列表"
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-stone-300 cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setTab('coach');
                setShowSettings((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer ${
                showSettings
                  ? 'bg-emerald-600/35 border-emerald-400 text-emerald-100'
                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-stone-300'
              }`}
              title="配置 DeepSeek / Gemini / OpenAI / 本地 Ollama 接口"
            >
              <Settings className="w-3.5 h-3.5" />
              接口设置
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-stone-400 hover:text-white p-1 rounded cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Mode Tabs + Copy Button */}
        <div className="px-5 py-2.5 bg-emerald-950/35 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1 bg-black/40 p-0.5 rounded-lg border border-white/10">
            <button
              type="button"
              onClick={() => setTab('coach')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                tab === 'coach'
                  ? 'bg-emerald-600 text-white'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              AI 教练直连解读
            </button>
            <button
              type="button"
              onClick={() => setTab('prompt')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                tab === 'prompt'
                  ? 'bg-amber-600 text-white'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              手动粘贴 Prompt
            </button>
            <button
              type="button"
              onClick={() => setTab('json')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                tab === 'json'
                  ? 'bg-sky-600 text-white'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              RDMP JSON
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold shadow cursor-pointer transition-colors ${
              copied
                ? 'bg-emerald-500 text-white'
                : 'bg-amber-500 hover:bg-amber-400 text-stone-950'
            }`}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? '已复制' : tab === 'coach' && answerText ? '复制解读全文' : '复制协议'}
          </button>
        </div>

        {/* === TAB 1: DIRECT STREAMING LLM COACH === */}
        {tab === 'coach' ? (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Collapsible LLM Provider Settings Panel (No forced model lock!) */}
            {showSettings && (
              <div className="p-4 bg-[#0b1512] border-b border-emerald-700/40 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-200">
                    配置直连接口（只填 Base URL 与密钥，模型自动从接口拉取并随时切换）
                  </span>
                  {settings?.configured && (
                    <button
                      type="button"
                      onClick={() => setShowSettings(false)}
                      className="text-stone-400 hover:text-stone-200 underline cursor-pointer"
                    >
                      收起设置
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(settings?.presets || []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectPreset(p.id)}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                        provider === p.id
                          ? 'bg-emerald-600/80 border-emerald-400 text-white font-semibold'
                          : 'bg-black/35 border-white/10 text-stone-300 hover:bg-white/5'
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-stone-400 mb-1">API Base URL</label>
                    <input
                      type="text"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.deepseek.com/v1"
                      className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-mono text-stone-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-stone-400 mb-1">
                      API Key{' '}
                      {settings?.has_api_key && (
                        <span className="text-emerald-300 font-mono">（已存 {settings.api_key_masked}）</span>
                      )}
                    </label>
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        activePreset?.requires_key === false
                          ? 'Ollama 可留空'
                          : settings?.has_api_key
                            ? '留空则沿用已保存密钥'
                            : '粘贴 API Key (sk-...)'
                      }
                      className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-mono text-stone-100"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-[11px]">
                    {testResult && (
                      <span className={testResult.ok ? 'text-emerald-300' : 'text-red-300'}>
                        {testResult.msg}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={fetchingModels}
                      onClick={() => refreshModels()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-amber-200 cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw className={`w-3 h-3 ${fetchingModels ? 'animate-spin' : ''}`} />
                      拉取模型列表
                    </button>
                    <button
                      type="button"
                      disabled={testingConn}
                      onClick={handleTestConnection}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-stone-200 cursor-pointer disabled:opacity-40"
                    >
                      {testingConn ? '测试中…' : '测试连通性'}
                    </button>
                    <button
                      type="button"
                      disabled={savingSettings}
                      onClick={() => handleSaveSettings(true)}
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer disabled:opacity-40"
                    >
                      {savingSettings ? '保存中…' : '保存并立即解读'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Streaming Output Area */}
            <div className="flex-1 overflow-y-auto p-5 bg-[#0a1210] space-y-3">
              {divergenceContext && (
                <div className="bg-amber-950/35 border border-amber-500/40 rounded-xl px-3.5 py-2.5 text-xs text-amber-100 whitespace-pre-wrap">
                  <div className="font-bold text-amber-300 mb-1">双引擎分歧裁决模式</div>
                  {divergenceContext}
                </div>
              )}

              {streamError && (
                <div className="bg-red-950/60 border border-red-500/45 rounded-xl p-3.5 text-xs text-red-200 flex items-center justify-between gap-2">
                  <span>{streamError}</span>
                  <button
                    type="button"
                    onClick={() => setShowSettings(true)}
                    className="px-2.5 py-1 rounded bg-red-800/70 hover:bg-red-700 text-white shrink-0 cursor-pointer"
                  >
                    检查配置
                  </button>
                </div>
              )}

              {reasoningText && (
                <details className="bg-black/35 border border-white/10 rounded-xl px-3.5 py-2 text-[11px] text-stone-400">
                  <summary className="cursor-pointer font-semibold text-stone-300">
                    模型思考过程（点击展开 / 收起）
                  </summary>
                  <div className="mt-2 whitespace-pre-wrap leading-relaxed font-mono">{reasoningText}</div>
                </details>
              )}

              {answerText ? (
                <div className="text-[13px] text-stone-100 leading-relaxed whitespace-pre-wrap">
                  {answerText}
                  {streaming && <span className="inline-block w-2 h-4 bg-emerald-400 animate-pulse ml-1 align-middle" />}
                </div>
              ) : streaming ? (
                <div className="flex items-center gap-2.5 text-xs text-emerald-300 py-8 justify-center">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>正在使用 {model || usedModel || '所选模型'} 流式解读 Mortal 选择…</span>
                </div>
              ) : !showSettings ? (
                <div className="py-10 text-center space-y-3">
                  <div className="text-xs text-stone-400">
                    在右上角下拉选择任意模型，点击下方按钮立即流式解读。
                  </div>
                  <button
                    type="button"
                    onClick={() => startExplain(followUp)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    立即生成解读
                  </button>
                </div>
              ) : null}
            </div>

            {/* Bottom Follow-up Bar */}
            {settings?.configured && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  startExplain(followUp);
                }}
                className="px-4 py-3 border-t border-white/10 bg-[#0d1815] flex items-center gap-2"
              >
                <input
                  type="text"
                  value={followUp}
                  onChange={(e) => setFollowUp(e.target.value)}
                  placeholder="追问教练（如：如果我有 2 枚宝牌还应该兜牌吗？ / 为什么不直接立直？）"
                  className="flex-1 bg-black/45 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-stone-100"
                />
                {streaming ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    停止
                  </button>
                ) : (
                  <>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {answerText ? '重新 / 追问' : '解读'}
                    </button>
                    {answerText && (
                      <button
                        type="button"
                        onClick={() => {
                          setFollowUp('');
                          startExplain();
                        }}
                        title="重新生成解读"
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                )}
              </form>
            )}
          </div>
        ) : (
          <>
            <div className="px-5 py-2 text-[11px] text-emerald-300/85 bg-black/20 border-b border-white/5">
              协议内置由本地 Rust 引擎预计算的精确向听、进张枚数、宝牌及对立直者现物/筋/壁安全度，杜绝大模型算错牌。
            </div>
            <div className="flex-1 overflow-y-auto p-4 bg-[#0a1210]">
              <pre className="text-xs font-mono text-stone-200 whitespace-pre-wrap leading-relaxed select-all">
                {activeCopyText}
              </pre>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
