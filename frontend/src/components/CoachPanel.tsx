import React from 'react';
import { Brain, Eye, EyeOff, History, MessageSquareText, Sparkles } from 'lucide-react';
import type { CoachAdvice, EngineInfo, TableState } from '../types';
import { TileSvg } from './TileSvg';

interface CoachPanelProps {
  state: TableState | null;
  engines: EngineInfo[];
  peekedAdvice: CoachAdvice | null;
  peeking: boolean;
  exportingLlm?: boolean;
  onChangeCoachEngine: (engineId: string) => void;
  onChangeCoachMode: (mode: 'off' | 'peek' | 'live') => void;
  onPeek: () => void;
  onExportLlm: () => void;
  onSaveAndReview: () => void;
}

export const CoachPanel: React.FC<CoachPanelProps> = ({
  state,
  engines,
  peekedAdvice,
  peeking,
  exportingLlm = false,
  onChangeCoachEngine,
  onChangeCoachMode,
  onPeek,
  onExportLlm,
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

  return (
    <aside className="w-[290px] lg:w-[325px] shrink-0 h-full bg-[#101816] border-l border-emerald-900/60 flex flex-col text-stone-100">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Brain className="w-4 h-4 text-emerald-400" />
          <span className="font-bold text-sm">AI 实时指导</span>
        </div>
        {state && (
          <span className="text-[11px] font-mono text-stone-400">
            第 {state.step_id} 步
          </span>
        )}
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
          <div className="text-xs text-stone-400 text-center py-10">
            请先开始一局对局
          </div>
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

            {/* Candidate Bar List (mjai-reviewer style) */}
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
                        {c.q_value !== null && (
                          <span className="text-stone-300">Q {c.q_value.toFixed(2)}</span>
                        )}
                        {c.ev !== null && (
                          <span className="text-sky-300">PT {c.ev.toFixed(1)}</span>
                        )}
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
          </>
        ) : (
          <div className="text-xs text-stone-400 text-center py-10">
            {isMyTurn ? '正在计算实时建议…' : 'AI 思考出牌中，轮到你时将自动显示建议'}
          </div>
        )}
      </div>

      {/* Footer: LLM RDMP Export + Save Current Game for Review */}
      <div className="p-3 border-t border-white/10 bg-black/25 space-y-2">
        <button
          type="button"
          disabled={!state || exportingLlm}
          onClick={onExportLlm}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 shadow cursor-pointer"
          title="将当前局面 + Rust 精确牌效安全度 + Mortal Q值打包成 RDMP 协议，一键发给 Claude / GPT / DeepSeek 解读"
        >
          <MessageSquareText className="w-3.5 h-3.5" />
          {exportingLlm ? '正在打包局面协议…' : '复制局面给 LLM 解读 (RDMP)'}
        </button>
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
