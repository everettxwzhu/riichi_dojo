import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  EyeOff,
  GitBranch,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import type { EngineInfo, RdmpPacket, ReplayData, ReplayMeta, ReviewDecisionPoint, ReviewReport } from '../types';
import { LlmShareModal } from './LlmShareModal';
import { MahjongTable } from './MahjongTable';
import { TileSvg } from './TileSvg';

interface ReviewWorkspaceProps {
  engines: EngineInfo[];
  initialReplayId?: string | null;
  onTakeover?: (replayId: string, eventIndex: number, humanSeat: number) => Promise<void> | void;
}

const SEVERITY_META = {
  good: { label: '一致', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  inaccuracy: { label: '缓手', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  mistake: { label: '疑问手', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  blunder: { label: '恶手', cls: 'bg-red-500/25 text-red-300 border-red-500/50' },
};

export const ReviewWorkspace: React.FC<ReviewWorkspaceProps> = ({
  engines,
  initialReplayId,
  onTakeover,
}) => {
  const [replays, setReplays] = useState<ReplayMeta[]>([]);
  const [selectedId, setSelectedId] = useState<string>(initialReplayId || '');
  const [replay, setReplay] = useState<ReplayData | null>(null);
  const [frameIdx, setFrameIdx] = useState(0);
  const [perspectiveSeat, setPerspectiveSeat] = useState(0);
  const [revealAll, setRevealAll] = useState(true);

  const reviewEngines = useMemo(
    () => engines.filter((e) => e.available && e.supports_review),
    [engines],
  );
  const [reviewEngineId, setReviewEngineId] = useState<string>(
    reviewEngines[0]?.id || 'mortal',
  );
  const [report, setReport] = useState<ReviewReport | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState('');
  const [onlyMistakes, setOnlyMistakes] = useState(false);

  // Cache reports by (replayId, engineId, seat) + sequence guard against out-of-order responses
  const reportCacheRef = useRef<Map<string, ReviewReport>>(new Map());
  const reqSeqRef = useRef(0);

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importName, setImportName] = useState('导入牌谱');
  const [importError, setImportError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [llmPacket, setLlmPacket] = useState<RdmpPacket | null>(null);
  const [exportingLlm, setExportingLlm] = useState(false);
  const [takingOver, setTakingOver] = useState(false);

  const refreshReplays = useCallback(async (pickId?: string) => {
    const list = await api.listReplays();
    setReplays(list);
    if (pickId) {
      setSelectedId(pickId);
    } else if (!selectedId && list.length > 0) {
      setSelectedId(list[0].replay_id);
    }
  }, [selectedId]);

  useEffect(() => {
    refreshReplays(initialReplayId || undefined);
  }, [initialReplayId]);

  useEffect(() => {
    if (!selectedId) return;
    setReport(null);
    setAnalyzeError('');
    api
      .getReplay(selectedId)
      .then((data) => {
        setReplay(data);
        setFrameIdx(0);
        setPerspectiveSeat(data.meta.human_seat >= 0 ? data.meta.human_seat : 0);
      })
      .catch((e) => setAnalyzeError(String(e)));
  }, [selectedId]);

  const frames = replay?.frames || [];
  const currentFrame = frames[frameIdx] || null;

  const decisionByFrame = useMemo(() => {
    const m = new Map<number, ReviewDecisionPoint>();
    if (report) {
      for (const d of report.decisions) {
        m.set(d.frame_index, d);
      }
    }
    return m;
  }, [report]);

  const currentDecision = decisionByFrame.get(frameIdx) || null;

  const filteredDecisions = useMemo(() => {
    if (!report) return [];
    if (!onlyMistakes) return report.decisions;
    return report.decisions.filter((d) => !d.is_match);
  }, [report, onlyMistakes]);

  const jumpMismatch = useCallback(
    (dir: 1 | -1) => {
      if (!report) return;
      const targets = report.decisions
        .filter((d) => !d.is_match)
        .map((d) => d.frame_index);
      if (!targets.length) return;
      if (dir === 1) {
        const nxt = targets.find((f) => f > frameIdx);
        setFrameIdx(nxt !== undefined ? nxt : targets[0]);
      } else {
        const prev = [...targets].reverse().find((f) => f < frameIdx);
        setFrameIdx(prev !== undefined ? prev : targets[targets.length - 1]);
      }
    },
    [report, frameIdx],
  );

  // Keyboard shortcuts (←/→ step, J/K next/prev mistake)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === 'ArrowRight') {
        setFrameIdx((i) => Math.min(frames.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setFrameIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'j' || e.key === 'J') {
        jumpMismatch(1);
      } else if (e.key === 'k' || e.key === 'K') {
        jumpMismatch(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [frames.length, jumpMismatch]);

  const handleExportLlm = async () => {
    if (!selectedId || !currentFrame) return;
    setExportingLlm(true);
    setAnalyzeError('');
    try {
      const pkt = await api.getReplayLlmPacket(selectedId, {
        frame_index: frameIdx,
        player_id: perspectiveSeat,
        engine_id: reviewEngineId,
        engine_name: report?.engine_name,
        candidates: currentDecision?.candidates,
        actual_label: currentDecision?.actual_label,
        actual_action_key: currentDecision?.actual_action_key,
        severity: currentDecision?.severity,
      });
      setLlmPacket(pkt);
    } catch (e) {
      setAnalyzeError(`生成 LLM 局面协议失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExportingLlm(false);
    }
  };

  const handleTakeoverClick = async () => {
    if (!selectedId || !currentFrame || !onTakeover) return;
    setTakingOver(true);
    setAnalyzeError('');
    try {
      await onTakeover(selectedId, currentFrame.event_index, perspectiveSeat);
    } catch (e) {
      setAnalyzeError(`接管局面失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTakingOver(false);
    }
  };

  const handleAnalyze = async () => {
    if (!selectedId) return;
    const cacheKey = `${selectedId}|${reviewEngineId}|${perspectiveSeat}`;
    const cached = reportCacheRef.current.get(cacheKey);
    if (cached) {
      setReport(cached);
      setAnalyzeError('');
      return;
    }

    const seq = ++reqSeqRef.current;
    setAnalyzing(true);
    setAnalyzeError('');
    try {
      const rep = await api.analyzeReplay(selectedId, reviewEngineId, perspectiveSeat);
      if (seq !== reqSeqRef.current) return; // Discard stale response if user switched model/replay!
      reportCacheRef.current.set(cacheKey, rep);
      setReport(rep);
      const firstBad = rep.decisions.find((d) => d.severity === 'blunder' || d.severity === 'mistake');
      if (firstBad) {
        setFrameIdx(firstBad.frame_index);
      }
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      setAnalyzeError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === reqSeqRef.current) {
        setAnalyzing(false);
      }
    }
  };

  // Restore cached report immediately when switching engine or seat (never show stale model's report!)
  useEffect(() => {
    if (!selectedId) return;
    const cached = reportCacheRef.current.get(`${selectedId}|${reviewEngineId}|${perspectiveSeat}`);
    if (cached) {
      setReport(cached);
    }
  }, [selectedId, reviewEngineId, perspectiveSeat]);

  const handleDeleteCurrent = async () => {
    if (!selectedId) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await api.deleteReplay(selectedId);
      setConfirmDelete(false);
      const list = await api.listReplays();
      setReplays(list);
      if (list.length > 0) {
        setSelectedId(list[0].replay_id);
      } else {
        setSelectedId('');
        setReplay(null);
        setReport(null);
      }
    } catch (e) {
      setConfirmDelete(false);
      setAnalyzeError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleImport = async () => {
    setImportError('');
    try {
      const res = await api.importReplay(importText, importName || '导入牌谱', 0);
      setShowImport(false);
      setImportText('');
      await refreshReplays(res.replay_id);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Left: Tenhou Replay Table + Timeline Controls */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Replay Navigation Bar */}
        <div className="min-h-11 bg-[#0d1614] border-b border-white/10 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
            <span className="text-stone-400 shrink-0 whitespace-nowrap">局数：</span>
            {(replay?.kyokus || []).map((k) => (
              <button
                key={k.kyoku_index}
                type="button"
                onClick={() => setFrameIdx(k.frame_index)}
                className={`px-2 py-1 rounded shrink-0 whitespace-nowrap cursor-pointer ${
                  currentFrame?.kyoku_index === k.kyoku_index
                    ? 'bg-emerald-600 text-white font-semibold'
                    : 'bg-white/5 text-stone-300 hover:bg-white/10'
                }`}
              >
                {k.kyoku_label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-0.5 bg-black/40 rounded-lg p-0.5 border border-white/10">
              {(['东家', '南家', '西家', '北家'] as const).map((label, s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setPerspectiveSeat(s)}
                  title={replay?.meta.names[s] || label}
                  className={`px-2 py-0.5 rounded text-[11px] whitespace-nowrap cursor-pointer ${
                    perspectiveSeat === s
                      ? 'bg-emerald-600 text-white font-semibold'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {replay?.meta.human_seat === s ? '你' : label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setRevealAll((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                revealAll
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-stone-300'
              }`}
            >
              {revealAll ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              透视四家
            </button>

            {currentFrame && (
              <>
                <button
                  type="button"
                  disabled={exportingLlm}
                  onClick={handleExportLlm}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/90 hover:bg-amber-400 disabled:opacity-40 text-stone-950 font-bold whitespace-nowrap cursor-pointer"
                  title="把当前巡的牌效、安全度与 Mortal Q值打包成 RDMP 协议，发给 LLM 深度解读"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {exportingLlm ? '打包中…' : 'LLM 解读'}
                </button>
                {onTakeover && (
                  <button
                    type="button"
                    disabled={takingOver}
                    onClick={handleTakeoverClick}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold whitespace-nowrap cursor-pointer"
                    title="用同一副牌山从这一巡原地接管继续打完本局（What-If 分支练习）"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    {takingOver ? '接管中…' : '从这巡接管重打'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Table Canvas */}
        <div className="flex-1 min-h-0 relative">
          {currentFrame ? (
            <MahjongTable
              kyokuLabel={currentFrame.kyoku_label}
              honba={currentFrame.honba}
              riichiSticks={currentFrame.riichi_sticks}
              remainingTiles={currentFrame.remaining_tiles}
              doraIndicators={currentFrame.dora_indicators}
              currentTurn={currentFrame.current_turn}
              perspectiveSeat={perspectiveSeat}
              players={currentFrame.players}
              status="replay"
              revealAllHands={revealAll}
              caption={currentFrame.caption}
            />
          ) : (
            <div className="w-full h-full tenhou-felt flex flex-col items-center justify-center text-stone-300 gap-2">
              <div className="text-base font-semibold">暂无牌谱记录</div>
              <div className="text-xs text-stone-400">
                完成一局对局（或在右侧点击「保存当前对局并进入复盘」），或导入 MJAI 牌谱即可开始 AI 复盘
              </div>
            </div>
          )}
        </div>

        {/* Bottom Scrubber & Step Bar */}
        <div className="h-14 bg-[#0d1614] border-t border-white/10 px-3 flex items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setFrameIdx(0)}
              disabled={frameIdx <= 0}
              className="p-1.5 rounded bg-white/5 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
              title="回到开局"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setFrameIdx((i) => Math.max(0, i - 1))}
              disabled={frameIdx <= 0}
              className="p-1.5 rounded bg-white/5 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
              title="上一步 (←)"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setFrameIdx((i) => Math.min(frames.length - 1, i + 1))}
              disabled={frameIdx >= frames.length - 1}
              className="p-1.5 rounded bg-white/5 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
              title="下一步 (→)"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setFrameIdx(Math.max(0, frames.length - 1))}
              disabled={frameIdx >= frames.length - 1}
              className="p-1.5 rounded bg-white/5 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
              title="跳到终局"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(0, frames.length - 1)}
            value={frameIdx}
            onChange={(e) => setFrameIdx(Number(e.target.value))}
            className="flex-1 min-w-[60px] accent-emerald-500 cursor-pointer"
          />

          <span className="text-xs font-mono text-stone-400 whitespace-nowrap shrink-0 tabular-nums">
            {frames.length > 0 ? `${frameIdx + 1} / ${frames.length}` : '0 / 0'}
          </span>

          {report && (
            <div className="flex items-center gap-1.5 border-l border-white/10 pl-2.5 shrink-0">
              <button
                type="button"
                onClick={() => jumpMismatch(-1)}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs text-amber-200 whitespace-nowrap shrink-0 cursor-pointer"
                title="快捷键 K"
              >
                <SkipBack className="w-3.5 h-3.5 shrink-0" />
                上一分歧
              </button>
              <button
                type="button"
                onClick={() => jumpMismatch(1)}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs text-amber-200 whitespace-nowrap shrink-0 cursor-pointer"
                title="快捷键 J"
              >
                下一分歧
                <SkipForward className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right: Replay Selector & AI Analysis Inspector */}
      <aside className="w-[310px] lg:w-[350px] shrink-0 h-full bg-[#101816] border-l border-emerald-900/60 flex flex-col text-stone-100">
        {/* Replay Picker & Engine Controls */}
        <div className="p-3.5 border-b border-white/10 space-y-2.5 bg-black/20">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm">牌谱与 AI 复盘</span>
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
            >
              <Upload className="w-3 h-3" />
              导入 MJAI
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={selectedId}
              onChange={(e) => {
                setConfirmDelete(false);
                setSelectedId(e.target.value);
              }}
              className="flex-1 min-w-0 bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
            >
              {replays.length === 0 && <option value="">（暂无保存的牌谱）</option>}
              {replays.map((r) => (
                <option key={r.replay_id} value={r.replay_id}>
                  {r.created_at} · {r.mode === '4p-red-half' ? '半庄' : '东风'} · {r.names[0]}({r.final_scores[0]})
                </option>
              ))}
            </select>
            {selectedId && (
              <button
                type="button"
                onClick={handleDeleteCurrent}
                onMouseLeave={() => confirmDelete && setConfirmDelete(false)}
                title={confirmDelete ? '再次点击确认删除' : '删除当前牌谱'}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs border shrink-0 cursor-pointer transition-colors ${
                  confirmDelete
                    ? 'bg-red-600 border-red-400 text-white font-semibold'
                    : 'bg-white/5 hover:bg-red-950/60 border-white/10 text-stone-400 hover:text-red-300'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {confirmDelete && <span>确认</span>}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <select
              value={reviewEngineId}
              onChange={(e) => setReviewEngineId(e.target.value)}
              className="flex-1 bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
            >
              {reviewEngines.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedId || analyzing}
              onClick={handleAnalyze}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {analyzing ? '复盘中…' : '开始复盘'}
            </button>
          </div>

          {analyzeError && (
            <div className="text-xs text-red-300 bg-red-950/50 border border-red-500/40 rounded-lg px-2.5 py-1.5">
              {analyzeError}
            </div>
          )}
        </div>

        {/* Report Summary + Current Step Comparison + Decision List */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {report ? (
            <>
              {/* Active Report Engine & Seat Badge (prevents confusion when switching dropdowns) */}
              <div className="flex items-center justify-between text-[11px] bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5">
                <span className="text-emerald-300 font-semibold truncate">
                  报告引擎：{report.engine_name}
                </span>
                <span className="text-stone-400 shrink-0 ml-2">
                  视角：{replay?.meta.names[report.player_id] || `座位${report.player_id + 1}`}
                </span>
              </div>
              {(report.engine_id !== reviewEngineId || report.player_id !== perspectiveSeat) && (
                <div className="text-[11px] text-amber-200 bg-amber-950/40 border border-amber-500/40 rounded-lg px-2.5 py-1.5">
                  已切换引擎或视角，请点上方「开始复盘」刷新结果。
                </div>
              )}

              {/* Summary Metrics */}
              <div className="grid grid-cols-4 gap-1.5">
                <div className="bg-black/35 border border-white/10 rounded-lg p-2 text-center">
                  <div className="text-[10px] text-stone-400">一致率</div>
                  <div className="text-base font-bold font-mono text-emerald-300">{report.match_rate}%</div>
                </div>
                <div className="bg-black/35 border border-white/10 rounded-lg p-2 text-center">
                  <div className="text-[10px] text-stone-400">综合评分</div>
                  <div className="text-base font-bold font-mono text-amber-300">{report.rating}</div>
                </div>
                <div className="bg-black/35 border border-white/10 rounded-lg p-2 text-center">
                  <div className="text-[10px] text-stone-400">疑问手</div>
                  <div className="text-base font-bold font-mono text-amber-400">{report.mistakes_count}</div>
                </div>
                <div className="bg-black/35 border border-white/10 rounded-lg p-2 text-center">
                  <div className="text-[10px] text-stone-400">恶手</div>
                  <div className="text-base font-bold font-mono text-red-400">{report.blunders_count}</div>
                </div>
              </div>

              {/* Current Frame Detailed Comparison */}
              {currentDecision ? (
                <div className="bg-[#15241f] border border-emerald-500/40 rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-200">
                      {currentDecision.kyoku_label} 第 {currentDecision.turn_in_kyoku} 巡
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                        SEVERITY_META[currentDecision.severity].cls
                      }`}
                    >
                      {SEVERITY_META[currentDecision.severity].label}
                      {!currentDecision.is_match && currentDecision.ev_diff > 0
                        ? ` (差 ${currentDecision.ev_diff})`
                        : ''}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="bg-black/35 rounded-lg p-2 border border-white/10">
                      <div className="text-[10px] text-stone-400 mb-0.5">你的选择</div>
                      <div className="font-bold text-stone-100">{currentDecision.actual_label}</div>
                    </div>
                    <div className="bg-emerald-950/60 rounded-lg p-2 border border-emerald-500/40">
                      <div className="text-[10px] text-emerald-300 mb-0.5">AI 推荐</div>
                      <div className="font-bold text-emerald-200">{currentDecision.best_label}</div>
                    </div>
                  </div>

                  {/* Candidates Bar Chart */}
                  <div className="space-y-1.5 pt-1">
                    {currentDecision.candidates.map((c, idx) => {
                      const pai = typeof c.mjai?.pai === 'string' ? c.mjai.pai : null;
                      const isActual = c.action_key === currentDecision.actual_action_key;
                      return (
                        <div key={idx} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <div className="flex items-center gap-1.5">
                              {pai && <TileSvg pai={pai} size="xs" />}
                              <span className={idx === 0 ? 'font-bold text-emerald-300' : 'text-stone-200'}>
                                {c.label}
                              </span>
                              {isActual && (
                                <span className="text-[10px] px-1 rounded bg-sky-500/25 text-sky-200 border border-sky-400/40">
                                  实战
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-stone-300 flex items-center gap-1.5">
                              {c.q_value !== null && <span>Q {c.q_value.toFixed(2)}</span>}
                              {c.ev !== null && <span>PT {c.ev.toFixed(1)}</span>}
                              <span>{(c.prob * 100).toFixed(0)}%</span>
                            </div>
                          </div>
                          <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                idx === 0
                                  ? 'bg-emerald-400'
                                  : isActual
                                    ? 'bg-sky-400'
                                    : 'bg-stone-500'
                              }`}
                              style={{ width: `${Math.max(3, Math.round(c.prob * 100))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Actions on Decision Card: LLM RDMP + What-If Takeover */}
                  <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      disabled={exportingLlm}
                      onClick={handleExportLlm}
                      className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {exportingLlm ? '打包中…' : '给 LLM 解读此手'}
                    </button>
                    {onTakeover && (
                      <button
                        type="button"
                        disabled={takingOver}
                        onClick={handleTakeoverClick}
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white cursor-pointer"
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                        {takingOver ? '接管中…' : '原地接管重打'}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-stone-400 bg-black/25 border border-white/10 rounded-lg p-2.5">
                  当前步非你的关键决策点，点击下方列表可直接跳转至每一手分歧/恶手。
                </div>
              )}

              {/* Decision List */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-stone-400">
                    决策明细（共 {report.total_decisions} 手）
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-stone-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyMistakes}
                      onChange={(e) => setOnlyMistakes(e.target.checked)}
                      className="accent-amber-500 cursor-pointer"
                    />
                    仅看分歧 / 恶手
                  </label>
                </div>

                <div className="space-y-1">
                  {filteredDecisions.map((d, i) => {
                    const active = d.frame_index === frameIdx;
                    const sev = SEVERITY_META[d.severity];
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setFrameIdx(d.frame_index)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-900/40 border-emerald-400/70'
                            : 'bg-black/25 border-white/5 hover:bg-white/5'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-stone-200">
                            {d.kyoku_label} · {d.turn_in_kyoku}巡
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded border ${sev.cls}`}>
                            {sev.label}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] mt-1 text-stone-400">
                          <span>实战：{d.actual_label}</span>
                          <span className={d.is_match ? 'text-emerald-400' : 'text-amber-300'}>
                            推荐：{d.best_label}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  {filteredDecisions.length === 0 && (
                    <div className="text-center text-xs text-stone-500 py-6">
                      没有找到分歧记录，这局打得非常稳！
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center text-center py-12 text-stone-400 gap-2">
              <AlertTriangle className="w-7 h-7 opacity-35" />
              <div className="text-xs">选择牌谱和复盘引擎（Mortal / Akochan）</div>
              <div className="text-[11px] text-stone-500">
                点击「开始复盘」，将逐手计算一致率、恶手清单与 Q值/期望PT 对比
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Import MJAI Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] bg-[#121e1b] border border-emerald-700/50 rounded-2xl p-5 space-y-3 text-stone-100">
            <h3 className="text-base font-bold">导入 MJAI 牌谱（JSONL 格式）</h3>
            <input
              type="text"
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              placeholder="牌谱名称"
              className="w-full bg-black/40 border border-white/15 rounded-lg px-3 py-1.5 text-xs"
            />
            <textarea
              rows={8}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder='粘贴每行一条 JSON 的 MJAI 牌谱（如 {"type":"start_game"} ...）'
              className="w-full bg-black/40 border border-white/15 rounded-lg p-3 text-xs font-mono"
            />
            {importError && <div className="text-xs text-red-300">{importError}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="px-3.5 py-1.5 rounded-lg text-xs bg-stone-800 hover:bg-stone-700 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleImport}
                className="px-4 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 cursor-pointer"
              >
                导入并打开
              </button>
            </div>
          </div>
        </div>
      )}
      {llmPacket && <LlmShareModal packet={llmPacket} onClose={() => setLlmPacket(null)} />}
    </div>
  );
};
