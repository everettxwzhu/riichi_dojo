import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Brain,
  Eye,
  EyeOff,
  History,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Settings,
  Sparkles,
  Square,
} from 'lucide-react';
import { api } from '../api';
import type { CoachAdvice, EngineInfo, TableState } from '../types';
import { TileSvg } from './TileSvg';

interface CoachPanelProps {
  state: TableState | null;
  engines: EngineInfo[];
  peekedAdvice: CoachAdvice | null;
  peeking: boolean;
  exportingLlm?: boolean;
  llmConfigured?: boolean;
  llmModelName?: string;
  onChangeCoachEngine: (engineId: string) => void;
  onChangeCoachMode: (mode: 'off' | 'peek' | 'live') => void;
  onPeek: () => void;
  onExportLlm: () => void;
  onOpenLlmSettings?: () => void;
  onSaveAndReview: () => void;
}

export const CoachPanel: React.FC<CoachPanelProps> = ({
  state,
  engines,
  peekedAdvice,
  peeking,
  exportingLlm = false,
  llmConfigured = false,
  llmModelName = '',
  onChangeCoachEngine,
  onChangeCoachMode,
  onPeek,
  onExportLlm,
  onOpenLlmSettings,
  onSaveAndReview,
}) => {
  const availableEngines = engines.filter((e) => e.available);
  const activeAdvice =
    state?.coach_mode === 'live'
      ? state.coach_advice
      : state?.coach_mode === 'peek'
        ? peekedAdvice
        : null;

  const isMyTurn = Boolean(state && state.status === 'playing' && state.legal_actions.length > 0);

  // Inline live streaming LLM coach explanation right inside the sidebar (doesn't cover the board!)
  const [inlineText, setInlineText] = useState('');
  const [inlineStepId, setInlineStepId] = useState<number>(-1);
  const [inlineStreaming, setInlineStreaming] = useState(false);
  const [inlineError, setInlineError] = useState('');
  const [coachModels, setCoachModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState(llmModelName);
  const [fetchingModels, setFetchingModels] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!llmConfigured) return;
    api
      .getLlmSettings()
      .then(async (s) => {
        const cached = s.cached_models || [];
        if (cached.length > 0) {
          setCoachModels(cached);
          setSelectedModel(s.model || cached[0]);
        } else {
          setSelectedModel(s.model || '');
          const fetched = await api.fetchLlmModels().catch(() => ({ ok: false, models: [] as string[] }));
          if (fetched.ok && fetched.models.length > 0) {
            setCoachModels(fetched.models);
            setSelectedModel((cur) => cur || fetched.models[0]);
          }
        }
      })
      .catch(() => {});
  }, [llmConfigured, llmModelName]);

  const handleRefreshCoachModels = async () => {
    setFetchingModels(true);
    try {
      const res = await api.fetchLlmModels();
      if (res.ok && res.models.length > 0) {
        setCoachModels(res.models);
        setSelectedModel((cur) => (cur && res.models.includes(cur) ? cur : res.models[0]));
      }
    } finally {
      setFetchingModels(false);
    }
  };

  // Clear inline explanation automatically when game advances to a new turn
  useEffect(() => {
    if (state && state.step_id !== inlineStepId && inlineStepId !== -1) {
      abortRef.current?.abort();
      setInlineStreaming(false);
      setInlineText('');
      setInlineError('');
      setInlineStepId(-1);
    }
  }, [state?.step_id, inlineStepId]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const handleInlineExplain = async () => {
    if (!state) return;
    if (!llmConfigured && onOpenLlmSettings) {
      onOpenLlmSettings();
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setInlineStepId(state.step_id);
    setInlineStreaming(true);
    setInlineError('');
    setInlineText('');
    try {
      const pkt = await api.getLiveLlmPacket(state.game_id);
      const resp = await fetch('/api/llm/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rdmp_prompt: pkt.prompt_markdown, model: selectedModel || undefined }),
        signal: ctrl.signal,
      });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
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
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const ev = JSON.parse(payload);
            if (ev.type === 'delta' && ev.text) {
              setInlineText((prev) => prev + String(ev.text));
            } else if (ev.type === 'error') {
              setInlineError(String(ev.error || '解读失败'));
            }
          } catch {
            // ignore
          }
        }
      }
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        setInlineError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setInlineStreaming(false);
    }
  };

  return (
    <aside className="w-[295px] lg:w-[330px] shrink-0 h-full bg-[#101816] border-l border-emerald-900/60 flex flex-col text-stone-100">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Brain className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-bold text-sm truncate">AI 实时指导</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenLlmSettings && (
            <button
              type="button"
              onClick={onOpenLlmSettings}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                llmConfigured
                  ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-200'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/45 text-amber-200'
              }`}
              title="配置直连 LLM 教练（DeepSeek / Gemini / OpenAI / Ollama）"
            >
              <Settings className="w-3 h-3" />
              {llmConfigured ? 'LLM 已连' : '配 LLM'}
            </button>
          )}
          {state && <span className="text-[11px] font-mono text-stone-400">#{state.step_id}</span>}
        </div>
      </div>

      {/* Controls: Advisor Engine + Mode */}
      <div className="p-3.5 border-b border-white/10 space-y-3 bg-black/20">
        <div>
          <label className="block text-[11px] text-stone-400 mb-1">指导引擎（可中途随时切换）</label>
          <select
            value={state?.coach_engine || 'mortal'}
            onChange={(e) => onChangeCoachEngine(e.target.value)}
            className="w-full bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100 focus:outline-none focus:border-emerald-400"
          >
            {availableEngines.map((eng) => (
              <option key={eng.id} value={eng.id}>
                {eng.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-1 bg-black/40 p-1 rounded-lg border border-white/10">
          {(
            [
              ['live', '实时显示'],
              ['peek', '点击偷看'],
              ['off', '关闭'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeCoachMode(mode)}
              className={`py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                state?.coach_mode === mode
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Advice Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {!state ? (
          <div className="text-xs text-stone-400 text-center py-10">请先开始一局对局</div>
        ) : state.coach_mode === 'off' ? (
          <div className="flex flex-col items-center justify-center text-center py-12 text-stone-400 gap-2">
            <EyeOff className="w-7 h-7 opacity-40" />
            <div className="text-xs">实时指导已关闭</div>
            <div className="text-[11px] text-stone-500">切到「实时显示」或「点击偷看」即可查看引擎评估</div>
          </div>
        ) : state.coach_mode === 'peek' && !activeAdvice ? (
          <div className="flex flex-col items-center justify-center text-center py-10 gap-3">
            <div className="text-xs text-stone-400">
              {isMyTurn ? '轮到你决策了，需要偷看 AI 建议吗？' : '等待轮到你出牌或鸣牌…'}
            </div>
            <button
              type="button"
              disabled={!isMyTurn || peeking}
              onClick={onPeek}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white shadow cursor-pointer"
            >
              <Eye className="w-4 h-4" />
              {peeking ? '分析中…' : '偷看本手建议'}
            </button>
          </div>
        ) : activeAdvice ? (
          <>
            {/* Top Recommendation Card */}
            <div className="bg-emerald-950/50 border border-emerald-500/40 rounded-xl p-3">
              <div className="flex items-center justify-between text-[11px] text-emerald-300/90 mb-1">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Sparkles className="w-3.5 h-3.5" />
                  首选推荐
                </span>
                <span className="font-mono text-stone-400">{activeAdvice.elapsed_ms} ms</span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {typeof activeAdvice.candidates[0]?.mjai?.pai === 'string' && (
                    <TileSvg pai={activeAdvice.candidates[0].mjai.pai} size="sm" />
                  )}
                  <div>
                    <div className="text-base font-bold text-white">{activeAdvice.best_label}</div>
                    <div className="text-[11px] text-stone-400">{activeAdvice.note}</div>
                  </div>
                </div>
                {activeAdvice.candidates[0] && (
                  <div className="text-right">
                    <div className="text-sm font-mono font-bold text-emerald-300">
                      {(activeAdvice.candidates[0].prob * 100).toFixed(0)}%
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Candidate Bar List */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-stone-400 px-0.5">
                <span>候选动作评估</span>
                <span>
                  {activeAdvice.candidates[0]?.q_value !== null
                    ? 'Q值 / 推荐度'
                    : activeAdvice.candidates[0]?.ev !== null
                      ? '期望PT / 铳率'
                      : '推荐度'}
                </span>
              </div>

              {activeAdvice.candidates.map((c, idx) => {
                const pai = typeof c.mjai?.pai === 'string' ? c.mjai.pai : null;
                const pct = Math.max(2, Math.round(c.prob * 100));
                return (
                  <div
                    key={`${c.action_key}-${idx}`}
                    className={`rounded-lg px-2.5 py-2 border ${
                      idx === 0
                        ? 'bg-emerald-900/25 border-emerald-500/40'
                        : 'bg-black/25 border-white/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs mb-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {pai && <TileSvg pai={pai} size="xs" />}
                        <span className={`truncate ${idx === 0 ? 'font-bold text-white' : 'text-stone-200'}`}>
                          {c.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                        {c.q_value !== null && <span className="text-stone-300">Q {c.q_value.toFixed(2)}</span>}
                        {c.ev !== null && <span className="text-sky-300">PT {c.ev.toFixed(1)}</span>}
                        {c.deal_in_prob !== null && c.deal_in_prob > 0.001 && (
                          <span className="text-red-300" title="当前打该牌放铳率">
                            铳 {(c.deal_in_prob * 100).toFixed(1)}%
                          </span>
                        )}
                        <span className={idx === 0 ? 'text-emerald-300 font-bold' : 'text-stone-400'}>
                          {(c.prob * 100).toFixed(0)}%
                        </span>
                      </div>
                    </div>
                    <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          idx === 0 ? 'bg-emerald-400' : 'bg-stone-400/70'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Inline Live Streaming LLM Explanation right inside Coach sidebar */}
            {(inlineText || inlineStreaming || inlineError) && (
              <div className="bg-black/40 border border-amber-500/40 rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-amber-300 font-bold">
                  <span>AI 教练本手解读{llmModelName ? `（${llmModelName}）` : ''}</span>
                  <button
                    type="button"
                    onClick={onExportLlm}
                    className="text-emerald-300 hover:underline font-normal cursor-pointer"
                  >
                    追问 / RDMP ↗
                  </button>
                </div>
                {inlineError && <div className="text-[11px] text-red-300">{inlineError}</div>}
                <div className="text-[11.5px] text-stone-200 leading-relaxed whitespace-pre-wrap max-h-[220px] overflow-y-auto">
                  {inlineText || (
                    <span className="inline-flex items-center gap-1.5 text-emerald-300">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      正在流式解读本手…
                    </span>
                  )}
                  {inlineStreaming && inlineText && (
                    <span className="inline-block w-1.5 h-3.5 bg-amber-400 animate-pulse ml-0.5 align-middle" />
                  )}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="text-xs text-stone-400 text-center py-10">
            {isMyTurn ? '正在计算实时建议…' : 'AI 思考出牌中，轮到你时将自动显示建议'}
          </div>
        )}
      </div>

      {/* Footer: Dynamic Model Picker + Inline Direct LLM Explain + Modal Follow-up + Save & Review */}
      <div className="p-3 border-t border-white/10 bg-black/25 space-y-2">
        {llmConfigured && (
          <div className="flex items-center gap-1">
            <select
              value={selectedModel}
              onChange={(e) => {
                setSelectedModel(e.target.value);
                api.setActiveLlmModel(e.target.value).catch(() => {});
              }}
              className="flex-1 min-w-0 bg-[#182521] border border-white/15 rounded-lg px-2 py-1 text-[11px] font-mono text-stone-100"
              title="随时切换实时解读使用的大模型"
            >
              {coachModels.length === 0 && (
                <option value={selectedModel}>{selectedModel || '点击右侧拉取模型'}</option>
              )}
              {coachModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={fetchingModels}
              onClick={handleRefreshCoachModels}
              title="重新拉取模型列表"
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-stone-300 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3 h-3 ${fetchingModels ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}
        <div className="grid grid-cols-3 gap-1.5">
          {inlineStreaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              停止流式解读
            </button>
          ) : (
            <button
              type="button"
              disabled={!state}
              onClick={handleInlineExplain}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 shadow cursor-pointer"
              title="直连 LLM 在右侧栏直接流式解读当前手牌与 Mortal 选择"
            >
              <Bot className="w-3.5 h-3.5" />
              {llmConfigured ? '本手流式解读' : '配置 LLM 解读'}
            </button>
          )}
          <button
            type="button"
            disabled={!state || exportingLlm}
            onClick={onExportLlm}
            className="inline-flex items-center justify-center gap-1 py-2 rounded-lg text-[11px] font-semibold bg-white/5 hover:bg-white/15 border border-white/10 text-stone-200 cursor-pointer disabled:opacity-40"
            title="打开弹窗追问或复制 RDMP 协议"
          >
            <MessageSquareText className="w-3.5 h-3.5 text-amber-300" />
            追问
          </button>
        </div>

        <button
          type="button"
          disabled={!state}
          onClick={onSaveAndReview}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 disabled:opacity-40 text-stone-100 border border-white/10 cursor-pointer"
        >
          <History className="w-3.5 h-3.5 text-emerald-400" />
          保存当前对局并进入复盘
        </button>
      </div>
    </aside>
  );
};
