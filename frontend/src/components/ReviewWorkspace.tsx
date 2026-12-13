import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  EyeOff,
  GitBranch,
  GitCompare,
  Loader2,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import type {
  DivergenceItem,
  DivergenceReport,
  EngineInfo,
  LlmSettingsPublic,
  RdmpPacket,
  ReplayData,
  ReplayMeta,
  ReviewDecisionPoint,
  ReviewReport,
} from '../types';
import { LlmSettingsModal } from './LlmSettingsModal';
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
  const [revealAll, setRevealAll] = useState(false);

  const reviewEngines = useMemo(
    () => engines.filter((e) => e.available && e.supports_review),
    [engines],
  );
  const [reviewMode, setReviewMode] = useState<'single' | 'compare'>('single');
  const [reviewEngineId, setReviewEngineId] = useState<string>(
    reviewEngines[0]?.id || 'mortal',
  );
  const [compareEngineA, setCompareEngineA] = useState<string>(
    reviewEngines.find((e) => e.id.startsWith('mortal'))?.id || reviewEngines[0]?.id || 'mortal',
  );
  const [compareEngineB, setCompareEngineB] = useState<string>(
    reviewEngines.find((e) => e.id === 'akochan')?.id ||
      reviewEngines.find((e) => e.id.startsWith('akochan'))?.id ||
      reviewEngines[1]?.id ||
      reviewEngines[0]?.id ||
      'akochan',
  );
  const [report, setReport] = useState<ReviewReport | null>(null);
  const [divergenceReport, setDivergenceReport] = useState<DivergenceReport | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState('');
  const [onlyMistakes, setOnlyMistakes] = useState(false);
  const [savedFrameSet, setSavedFrameSet] = useState<Set<number>>(new Set());

  // Cache reports by (replayId, engineId, seat) + sequence guard against out-of-order responses
  const reportCacheRef = useRef<Map<string, ReviewReport>>(new Map());
  const compareCacheRef = useRef<Map<string, DivergenceReport>>(new Map());
  const reqSeqRef = useRef(0);

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importName, setImportName] = useState('导入牌谱');
  const [importError, setImportError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [llmPacket, setLlmPacket] = useState<RdmpPacket | null>(null);
  const [llmDivergenceCtx, setLlmDivergenceCtx] = useState<string | undefined>(undefined);
  const [exportingLlm, setExportingLlm] = useState(false);
  const [takingOver, setTakingOver] = useState(false);

  const [llmSettings, setLlmSettings] = useState<LlmSettingsPublic | null>(null);
  const [selectedLlmModel, setSelectedLlmModel] = useState<string>('');
  const [llmModels, setLlmModels] = useState<string[]>([]);
  const [fetchingLlmModels, setFetchingLlmModels] = useState(false);
  const [showLlmSettings, setShowLlmSettings] = useState(false);
  const [inlineHandText, setInlineHandText] = useState<Record<string, string>>({});
  const [inlineHandStreamingKey, setInlineHandStreamingKey] = useState<string | null>(null);
  const [inlineHandError, setInlineHandError] = useState('');
  const inlineHandAbortRef = useRef<AbortController | null>(null);

  const [summaryText, setSummaryText] = useState('');
  const [summaryStreaming, setSummaryStreaming] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const summaryAbortRef = useRef<AbortController | null>(null);

  const syncLlmState = useCallback(async (s: LlmSettingsPublic) => {
    setLlmSettings(s);
    const cached = s.cached_models || [];
    if (cached.length > 0) {
      setLlmModels(cached);
      setSelectedLlmModel(s.model || cached[0]);
    } else if (s.configured) {
      setSelectedLlmModel(s.model || '');
      const fetched = await api.fetchLlmModels().catch(() => ({ ok: false, models: [] as string[] }));
      if (fetched.ok && fetched.models.length > 0) {
        setLlmModels(fetched.models);
        setSelectedLlmModel((cur) => cur || fetched.models[0]);
      }
    } else {
      setLlmModels([]);
      setSelectedLlmModel(s.model || '');
    }
  }, []);

  const handleRefreshReviewModels = async () => {
    setFetchingLlmModels(true);
    try {
      const res = await api.fetchLlmModels();
      if (res.ok && res.models.length > 0) {
        setLlmModels(res.models);
        setSelectedLlmModel((cur) => (cur && res.models.includes(cur) ? cur : res.models[0]));
      }
    } finally {
      setFetchingLlmModels(false);
    }
  };

  useEffect(() => {
    api.getLlmSettings().then(syncLlmState).catch(() => {});
    return () => {
      inlineHandAbortRef.current?.abort();
      summaryAbortRef.current?.abort();
    };
  }, [syncLlmState]);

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
    setDivergenceReport(null);
    setSavedFrameSet(new Set());
    setAnalyzeError('');
    setSummaryText('');
    setSummaryError('');
    setInlineHandError('');
    summaryAbortRef.current?.abort();
    inlineHandAbortRef.current?.abort();
    setSummaryStreaming(false);
    setInlineHandStreamingKey(null);
    api
      .getReplay(selectedId)
      .then((data) => {
        setReplay(data);
        setFrameIdx(0);
        setPerspectiveSeat(data.meta.human_seat >= 0 ? data.meta.human_seat : 0);
      })
      .catch((e) => setAnalyzeError(String(e)));
  }, [selectedId]);

  // Keep default compareEngineA / compareEngineB valid once engines list loads
  useEffect(() => {
    if (reviewEngines.length === 0) return;
    if (!reviewEngines.some((e) => e.id === compareEngineA)) {
      setCompareEngineA(reviewEngines[0].id);
    }
    if (!reviewEngines.some((e) => e.id === compareEngineB) || compareEngineB === compareEngineA) {
      const alt =
        reviewEngines.find((e) => e.id === 'akochan' && e.id !== compareEngineA) ||
        reviewEngines.find((e) => e.id.startsWith('akochan') && e.id !== compareEngineA) ||
        reviewEngines.find((e) => e.id !== compareEngineA);
      if (alt) setCompareEngineB(alt.id);
    }
  }, [reviewEngines]);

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

  const divergenceByFrame = useMemo(() => {
    const m = new Map<number, DivergenceItem>();
    if (divergenceReport) {
      for (const d of divergenceReport.divergences) {
        m.set(d.frame_index, d);
      }
    }
    return m;
  }, [divergenceReport]);

  const currentDivergence = divergenceByFrame.get(frameIdx) || null;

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

  const handleExportLlm = async (divItem?: DivergenceItem) => {
    if (!selectedId || !currentFrame) return;
    setExportingLlm(true);
    setAnalyzeError('');
    try {
      const useEngineId = divItem ? divergenceReport?.engine_a_id || compareEngineA : reviewEngineId;
      const useEngineName = divItem ? divergenceReport?.engine_a_name : report?.engine_name;
      const useCandidates = divItem ? divItem.engine_a_candidates : currentDecision?.candidates;
      const pkt = await api.getReplayLlmPacket(selectedId, {
        frame_index: frameIdx,
        player_id: perspectiveSeat,
        engine_id: useEngineId,
        engine_name: useEngineName,
        candidates: useCandidates,
        actual_label: divItem ? divItem.actual_label : currentDecision?.actual_label,
        actual_action_key: divItem ? divItem.actual_action_key : currentDecision?.actual_action_key,
        severity: divItem ? undefined : currentDecision?.severity,
      });
      if (divItem && divergenceReport) {
        const bTop = divItem.engine_b_candidates
          .slice(0, 3)
          .map((c, i) => `#${i + 1} ${c.label} (${(c.prob * 100).toFixed(0)}%${c.ev !== null ? `, PT ${c.ev.toFixed(1)}` : c.q_value !== null ? `, Q ${c.q_value.toFixed(2)}` : ''})`)
          .join('；');
        setLlmDivergenceCtx(
          `这是双引擎分歧局面（${divItem.tag}）：\n` +
            `- 引擎 A【${divergenceReport.engine_a_name}】首选：${divItem.engine_a_best_label}（${divItem.engine_a_prob}%）\n` +
            `- 引擎 B【${divergenceReport.engine_b_name}】首选：${divItem.engine_b_best_label}（${divItem.engine_b_prob}%）\n` +
            `- 引擎 B 完整候选：${bTop}\n` +
            `- 玩家实战选择：${divItem.actual_label}\n` +
            `请重点对比两个引擎（如争一平衡视角 vs 天凤避四视角）为什么在此处产生分歧，以及在当前场况下人类实战该偏向哪一方。`,
        );
      } else {
        setLlmDivergenceCtx(undefined);
      }
      setLlmPacket(pkt);
    } catch (e) {
      setAnalyzeError(`生成 LLM 局面协议失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExportingLlm(false);
    }
  };

  const streamSseInto = async (
    url: string,
    body: Record<string, unknown>,
    ctrl: AbortController,
    onDelta: (chunk: string) => void,
    onErr: (msg: string) => void,
  ) => {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          const ev = JSON.parse(payload);
          if (ev.type === 'delta' && ev.text) onDelta(String(ev.text));
          else if (ev.type === 'error') onErr(String(ev.error || '解读失败'));
        } catch {
          // ignore
        }
      }
    }
  };

  const inlineHandKey = selectedId ? `${selectedId}|${frameIdx}|${reviewEngineId}|${perspectiveSeat}` : '';

  const handleInlineExplainHand = async () => {
    if (!selectedId || !currentFrame) return;
    if (!llmSettings?.configured) {
      setShowLlmSettings(true);
      return;
    }
    inlineHandAbortRef.current?.abort();
    const ctrl = new AbortController();
    inlineHandAbortRef.current = ctrl;
    const key = inlineHandKey;
    setInlineHandStreamingKey(key);
    setInlineHandError('');
    setInlineHandText((prev) => ({ ...prev, [key]: '' }));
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
      await streamSseInto(
        '/api/llm/explain',
        { rdmp_prompt: pkt.prompt_markdown, model: selectedLlmModel || undefined },
        ctrl,
        (chunk) => setInlineHandText((prev) => ({ ...prev, [key]: (prev[key] || '') + chunk })),
        (err) => setInlineHandError(err),
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        setInlineHandError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setInlineHandStreamingKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleStreamMatchSummary = async () => {
    if (!selectedId || !report) return;
    if (!llmSettings?.configured) {
      setShowLlmSettings(true);
      return;
    }
    summaryAbortRef.current?.abort();
    const ctrl = new AbortController();
    summaryAbortRef.current = ctrl;
    setSummaryStreaming(true);
    setSummaryError('');
    setSummaryText('');
    try {
      await streamSseInto(
        `/api/replays/${encodeURIComponent(selectedId)}/llm-summary`,
        { report, player_id: report.player_id, model: selectedLlmModel || undefined },
        ctrl,
        (chunk) => setSummaryText((prev) => prev + chunk),
        (err) => setSummaryError(err),
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        setSummaryError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSummaryStreaming(false);
    }
  };

  const handleSaveFrameToMistakes = async (fIdx: number) => {
    if (!selectedId || !report) return;
    try {
      await api.collectMistakesFromReplay(selectedId, report, [fIdx]);
      setSavedFrameSet((prev) => new Set(prev).add(fIdx));
    } catch (e) {
      setAnalyzeError(`收入错题本失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleCompareEngines = async () => {
    if (!selectedId) return;
    if (compareEngineA === compareEngineB) {
      setAnalyzeError('请选择两个不同的引擎进行对比');
      return;
    }
    const cacheKey = `${selectedId}|${compareEngineA}|${compareEngineB}|${perspectiveSeat}`;
    const cached = compareCacheRef.current.get(cacheKey);
    if (cached) {
      setDivergenceReport(cached);
      setAnalyzeError('');
      if (cached.divergences[0]) setFrameIdx(cached.divergences[0].frame_index);
      return;
    }
    const seq = ++reqSeqRef.current;
    setAnalyzing(true);
    setAnalyzeError('');
    try {
      const rep = await api.compareReplayEngines(selectedId, compareEngineA, compareEngineB, perspectiveSeat);
      if (seq !== reqSeqRef.current) return;
      compareCacheRef.current.set(cacheKey, rep);
      setDivergenceReport(rep);
      if (rep.divergences[0]) {
        setFrameIdx(rep.divergences[0].frame_index);
      }
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      setAnalyzeError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === reqSeqRef.current) setAnalyzing(false);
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
                  onClick={() => handleExportLlm()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/90 hover:bg-amber-400 disabled:opacity-40 text-stone-950 font-bold whitespace-nowrap cursor-pointer"
                  title="直连 LLM 流式解读当前巡 Mortal 选择（也支持追问与复制 RDMP 协议）"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {exportingLlm ? '准备中…' : 'AI 教练直连解读'}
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
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-bold text-sm">牌谱与 AI 复盘</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowLlmSettings(true)}
                className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border cursor-pointer ${
                  llmSettings?.configured
                    ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-200'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/45 text-amber-200'
                }`}
                title="配置直连 LLM 教练（DeepSeek / Gemini / OpenAI / Ollama）"
              >
                <Settings className="w-3 h-3" />
                {llmSettings?.configured ? 'LLM 已连' : '配 LLM'}
              </button>
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                导入
              </button>
            </div>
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

          {/* Single-Engine vs Dual-Engine Divergence Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 bg-black/35 p-0.5 rounded-lg border border-white/10 text-[11px]">
            <button
              type="button"
              onClick={() => setReviewMode('single')}
              className={`py-1 rounded font-semibold cursor-pointer ${
                reviewMode === 'single' ? 'bg-emerald-600 text-white' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              单引擎复盘
            </button>
            <button
              type="button"
              onClick={() => setReviewMode('compare')}
              className={`inline-flex items-center justify-center gap-1 py-1 rounded font-semibold cursor-pointer ${
                reviewMode === 'compare' ? 'bg-amber-600 text-white' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <GitCompare className="w-3 h-3" />
              双引擎分歧对比
            </button>
          </div>

          {reviewMode === 'single' ? (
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
          ) : (
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={compareEngineA}
                  onChange={(e) => setCompareEngineA(e.target.value)}
                  className="bg-[#182521] border border-emerald-500/40 rounded-lg px-2 py-1.5 text-[11px] text-emerald-100"
                  title="引擎 A"
                >
                  {reviewEngines.map((e) => (
                    <option key={e.id} value={e.id}>
                      A: {e.name}
                    </option>
                  ))}
                </select>
                <select
                  value={compareEngineB}
                  onChange={(e) => setCompareEngineB(e.target.value)}
                  className="bg-[#182521] border border-amber-500/40 rounded-lg px-2 py-1.5 text-[11px] text-amber-100"
                  title="引擎 B"
                >
                  {reviewEngines.map((e) => (
                    <option key={e.id} value={e.id}>
                      B: {e.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={!selectedId || analyzing || reviewEngines.length < 2}
                onClick={handleCompareEngines}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 cursor-pointer"
              >
                <GitCompare className="w-3.5 h-3.5" />
                {analyzing ? '双引擎并行分析中…' : '雷达扫描双引擎分歧点'}
              </button>
            </div>
          )}

          {analyzeError && (
            <div className="text-xs text-red-300 bg-red-950/50 border border-red-500/40 rounded-lg px-2.5 py-1.5">
              {analyzeError}
            </div>
          )}
        </div>

        {/* Report Summary + Current Step Comparison + Decision List */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {reviewMode === 'compare' ? (
            divergenceReport ? (
              <>
                {/* Dual-engine summary header */}
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="bg-black/35 border border-white/10 rounded-lg p-2 text-center">
                    <div className="text-[10px] text-stone-400">双引擎一致</div>
                    <div className="text-base font-bold font-mono text-emerald-300">
                      {divergenceReport.agreement_rate}%
                    </div>
                  </div>
                  <div className="bg-black/35 border border-amber-500/35 rounded-lg p-2 text-center">
                    <div className="text-[10px] text-amber-300">分歧手数</div>
                    <div className="text-base font-bold font-mono text-amber-300">
                      {divergenceReport.divergence_count}
                    </div>
                  </div>
                  <div className="bg-black/35 border border-white/10 rounded-lg p-2 text-center">
                    <div className="text-[10px] text-stone-400">共同评估</div>
                    <div className="text-base font-bold font-mono text-stone-200">
                      {divergenceReport.total_common_decisions}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <div className="bg-emerald-950/40 border border-emerald-500/35 rounded-lg px-2.5 py-1.5">
                    <div className="text-emerald-300 font-bold truncate">A: {divergenceReport.engine_a_name}</div>
                    <div className="text-stone-300 font-mono">
                      你的一致率 {divergenceReport.report_a.match_rate}% · 评分 {divergenceReport.report_a.rating}
                    </div>
                  </div>
                  <div className="bg-amber-950/35 border border-amber-500/35 rounded-lg px-2.5 py-1.5">
                    <div className="text-amber-300 font-bold truncate">B: {divergenceReport.engine_b_name}</div>
                    <div className="text-stone-300 font-mono">
                      你的一致率 {divergenceReport.report_b.match_rate}% · 评分 {divergenceReport.report_b.rating}
                    </div>
                  </div>
                </div>

                {/* Current Frame Side-by-Side Divergence Card */}
                {currentDivergence ? (
                  <div className="bg-[#15241f] border border-amber-400/50 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-stone-100">
                        {currentDivergence.kyoku_label} 第 {currentDivergence.turn_in_kyoku} 巡
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 font-bold">
                        {currentDivergence.tag}
                      </span>
                    </div>

                    <div className="text-[11px] bg-black/30 rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                      <span className="text-stone-300">
                        你的实战：<b className="text-white">{currentDivergence.actual_label}</b>
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${
                          currentDivergence.player_alignment === 'agree_a'
                            ? 'bg-emerald-500/25 text-emerald-200'
                            : currentDivergence.player_alignment === 'agree_b'
                              ? 'bg-amber-500/25 text-amber-200'
                              : 'bg-red-500/25 text-red-200'
                        }`}
                      >
                        {currentDivergence.player_alignment === 'agree_a'
                          ? '你同意 A'
                          : currentDivergence.player_alignment === 'agree_b'
                            ? '你同意 B'
                            : '三方不同'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="bg-emerald-950/50 border border-emerald-500/40 rounded-lg p-2 space-y-1">
                        <div className="text-[10px] text-emerald-300 font-bold truncate">
                          A: {divergenceReport.engine_a_name}
                        </div>
                        {currentDivergence.engine_a_candidates.slice(0, 3).map((c, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-1">
                            <span className={idx === 0 ? 'font-bold text-emerald-200 truncate' : 'text-stone-300 truncate'}>
                              {idx + 1}. {c.label}
                            </span>
                            <span className="font-mono text-stone-300 shrink-0">{(c.prob * 100).toFixed(0)}%</span>
                          </div>
                        ))}
                      </div>
                      <div className="bg-amber-950/45 border border-amber-500/40 rounded-lg p-2 space-y-1">
                        <div className="text-[10px] text-amber-300 font-bold truncate">
                          B: {divergenceReport.engine_b_name}
                        </div>
                        {currentDivergence.engine_b_candidates.slice(0, 3).map((c, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-1">
                            <span className={idx === 0 ? 'font-bold text-amber-200 truncate' : 'text-stone-300 truncate'}>
                              {idx + 1}. {c.label}
                            </span>
                            <span className="font-mono text-stone-300 shrink-0">{(c.prob * 100).toFixed(0)}%</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={exportingLlm}
                      onClick={() => handleExportLlm(currentDivergence)}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {exportingLlm ? '打包中…' : '让 AI 教练裁决此分歧（直连 LLM）'}
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-stone-400 bg-black/25 border border-white/10 rounded-lg p-2.5">
                    点击下方任意争议手，跳转至牌桌并对比两个引擎的候选排序。
                  </div>
                )}

                {/* Divergence List */}
                <div className="space-y-1">
                  <div className="text-[11px] text-stone-400 pt-1">
                    争议手清单（按分歧烈度排序，共 {divergenceReport.divergences.length} 手）
                  </div>
                  {divergenceReport.divergences.map((d, idx) => {
                    const active = d.frame_index === frameIdx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setFrameIdx(d.frame_index)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-900/35 border-amber-400/70'
                            : 'bg-black/25 border-white/5 hover:bg-white/5'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-stone-200">
                            {d.kyoku_label} · {d.turn_in_kyoku}巡
                          </span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 border border-amber-400/40">
                            {d.tag}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] mt-1">
                          <span className="text-emerald-300">A: {d.engine_a_best_label}</span>
                          <span className="text-amber-300">B: {d.engine_b_best_label}</span>
                        </div>
                      </button>
                    );
                  })}
                  {divergenceReport.divergences.length === 0 && (
                    <div className="text-center text-xs text-stone-500 py-6">
                      两个引擎本局意见完全一致！
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center text-center py-12 text-stone-400 gap-2">
                <GitCompare className="w-7 h-7 opacity-40 text-amber-300" />
                <div className="text-xs text-stone-200 font-semibold">双引擎分歧点雷达</div>
                <div className="text-[11px] text-stone-500 leading-relaxed">
                  同时用 Mortal（争一/均衡）与 Akochan（天凤避四）并行复盘同一局，自动标出两大顶级 AI 观点冲突的经典争议手。
                </div>
              </div>
            )
          ) : report ? (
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
              {report.collected_mistakes && (report.collected_mistakes.added > 0 || report.collected_mistakes.updated > 0) && (
                <div className="text-[11px] text-emerald-200 bg-emerald-950/45 border border-emerald-500/40 rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                  <span>
                    已自动收入错题本（新增 {report.collected_mistakes.added} 题，库内共 {report.collected_mistakes.total} 题）
                  </span>
                </div>
              )}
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

              {/* Direct Streaming LLM Whole-Match Post-Game Coaching Summary */}
              <div className="bg-[#11201c] border border-amber-500/40 rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-200">
                    <Bot className="w-3.5 h-3.5 text-amber-400" />
                    AI 教练整局复盘总评
                  </span>
                  {summaryStreaming ? (
                    <button
                      type="button"
                      onClick={() => summaryAbortRef.current?.abort()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 hover:bg-red-500 text-[10px] font-bold text-white cursor-pointer"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      停止
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStreamMatchSummary}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-[11px] font-bold text-stone-950 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      {summaryText ? '重新总评' : llmSettings?.configured ? '一键流式总评' : '配置 LLM 后总评'}
                    </button>
                  )}
                </div>
                {llmSettings?.configured && (
                  <div className="flex items-center gap-1.5">
                    <select
                      value={selectedLlmModel}
                      onChange={(e) => {
                        setSelectedLlmModel(e.target.value);
                        api.setActiveLlmModel(e.target.value).catch(() => {});
                      }}
                      className="flex-1 min-w-0 bg-[#182521] border border-white/15 rounded-lg px-2 py-1 text-[11px] font-mono text-stone-100"
                      title="随时切换用于复盘解读的大模型"
                    >
                      {llmModels.length === 0 && (
                        <option value={selectedLlmModel}>
                          {selectedLlmModel || '点击右侧拉取模型列表'}
                        </option>
                      )}
                      {llmModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={fetchingLlmModels}
                      onClick={handleRefreshReviewModels}
                      className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] text-stone-300 shrink-0 cursor-pointer disabled:opacity-40"
                      title="从接口重新拉取模型列表"
                    >
                      {fetchingLlmModels ? '拉取中…' : '刷新模型'}
                    </button>
                  </div>
                )}
                {summaryError && (
                  <div className="text-[11px] text-red-300 bg-red-950/50 border border-red-500/40 rounded px-2 py-1">
                    {summaryError}
                  </div>
                )}
                {(summaryText || summaryStreaming) && (
                  <div className="text-[11.5px] text-stone-200 leading-relaxed whitespace-pre-wrap bg-black/30 rounded-lg p-2.5 max-h-[240px] overflow-y-auto border border-white/5">
                    {summaryText || (
                      <span className="inline-flex items-center gap-1.5 text-emerald-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        正在汇总本局关键恶手并流式生成总评…
                      </span>
                    )}
                    {summaryStreaming && summaryText && (
                      <span className="inline-block w-1.5 h-3.5 bg-amber-400 animate-pulse ml-0.5 align-middle" />
                    )}
                  </div>
                )}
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

                  {/* Quick Actions on Decision Card: Inline Streaming LLM + Modal Follow-up + Takeover + Save Mistake */}
                  <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-white/10">
                    {inlineHandStreamingKey === inlineHandKey ? (
                      <button
                        type="button"
                        onClick={() => inlineHandAbortRef.current?.abort()}
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        停止流式解读
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleInlineExplainHand}
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-400 text-stone-950 cursor-pointer"
                      >
                        <Bot className="w-3.5 h-3.5" />
                        {inlineHandText[inlineHandKey] ? '重新解读本手' : '流式解读本手'}
                      </button>
                    )}
                    {onTakeover ? (
                      <button
                        type="button"
                        disabled={takingOver}
                        onClick={handleTakeoverClick}
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white cursor-pointer"
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                        {takingOver ? '接管中…' : '原地接管重打'}
                      </button>
                    ) : null}
                  </div>

                  {/* Inline Streaming Explanation Drawer (read right beside the board!) */}
                  {(inlineHandText[inlineHandKey] || inlineHandStreamingKey === inlineHandKey || inlineHandError) && (
                    <div className="bg-black/40 border border-amber-500/35 rounded-lg p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] text-amber-300 font-bold">
                        <span>AI 教练本手解读（{selectedLlmModel || llmSettings?.model || 'LLM'}）</span>
                        <button
                          type="button"
                          onClick={() => handleExportLlm()}
                          className="text-emerald-300 hover:underline cursor-pointer font-normal"
                        >
                          弹窗追问 / 复制 RDMP ↗
                        </button>
                      </div>
                      {inlineHandError && <div className="text-[11px] text-red-300">{inlineHandError}</div>}
                      <div className="text-[11.5px] text-stone-200 leading-relaxed whitespace-pre-wrap max-h-[220px] overflow-y-auto">
                        {inlineHandText[inlineHandKey] || (
                          <span className="inline-flex items-center gap-1.5 text-emerald-300">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            正在流式拆解 Mortal 决策…
                          </span>
                        )}
                        {inlineHandStreamingKey === inlineHandKey && inlineHandText[inlineHandKey] && (
                          <span className="inline-block w-1.5 h-3.5 bg-emerald-400 animate-pulse ml-0.5 align-middle" />
                        )}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={exportingLlm}
                      onClick={() => handleExportLlm()}
                      className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3 text-amber-300" />
                      追问 / 复制 RDMP
                    </button>
                    <button
                      type="button"
                      disabled={savedFrameSet.has(currentDecision.frame_index)}
                      onClick={() => handleSaveFrameToMistakes(currentDecision.frame_index)}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                        savedFrameSet.has(currentDecision.frame_index)
                          ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                          : 'bg-white/5 hover:bg-white/10 border-white/10 text-stone-200'
                      }`}
                    >
                      {savedFrameSet.has(currentDecision.frame_index) ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          已收错题本
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          收入错题本
                        </>
                      )}
                    </button>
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
      {llmPacket && (
        <LlmShareModal
          packet={llmPacket}
          divergenceContext={llmDivergenceCtx}
          onClose={() => {
            setLlmPacket(null);
            setLlmDivergenceCtx(undefined);
            api.getLlmSettings().then(syncLlmState).catch(() => {});
          }}
        />
      )}
      {showLlmSettings && (
        <LlmSettingsModal
          onClose={() => setShowLlmSettings(false)}
          onSaved={(s) => syncLlmState(s)}
        />
      )}
    </div>
  );
};
