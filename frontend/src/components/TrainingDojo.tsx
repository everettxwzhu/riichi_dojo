import React, { useEffect, useState } from 'react';
import {
  Brain,
  Calculator,
  CheckCircle2,
  Flame,
  Layers,
  RefreshCw,
  Sparkles,
  Timer,
  XCircle,
} from 'lucide-react';
import { api, WIND_ZH } from '../api';
import type {
  ChinitsuGrade,
  ChinitsuProblem,
  EngineInfo,
  NanikiruGrade,
  NanikiruProblem,
  RdmpPacket,
  ScoreQuizProblem,
} from '../types';
import { LlmShareModal } from './LlmShareModal';
import { TileSvg } from './TileSvg';

interface TrainingDojoProps {
  engines: EngineInfo[];
}

type DrillTab = 'nanikiru' | 'chinitsu' | 'score';

const SEVERITY_STYLE = {
  good: { label: '与 AI 一致！', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50' },
  inaccuracy: { label: '微差可接受', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/50' },
  mistake: { label: '疑问手', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/50' },
  blunder: { label: '恶手', cls: 'bg-red-500/25 text-red-300 border-red-400/50' },
};

const SEAT_REL = ['自家', '下家', '对家', '上家'];

export const TrainingDojo: React.FC<TrainingDojoProps> = ({ engines }) => {
  const [tab, setTab] = useState<DrillTab>('nanikiru');
  const [llmPacket, setLlmPacket] = useState<RdmpPacket | null>(null);

  // === Tab 1: Nanikiru ===
  const availableEngines = engines.filter((e) => e.available);
  const defaultMortal = availableEngines.find((e) => e.id.startsWith('mortal'))?.id || 'balanced';
  const [nkEngine, setNkEngine] = useState(defaultMortal);
  const [nkDiff, setNkDiff] = useState<'easy' | 'normal' | 'hard'>('normal');
  const [nkStage, setNkStage] = useState<'all' | 'south' | 'east'>('all');
  const [nkProb, setNkProb] = useState<NanikiruProblem | null>(null);
  const [nkGrade, setNkGrade] = useState<NanikiruGrade | null>(null);
  const [nkLoading, setNkLoading] = useState(false);
  const [nkError, setNkError] = useState('');
  const [nkStats, setNkStats] = useState({ total: 0, hits: 0, streak: 0 });

  // === Tab 2: Chinitsu Multi-wait ===
  const [chDiff, setChDiff] = useState<'easy' | 'normal' | 'hard'>('normal');
  const [chProb, setChProb] = useState<ChinitsuProblem | null>(null);
  const [chSelected, setChSelected] = useState<string[]>([]);
  const [chGrade, setChGrade] = useState<ChinitsuGrade | null>(null);
  const [chStartTs, setChStartTs] = useState<number>(Date.now());
  const [chElapsed, setChElapsed] = useState<number>(0);
  const [chStats, setChStats] = useState({ total: 0, hits: 0, streak: 0 });

  // === Tab 3: Score Quiz ===
  const [scRule, setScRule] = useState<'tenhou' | 'mleague'>('tenhou');
  const [scProb, setScProb] = useState<ScoreQuizProblem | null>(null);
  const [scHan, setScHan] = useState('');
  const [scFu, setScFu] = useState('');
  const [scPts, setScPts] = useState('');
  const [scSubmitted, setScSubmitted] = useState(false);
  const [scStats, setScStats] = useState({ total: 0, hits: 0, streak: 0 });

  const loadNanikiru = async (engId = nkEngine, diff = nkDiff, stage = nkStage) => {
    setNkLoading(true);
    setNkError('');
    setNkGrade(null);
    try {
      const p = await api.createNanikiru(engId, diff, stage);
      setNkProb(p);
    } catch (e) {
      setNkError(e instanceof Error ? e.message : String(e));
    } finally {
      setNkLoading(false);
    }
  };

  const loadChinitsu = async (diff = chDiff) => {
    setChGrade(null);
    setChSelected([]);
    const p = await api.createChinitsu(diff);
    setChProb(p);
    setChStartTs(Date.now());
    setChElapsed(0);
  };

  const loadScoreQuiz = async (rule = scRule) => {
    setScSubmitted(false);
    setScHan('');
    setScFu('');
    setScPts('');
    const p = await api.createScoreQuiz(rule);
    setScProb(p);
  };

  useEffect(() => {
    if (tab === 'nanikiru' && !nkProb && !nkLoading) {
      loadNanikiru();
    } else if (tab === 'chinitsu' && !chProb) {
      loadChinitsu();
    } else if (tab === 'score' && !scProb) {
      loadScoreQuiz();
    }
  }, [tab]);

  useEffect(() => {
    if (tab !== 'chinitsu' || !chProb || chGrade) return;
    const id = window.setInterval(() => {
      setChElapsed(Math.floor((Date.now() - chStartTs) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [tab, chProb, chGrade, chStartTs]);

  const submitNanikiru = async (actionKey: string) => {
    if (!nkProb || nkGrade) return;
    const res = await api.answerNanikiru(nkProb.problem_id, actionKey);
    setNkGrade(res);
    setNkStats((prev) => ({
      total: prev.total + 1,
      hits: prev.hits + (res.is_match ? 1 : 0),
      streak: res.is_match ? prev.streak + 1 : 0,
    }));
  };

  const submitChinitsu = async () => {
    if (!chProb || chGrade) return;
    const res = await api.answerChinitsu(chProb.problem_id, chSelected);
    setChGrade(res);
    setChStats((prev) => ({
      total: prev.total + 1,
      hits: prev.hits + (res.correct ? 1 : 0),
      streak: res.correct ? prev.streak + 1 : 0,
    }));
  };

  const submitScoreQuiz = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scProb || scSubmitted) return;
    setScSubmitted(true);
    const ans = scProb.answer;
    const hanOk = Number(scHan) === ans.han || (ans.yakuman && Number(scHan) >= 13);
    const fuOk = ans.han >= 5 || ans.yakuman || !scFu.trim() || Number(scFu) === ans.fu;
    const cleanedPts = scPts.replace(/\s+/g, '');
    const ptsOk =
      cleanedPts === String(ans.base_points) ||
      (scProb.is_tsumo && scProb.is_oya && cleanedPts === String(ans.tsumo_ko)) ||
      (scProb.is_tsumo && !scProb.is_oya && cleanedPts === `${ans.tsumo_ko}/${ans.tsumo_oya}`);
    const ok = hanOk && fuOk && ptsOk;
    setScStats((prev) => ({
      total: prev.total + 1,
      hits: prev.hits + (ok ? 1 : 0),
      streak: ok ? prev.streak + 1 : 0,
    }));
  };

  const actorPlayer = nkProb
    ? nkProb.snapshot.players.find((p) => p.seat === nkProb.snapshot.actor_seat) || nkProb.snapshot.players[0]
    : null;

  return (
    <div className="flex-1 overflow-y-auto tenhou-felt">
      <div className="max-w-[1060px] mx-auto px-5 py-6 space-y-5">
        {/* Top Sub-nav */}
        <div className="bg-[#091c17]/90 border border-emerald-800/70 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['nanikiru', '实战何切特训（Mortal 判卷 + LLM 解读）', Brain],
                ['chinitsu', '清一色多面听速算', Layers],
                ['score', '番符与点数心算', Calculator],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                  tab === k
                    ? 'bg-emerald-600 border-emerald-400 text-white shadow'
                    : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="text-xs text-stone-400 flex items-center gap-2 pr-1">
            <Flame className="w-4 h-4 text-amber-400" />
            {tab === 'nanikiru' && (
              <span>
                一致 <b className="text-emerald-300">{nkStats.hits}/{nkStats.total}</b> · 连对{' '}
                <b className="text-amber-300">{nkStats.streak}</b>
              </span>
            )}
            {tab === 'chinitsu' && (
              <span>
                全对 <b className="text-emerald-300">{chStats.hits}/{chStats.total}</b> · 连对{' '}
                <b className="text-amber-300">{chStats.streak}</b>
              </span>
            )}
            {tab === 'score' && (
              <span>
                全对 <b className="text-emerald-300">{scStats.hits}/{scStats.total}</b> · 连对{' '}
                <b className="text-amber-300">{scStats.streak}</b>
              </span>
            )}
          </div>
        </div>

        {/* ==================== TAB 1: NANIKIRU ==================== */}
        {tab === 'nanikiru' && (
          <div className="space-y-4">
            {/* Controls */}
            <div className="bg-[#0d1c18]/90 border border-white/10 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-stone-400">判卷引擎：</span>
                <select
                  value={nkEngine}
                  onChange={(e) => {
                    setNkEngine(e.target.value);
                    loadNanikiru(e.target.value, nkDiff, nkStage);
                  }}
                  className="bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
                >
                  {availableEngines.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>

                <span className="text-stone-400 ml-2">局段：</span>
                {(
                  [
                    ['all', '半庄全场'],
                    ['south', '仅南场'],
                    ['east', '仅东场'],
                  ] as const
                ).map(([st, lbl]) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setNkStage(st);
                      loadNanikiru(nkEngine, nkDiff, st);
                    }}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                      nkStage === st
                        ? 'bg-amber-600/85 border-amber-400 text-white font-semibold'
                        : 'bg-black/30 border-white/10 text-stone-300'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}

                <span className="text-stone-400 ml-2">局面难度：</span>
                {(
                  [
                    ['easy', '早巡牌效'],
                    ['normal', '中盘均衡'],
                    ['hard', '高压立直'],
                  ] as const
                ).map(([d, lbl]) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setNkDiff(d);
                      loadNanikiru(nkEngine, d, nkStage);
                    }}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                      nkDiff === d
                        ? 'bg-emerald-600/80 border-emerald-400 text-white font-semibold'
                        : 'bg-black/30 border-white/10 text-stone-300'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={nkLoading}
                onClick={() => loadNanikiru()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${nkLoading ? 'animate-spin' : ''}`} />
                {nkLoading ? 'Rust 模拟出题 + Mortal 计算中…' : '换一题'}
              </button>
            </div>

            {nkError && (
              <div className="bg-red-950/70 border border-red-500/40 rounded-xl p-3 text-xs text-red-200">
                {nkError}
              </div>
            )}

            {nkProb && actorPlayer && (
              <div className="bg-[#0b231b]/95 border border-emerald-700/60 rounded-2xl p-5 space-y-5 shadow-2xl">
                {/* Round Banner */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2.5 text-sm">
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-xs font-bold text-amber-200">
                      {nkProb.mode_label || nkProb.snapshot.mode_label || '南风场（半庄）'}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-950 border border-emerald-500/40 font-bold text-amber-200">
                      {nkProb.snapshot.kyoku_label}
                      {nkProb.snapshot.honba > 0 ? ` ${nkProb.snapshot.honba}本场` : ''}
                    </span>
                    <span className="text-xs text-stone-300">
                      第 <b>{nkProb.snapshot.turn_in_kyoku}</b> 巡 · 余 <b>{nkProb.snapshot.remaining_tiles}</b> 枚 · 场供{' '}
                      <b>{nkProb.snapshot.riichi_sticks * 1000}</b>
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-stone-300">
                    <span>宝牌指示牌：</span>
                    <div className="flex items-center gap-1">
                      {nkProb.snapshot.dora_indicators.map((ind, i) => (
                        <TileSvg key={i} pai={ind} size="xs" />
                      ))}
                    </div>
                  </div>
                </div>

                {/* 4-seat rivers & score context */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {[0, 1, 2, 3].map((rel) => {
                    const seat = (nkProb.snapshot.actor_seat + rel) % 4;
                    const p = nkProb.snapshot.players.find((x) => x.seat === seat)!;
                    return (
                      <div
                        key={seat}
                        className={`rounded-xl p-2.5 border text-xs space-y-1.5 ${
                          rel === 0
                            ? 'bg-emerald-950/45 border-emerald-500/40'
                            : p.is_riichi
                              ? 'bg-red-950/35 border-red-500/45'
                              : 'bg-black/30 border-white/10'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-stone-100">
                              {SEAT_REL[rel]}（{WIND_ZH[p.wind] || p.wind}）
                            </span>
                            {p.is_oya && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-400/40">
                                庄
                              </span>
                            )}
                            {p.is_riichi && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-red-500/30 text-red-200 border border-red-400/60 font-bold">
                                立直中
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-bold text-amber-200">
                            {p.score.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-0.5 min-h-[28px]">
                          {p.discards.length > 0 ? (
                            p.discards.map((d, di) => (
                              <div
                                key={di}
                                className={`${d.is_riichi ? 'ring-1 ring-red-400 rounded' : ''} ${d.tsumogiri ? 'opacity-75' : ''}`}
                                title={d.is_riichi ? '立直宣言牌' : d.tsumogiri ? '摸切' : '手切'}
                              >
                                <TileSvg pai={d.pai} size="xs" />
                              </div>
                            ))
                          ) : (
                            <span className="text-[11px] text-stone-500">暂无弃牌</span>
                          )}
                        </div>
                        {p.melds.length > 0 && (
                          <div className="flex items-center gap-2 pt-0.5">
                            <span className="text-[10px] text-stone-400">副露：</span>
                            {p.melds.map((m, mi) => (
                              <div key={mi} className="flex items-center gap-0.5">
                                {m.tiles.map((t, ti) => (
                                  <TileSvg key={ti} pai={t} size="xs" />
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Your Hand (Click any tile to submit!) */}
                <div className="bg-black/30 border border-white/10 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-stone-300 font-semibold">
                      你的手牌（点击下方任意手牌或动作按钮提交你的选择）：
                    </span>
                    <div className="flex items-center gap-2">
                      {nkProb.options
                        .filter((o) => o.type !== 'dahai')
                        .map((o) => (
                          <button
                            key={o.action_key}
                            type="button"
                            disabled={Boolean(nkGrade)}
                            onClick={() => submitNanikiru(o.action_key)}
                            className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 cursor-pointer"
                          >
                            {o.label}
                          </button>
                        ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-end justify-center gap-1 pt-2">
                    {actorPlayer.hand.map((t) => {
                      const key = `dahai:${t.pai}`;
                      const isBest = nkGrade?.best_action_key === key;
                      const isMine = nkGrade?.actual_action_key === key;
                      return (
                        <button
                          key={t.tid}
                          type="button"
                          disabled={Boolean(nkGrade)}
                          onClick={() => submitNanikiru(key)}
                          className={`transition-transform rounded-md ${
                            nkGrade ? '' : 'hover:-translate-y-2.5 cursor-pointer'
                          } ${isBest ? 'ring-2 ring-emerald-400 -translate-y-2' : isMine ? 'ring-2 ring-amber-400' : ''}`}
                        >
                          <TileSvg pai={t.pai} size="lg" />
                        </button>
                      );
                    })}
                    {actorPlayer.drawn_tile && (
                      <button
                        type="button"
                        disabled={Boolean(nkGrade)}
                        onClick={() => submitNanikiru(`dahai:${actorPlayer.drawn_tile!.pai}`)}
                        className={`ml-3 transition-transform rounded-md ${
                          nkGrade ? '' : 'hover:-translate-y-2.5 cursor-pointer'
                        } ${
                          nkGrade?.best_action_key === `dahai:${actorPlayer.drawn_tile.pai}`
                            ? 'ring-2 ring-emerald-400 -translate-y-2'
                            : nkGrade?.actual_action_key === `dahai:${actorPlayer.drawn_tile.pai}`
                              ? 'ring-2 ring-amber-400'
                              : ''
                        }`}
                      >
                        <TileSvg pai={actorPlayer.drawn_tile.pai} size="lg" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Grading & RDMP LLM Share */}
                {nkGrade && (
                  <div className="bg-[#11201c] border border-emerald-500/45 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                            SEVERITY_STYLE[nkGrade.severity].cls
                          }`}
                        >
                          {SEVERITY_STYLE[nkGrade.severity].label}
                        </span>
                        <span className="text-xs text-stone-200">
                          你选了 <b>{nkGrade.actual_label}</b> · {nkGrade.engine_name} 首选{' '}
                          <b className="text-emerald-300">{nkGrade.best_label}</b>
                          {!nkGrade.is_match && nkGrade.ev_diff > 0 ? `（ΔQ = -${nkGrade.ev_diff}）` : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLlmPacket(nkGrade.rdmp)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-stone-950 shadow cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          复制给 LLM 解读 Mortal 选择（RDMP）
                        </button>
                        <button
                          type="button"
                          onClick={() => loadNanikiru()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                        >
                          下一题
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {nkGrade.candidates.map((c, idx) => {
                        const isMine = c.action_key === nkGrade.actual_action_key;
                        return (
                          <div
                            key={idx}
                            className={`rounded-lg px-3 py-2 border text-xs ${
                              idx === 0
                                ? 'bg-emerald-950/50 border-emerald-400/50'
                                : isMine
                                  ? 'bg-sky-950/40 border-sky-400/50'
                                  : 'bg-black/25 border-white/10'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="font-bold text-stone-100">
                                #{idx + 1} {c.label} {isMine ? '（你的选择）' : ''}
                              </span>
                              <span className="font-mono text-stone-300">
                                {c.q_value !== null ? `Q ${c.q_value.toFixed(3)} · ` : ''}
                                {(c.prob * 100).toFixed(1)}%
                              </span>
                            </div>
                            <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${idx === 0 ? 'bg-emerald-400' : 'bg-stone-400'}`}
                                style={{ width: `${Math.max(3, Math.round(c.prob * 100))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 2: CHINITSU MULTI-WAIT ==================== */}
        {tab === 'chinitsu' && chProb && (
          <div className="bg-[#0b231b]/95 border border-emerald-700/60 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-white">清一色听牌速算（{chProb.suit_label}）</span>
                {(
                  [
                    ['easy', '2+面听'],
                    ['normal', '3+面听'],
                    ['hard', '5+面炼狱'],
                  ] as const
                ).map(([d, lbl]) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setChDiff(d);
                      loadChinitsu(d);
                    }}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                      chDiff === d
                        ? 'bg-emerald-600 border-emerald-400 text-white font-semibold'
                        : 'bg-black/30 border-white/10 text-stone-300'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 font-mono text-amber-300">
                <span className="inline-flex items-center gap-1">
                  <Timer className="w-3.5 h-3.5" /> {chElapsed}s
                </span>
                <button
                  type="button"
                  onClick={() => loadChinitsu()}
                  className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-stone-100 font-sans cursor-pointer"
                >
                  换一题
                </button>
              </div>
            </div>

            {/* 13-tile pure-suit hand */}
            <div className="flex flex-wrap justify-center gap-1 py-4 bg-black/30 rounded-xl border border-white/10">
              {chProb.hand.map((p, i) => (
                <TileSvg key={i} pai={p} size="hand" />
              ))}
            </div>

            {/* 1-9 selectable wait tiles */}
            <div className="space-y-2.5">
              <div className="text-xs text-stone-300 text-center">
                勾选这副手牌的**全部听牌张**（已排除手牌满 4 枚的空听）：
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {chProb.candidate_tiles.map((t) => {
                  const picked = chSelected.includes(t);
                  const isExpected = chGrade?.expected_waits.includes(t);
                  const isMissed = chGrade?.missed.includes(t);
                  const isExtra = chGrade?.extra.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      disabled={Boolean(chGrade)}
                      onClick={() =>
                        setChSelected((prev) =>
                          prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t],
                        )
                      }
                      className={`p-1.5 rounded-xl border transition-all cursor-pointer ${
                        chGrade
                          ? isMissed
                            ? 'bg-amber-500/25 border-amber-400 ring-2 ring-amber-400'
                            : isExtra
                              ? 'bg-red-500/25 border-red-400 opacity-75'
                              : isExpected
                                ? 'bg-emerald-500/30 border-emerald-400 ring-2 ring-emerald-400'
                                : 'bg-black/20 border-white/5 opacity-35'
                          : picked
                            ? 'bg-emerald-600/35 border-emerald-400 -translate-y-1.5 shadow-lg'
                            : 'bg-black/30 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <TileSvg pai={t} size="md" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-center gap-3 pt-2">
              {!chGrade ? (
                <button
                  type="button"
                  disabled={chSelected.length === 0}
                  onClick={submitChinitsu}
                  className="px-6 py-2 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white cursor-pointer"
                >
                  提交核对（已选 {chSelected.length} 张）
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-4">
                  <div className="inline-flex items-center gap-2 text-sm font-bold">
                    {chGrade.correct ? (
                      <span className="text-emerald-300 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-5 h-5" />
                        完全正确！共 {chGrade.wait_count} 面听（用时 {chElapsed} 秒）
                      </span>
                    ) : (
                      <span className="text-amber-300 inline-flex items-center gap-1.5">
                        <XCircle className="w-5 h-5 text-red-400" />
                        正确答案共 {chGrade.wait_count} 面听
                        {chGrade.missed.length > 0 ? ` · 漏选: ${chGrade.missed.join(' ')}` : ''}
                        {chGrade.extra.length > 0 ? ` · 多选: ${chGrade.extra.join(' ')}` : ''}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => loadChinitsu()}
                    className="px-5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                  >
                    下一题
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 3: SCORE QUIZ ==================== */}
        {tab === 'score' && scProb && (
          <div className="bg-[#0b231b]/95 border border-emerald-700/60 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-white">实战和牌番符点数速报</span>
                {(
                  [
                    ['tenhou', '天凤标准'],
                    ['mleague', 'M-League 切上满贯'],
                  ] as const
                ).map(([r, lbl]) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setScRule(r);
                      loadScoreQuiz(r);
                    }}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                      scRule === r
                        ? 'bg-amber-600/85 border-amber-400 text-white font-semibold'
                        : 'bg-black/30 border-white/10 text-stone-300'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => loadScoreQuiz()}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-stone-100 cursor-pointer"
              >
                下一题
              </button>
            </div>

            {/* Round conditions */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-black/30 border border-white/10 rounded-xl px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="px-2 py-0.5 rounded bg-emerald-900/70 border border-emerald-500/40 font-bold text-emerald-200">
                  场风：{WIND_ZH[scProb.round_wind]} · 自风：{WIND_ZH[scProb.seat_wind]}（{scProb.is_oya ? '庄家' : '闲家'}）
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 font-bold text-amber-200">
                  {scProb.is_tsumo ? '自摸' : '荣和'}
                </span>
                {scProb.is_riichi && (
                  <span className="px-2 py-0.5 rounded bg-red-500/25 border border-red-400/50 font-bold text-red-200">
                    立直
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  宝牌指示：
                  {scProb.dora_indicators.map((d, i) => (
                    <TileSvg key={i} pai={d} size="xs" />
                  ))}
                </span>
                {scProb.ura_dora_indicators.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    里宝指示：
                    {scProb.ura_dora_indicators.map((u, i) => (
                      <TileSvg key={i} pai={u} size="xs" />
                    ))}
                  </span>
                )}
              </div>
            </div>

            {/* Winning Hand Display */}
            <div className="flex flex-wrap items-end justify-center gap-3 py-4 bg-black/25 rounded-xl border border-white/10 px-3">
              <div className="flex items-end gap-0.5">
                {scProb.hand.map((p, i) => (
                  <TileSvg key={i} pai={p} size="lg" />
                ))}
              </div>
              <div className="flex flex-col items-center">
                <span className="text-[10px] text-amber-300 font-bold mb-0.5">和牌</span>
                <div className="ring-2 ring-amber-400 rounded">
                  <TileSvg pai={scProb.winning_tile} size="lg" />
                </div>
              </div>
              {scProb.melds.length > 0 && (
                <div className="flex items-end gap-2 ml-2 pl-2 border-l border-white/15">
                  {scProb.melds.map((m, mi) => (
                    <div key={mi} className="flex items-end gap-0.5">
                      {m.tiles.map((t, ti) => (
                        <TileSvg key={ti} pai={t} size="md" />
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Quiz Input Form */}
            {!scSubmitted ? (
              <form onSubmit={submitScoreQuiz} className="flex flex-wrap items-end justify-center gap-3">
                <div>
                  <label className="block text-[11px] text-stone-400 mb-1">番数</label>
                  <input
                    type="number"
                    min={1}
                    max={52}
                    required
                    value={scHan}
                    onChange={(e) => setScHan(e.target.value)}
                    placeholder="如 3"
                    className="w-24 bg-black/40 border border-white/15 rounded-lg px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-stone-400 mb-1">符数（满贯+可空）</label>
                  <input
                    type="number"
                    min={20}
                    max={110}
                    step={5}
                    value={scFu}
                    onChange={(e) => setScFu(e.target.value)}
                    placeholder="如 30"
                    className="w-28 bg-black/40 border border-white/15 rounded-lg px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-stone-400 mb-1">
                    {scProb.is_tsumo
                      ? scProb.is_oya
                        ? '自摸每家付（或总点）'
                        : '自摸（如 1000/2000 或总点）'
                      : '荣和点数（不含本场）'}
                  </label>
                  <input
                    type="text"
                    required
                    value={scPts}
                    onChange={(e) => setScPts(e.target.value)}
                    placeholder={scProb.is_tsumo ? (scProb.is_oya ? '如 2000' : '如 1000/2000') : '如 3900'}
                    className="w-44 bg-black/40 border border-white/15 rounded-lg px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg text-sm font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  核对答案
                </button>
              </form>
            ) : (
              <div className="bg-[#11201c] border border-emerald-500/45 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-base font-bold text-amber-200">
                    标准答案：{scProb.answer.han}番 {scProb.answer.fu > 0 ? `${scProb.answer.fu}符` : ''} ·{' '}
                    <span className="text-emerald-300">{scProb.answer.score_text}</span>
                    {scProb.is_tsumo ? `（总计 ${scProb.answer.base_points}点）` : ''}
                  </div>
                  <button
                    type="button"
                    onClick={() => loadScoreQuiz()}
                    className="px-4 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                  >
                    下一题
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  {scProb.answer.yaku_items.map((y, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-black/35 border border-white/10"
                    >
                      <span className={y.is_dora ? 'text-amber-300' : 'text-stone-100'}>{y.name}</span>
                      <span className="font-mono font-bold text-emerald-300">{y.han}番</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {llmPacket && <LlmShareModal packet={llmPacket} onClose={() => setLlmPacket(null)} />}
    </div>
  );
};
