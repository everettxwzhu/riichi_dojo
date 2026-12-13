import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Eye,
  Flame,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { api } from '../api';
import type {
  LeagueOverviewResponse,
  LeagueRecord,
  LeagueRosterPlayer,
  LeagueRuleId,
  LeagueStandingRow,
} from '../types';

interface LeaguePageProps {
  onStartRound: (leagueId: string) => Promise<void> | void;
  onOpenReview: (replayId: string) => void;
}

function fmtPt(v: number): string {
  const s = Math.abs(v).toFixed(1);
  if (v > 0.001) return `+${s}`;
  if (v < -0.001) return `-${s}`;
  return '0.0';
}

const LINE_COLORS = ['#fbbf24', '#38bdf8', '#f472b6', '#a78bfa'];

const LeagueChartSvg: React.FC<{ league: LeagueRecord }> = ({ league }) => {
  const standings = league.standings || [];
  if (standings.length === 0) return null;
  const maxLen = Math.max(...standings.map((s) => s.pt_history.length));
  if (maxLen <= 1) return null;

  // Always plot Human (bold emerald) + top 3 other leaders
  const human = standings.find((s) => s.is_human);
  const rivals = standings.filter((s) => !s.is_human).slice(0, 3);
  const plotted: { row: LeagueStandingRow; color: string; bold: boolean }[] = [
    ...rivals.map((r, i) => ({ row: r, color: LINE_COLORS[i % LINE_COLORS.length], bold: false })),
    ...(human ? [{ row: human, color: '#34d399', bold: true }] : []),
  ];

  const allVals = plotted.flatMap((p) => p.row.pt_history);
  const maxAbs = Math.max(40, ...allVals.map((v) => Math.abs(v)));
  const W = 520;
  const H = 160;
  const padL = 38;
  const padR = 16;
  const padY = 18;
  const innerW = W - padL - padR;
  const innerH = H - padY * 2;
  const zeroY = padY + innerH / 2;

  const toX = (i: number) => padL + (innerW * i) / Math.max(1, maxLen - 1);
  const toY = (v: number) => zeroY - (v / maxAbs) * (innerH / 2);

  return (
    <div className="bg-[#081713]/90 border border-white/10 rounded-xl p-3.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-bold text-stone-200">赛季积分滚榜走势（你 vs 榜首前三）</span>
        <div className="flex flex-wrap items-center gap-3">
          {plotted.map((p) => (
            <span key={p.row.player_id} className="inline-flex items-center gap-1 text-stone-300">
              <span
                className="w-3 h-1 rounded-full inline-block"
                style={{ backgroundColor: p.color }}
              />
              <span className={p.bold ? 'font-bold text-emerald-300' : ''}>{p.row.name}</span>
            </span>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[160px]">
        <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} stroke="rgba(255,255,255,0.2)" strokeDasharray="4 4" />
        <text x={padL - 5} y={zeroY + 3} textAnchor="end" fill="#78716c" fontSize="9">
          0
        </text>
        <text x={padL - 5} y={padY + 4} textAnchor="end" fill="#6ee7b7" fontSize="9">
          +{Math.round(maxAbs)}
        </text>
        <text x={padL - 5} y={H - padY + 3} textAnchor="end" fill="#fca5a5" fontSize="9">
          -{Math.round(maxAbs)}
        </text>

        {plotted.map((p) => {
          const d = p.row.pt_history
            .map((v, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`)
            .join(' ');
          return (
            <g key={p.row.player_id}>
              <path
                d={d}
                fill="none"
                stroke={p.color}
                strokeWidth={p.bold ? 2.8 : 1.6}
                strokeOpacity={p.bold ? 1 : 0.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {p.bold &&
                p.row.pt_history.map((v, i) => (
                  <circle
                    key={i}
                    cx={toX(i)}
                    cy={toY(v)}
                    r={i === 0 ? 2.2 : 3.5}
                    fill={p.color}
                    stroke="#081713"
                    strokeWidth="1.2"
                  />
                ))}
            </g>
          );
        })}

        {Array.from({ length: maxLen }).map((_, i) => (
          <text key={i} x={toX(i)} y={H - 3} textAnchor="middle" fill="#a8a29e" fontSize="9">
            {i === 0 ? '开赛' : `R${i}`}
          </text>
        ))}
      </svg>
    </div>
  );
};

export const LeaguePage: React.FC<LeaguePageProps> = ({ onStartRound, onOpenReview }) => {
  const [overview, setOverview] = useState<LeagueOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCreator, setShowCreator] = useState(false);
  const [expandedRound, setExpandedRound] = useState<number | null>(null);
  const [expandedHistId, setExpandedHistId] = useState<string | null>(null);

  // League Creation Form State
  const [title, setTitle] = useState('雀道职业个人联赛 · 第1期');
  const [humanName, setHumanName] = useState('你');
  const [rulePreset, setRulePreset] = useState<LeagueRuleId>('saikouisen');
  const [mode, setMode] = useState<'4p-red-half' | '4p-red-east'>('4p-red-half');
  const [numPlayers, setNumPlayers] = useState<8 | 12 | 16>(8);
  const [regularRounds, setRegularRounds] = useState<number>(8);
  const [hasFinals, setHasFinals] = useState<boolean>(true);
  const [finalsHalvePts, setFinalsHalvePts] = useState<boolean>(true);
  const [saveReplays, setSaveReplays] = useState<boolean>(true);
  const [aiDelayMs, setAiDelayMs] = useState<number>(680);
  const [customNpcs, setCustomNpcs] = useState<{ player_id: string; name: string; engine_id: string }[]>([]);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getLeagueState();
      setOverview(data);
      if (!data.active_league) {
        setShowCreator(true);
      }
    } catch (e) {
      setError(`加载职业联赛失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  // Sync default named NPC roster whenever numPlayers or overview changes
  useEffect(() => {
    if (!overview) return;
    const baseRoster: LeagueRosterPlayer[] =
      numPlayers === 16
        ? overview.default_roster_16
        : numPlayers === 12
          ? overview.default_roster_12
          : overview.default_roster_8;
    const npcs = baseRoster
      .filter((p) => !p.is_human)
      .map((p) => ({ player_id: p.player_id, name: p.name, engine_id: p.engine_id }));
    setCustomNpcs(npcs);
  }, [overview, numPlayers]);

  // Poll automatically if active league has any background NPC table still running
  const active = overview?.active_league || null;
  const currentRoundObj = useMemo(() => {
    if (!active) return null;
    return active.rounds.find((r) => r.round_number === active.current_round) || null;
  }, [active]);

  const anyBgRunning = Boolean(
    active &&
      active.rounds.some((r) =>
        r.npc_tables.some(
          (nt) =>
            nt.status === 'running' ||
            ((r.status === 'settling' || r.status === 'playing') && nt.status === 'pending'),
        ),
      ),
  );

  useEffect(() => {
    if (!anyBgRunning) return;
    const timer = setInterval(() => {
      api
        .getLeagueState()
        .then((d) => setOverview(d))
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [anyBgRunning]);

  const applyRosterPreset = (kind: 'all_star' | 'mortal_only' | 'akochan_only') => {
    if (!overview) return;
    const mortals = overview.model_options.filter((m) => m.family === 'mortal');
    const akos = overview.model_options.filter((m) => m.family === 'akochan');
    setCustomNpcs((prev) =>
      prev.map((npc, idx) => {
        if (kind === 'mortal_only' && mortals.length > 0) {
          return { ...npc, engine_id: mortals[idx % mortals.length].engine_id };
        }
        if (kind === 'akochan_only' && akos.length > 0) {
          return { ...npc, engine_id: akos[idx % akos.length].engine_id };
        }
        const baseRoster =
          numPlayers === 16
            ? overview.default_roster_16
            : numPlayers === 12
              ? overview.default_roster_12
              : overview.default_roster_8;
        const match = baseRoster.filter((p) => !p.is_human)[idx];
        return match ? { ...npc, engine_id: match.engine_id } : npc;
      }),
    );
  };

  const handleCreateLeague = async () => {
    setBusy(true);
    setError('');
    try {
      await api.createLeague({
        title,
        human_name: humanName,
        rule_preset: rulePreset,
        mode,
        num_players: numPlayers,
        regular_rounds: regularRounds,
        has_finals: hasFinals,
        finals_rounds: 4,
        finals_halve_pts: finalsHalvePts,
        save_replays: saveReplays,
        ai_delay_ms: aiDelayMs,
        custom_npcs: customNpcs,
      });
      setShowCreator(false);
      await loadState();
    } catch (e) {
      setError(`创建联赛失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePlayCurrentRound = async () => {
    if (!active) return;
    setBusy(true);
    setError('');
    try {
      await onStartRound(active.league_id);
    } catch (e) {
      setError(`开打本轮失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSimAiFinals = async () => {
    if (!active || !currentRoundObj) return;
    setBusy(true);
    setError('');
    try {
      await api.simLeagueFinalsRound(active.league_id, currentRoundObj.round_number);
      await loadState();
    } catch (e) {
      setError(`演算决定战失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveActive = async () => {
    if (!active) return;
    setBusy(true);
    try {
      await api.finishLeagueEarly(active.league_id);
      setShowCreator(true);
      await loadState();
    } finally {
      setBusy(false);
    }
  };

  const rosterById = useMemo(() => {
    const map: Record<string, LeagueRosterPlayer> = {};
    if (active) {
      for (const p of active.roster) map[p.player_id] = p;
    }
    return map;
  }, [active]);

  const standingById = useMemo(() => {
    const map: Record<string, LeagueStandingRow> = {};
    if (active) {
      for (const s of active.standings) map[s.player_id] = s;
    }
    return map;
  }, [active]);

  const humanStanding = active ? standingById['human'] : null;
  const leaderPt = active && active.standings.length > 0 ? active.standings[0].total_pt : 0;

  return (
    <div className="flex-1 overflow-y-auto tenhou-felt">
      <div className="max-w-[1180px] mx-auto px-6 py-7 space-y-6">
        {/* === TOP HEADER === */}
        <div className="rounded-2xl border border-amber-400/45 bg-gradient-to-br from-[#13140b]/95 via-[#0d1d17]/95 to-[#081713]/95 px-6 py-5 shadow-2xl flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-[700px]">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-500/20 text-amber-200 border border-amber-400/50">
                <Trophy className="w-3.5 h-3.5 text-amber-300" />
                全员真实 AI 模型 · 同轮 NPC 桌真实模型同步推理
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-200 border border-emerald-400/35">
                6 套职业规则任选（最高位战 / 联盟公式A / 全国雀庄公式 / M-League）
              </span>
            </div>
            <h1 className="text-2xl font-black tracking-wide text-stone-100 flex items-center gap-2.5">
              <Crown className="w-6 h-6 text-amber-400" />
              雀道职业个人联赛
            </h1>
            <p className="text-xs text-stone-300 leading-relaxed">
              与有名有姓的职业 AI 选手同场竞技：融合 Mortal 六大推理层 Q 值/温度流派与 Akochan 八大深度战术配分，每轮均衡卓组抽签、全桌真实模型演算并实时结算 pt 滚榜！
            </p>
          </div>

          <div className="flex items-center gap-2">
            {active && (
              <button
                type="button"
                onClick={() => setShowCreator((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 border border-white/15 text-stone-100 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {showCreator ? '回到当前赛季' : '开启新赛季'}
              </button>
            )}
            <button
              type="button"
              onClick={loadState}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
              title="刷新滚榜与后台桌进度"
            >
              <RefreshCw className={`w-4 h-4 ${anyBgRunning ? 'animate-spin text-amber-300' : ''}`} />
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-red-950/75 border border-red-500/50 px-4 py-3 text-xs text-red-200">
            {error}
          </div>
        )}

        {loading && !overview && (
          <div className="py-16 flex items-center justify-center gap-2 text-stone-300 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
            正在载入联赛数据与模型名册…
          </div>
        )}

        {/* === ACTIVE LEAGUE DASHBOARD === */}
        {active && !showCreator && (
          <div className="space-y-5">
            {/* Active Season Status & Next Round Draw */}
            <div className="bg-[#091c17]/94 border border-emerald-600/45 rounded-2xl p-5 shadow-2xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-400 text-stone-950">
                      {active.phase_label}
                    </span>
                    <h2 className="text-lg font-black text-stone-100">{active.title}</h2>
                    <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 font-semibold">
                      {active.rule_spec.name}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-400 flex flex-wrap gap-3">
                    <span>{active.rule_spec.summary}</span>
                    <span>
                      进度：已完成 <strong className="text-stone-200">{active.completed_rounds}</strong> /{' '}
                      {active.rounds.length} 轮
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {humanStanding && (
                    <div className="bg-black/40 border border-emerald-400/35 rounded-xl px-3.5 py-2 text-right">
                      <div className="text-[10px] text-stone-400">你的当前顺位</div>
                      <div className="flex items-baseline gap-2 font-mono">
                        <span className="text-lg font-black text-amber-300">第 {humanStanding.rank} 名</span>
                        <span
                          className={`text-sm font-black ${
                            humanStanding.total_pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                          }`}
                        >
                          {fmtPt(humanStanding.total_pt)} pt
                        </span>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleArchiveActive}
                    className="px-3 py-2 rounded-lg text-xs font-semibold bg-white/5 hover:bg-red-950/60 border border-white/10 hover:border-red-400/40 text-stone-300 hover:text-red-200 cursor-pointer"
                  >
                    结束本赛季
                  </button>
                </div>
              </div>

              {/* Current Round Draw Card */}
              {active.status !== 'finished' && currentRoundObj && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Flame className="w-4 h-4 text-amber-400" />
                      <span className="text-sm font-black text-amber-200">
                        {currentRoundObj.phase === 'finals'
                          ? `决定战 第 ${currentRoundObj.round_number - active.total_regular_rounds} 战 · 卓组对阵`
                          : `第 ${currentRoundObj.round_number} 轮 / 共 ${active.total_regular_rounds} 轮 · 卓组抽签`}
                      </span>
                      {currentRoundObj.status === 'settling' && (
                        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/45">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          同轮 NPC 桌真实模型演算中，完赛后自动滚榜…
                        </span>
                      )}
                    </div>

                    {currentRoundObj.human_table.player_ids.includes('human') ? (
                      currentRoundObj.human_table.status !== 'done' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handlePlayCurrentRound}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-black text-xs text-stone-950 bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 hover:from-amber-200 hover:to-amber-400 shadow-lg cursor-pointer disabled:opacity-60"
                        >
                          {busy ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Play className="w-4 h-4 fill-current" />
                          )}
                          {active.current_game_id
                            ? `回到第 ${currentRoundObj.round_number} 轮牌桌`
                            : `上桌开打第 ${currentRoundObj.round_number} 轮`}
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleSimAiFinals}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-black text-xs text-white bg-emerald-600 hover:bg-emerald-500 shadow-lg cursor-pointer disabled:opacity-60"
                      >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                        用真实模型演算本轮 AI 决定战
                      </button>
                    )}
                  </div>

                  {/* Table 1 (Your Table) + Other NPC Tables */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {/* Table 1 */}
                    <div className="rounded-xl bg-gradient-to-br from-emerald-950/65 to-black/45 border border-emerald-400/45 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-black text-emerald-200">
                          第 1 桌 · {currentRoundObj.human_table.player_ids.includes('human') ? '你的本轮对战桌' : '决定战主桌'}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200">
                          {currentRoundObj.human_table.status === 'done' ? '已完赛' : '真实模型实战'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {currentRoundObj.human_table.player_ids.map((pid) => {
                          const p = rosterById[pid];
                          const st = standingById[pid];
                          return (
                            <div
                              key={pid}
                              className={`rounded-lg px-2.5 py-2 border text-xs ${
                                pid === 'human'
                                  ? 'bg-emerald-500/15 border-emerald-400/55'
                                  : 'bg-black/35 border-white/10'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold text-stone-100 truncate">{p?.name || pid}</span>
                                <span className="text-[10px] font-mono text-amber-300">#{st?.rank ?? '-'}</span>
                              </div>
                              <div className="flex items-center justify-between gap-1 mt-0.5 text-[10px]">
                                <span className="text-stone-400 truncate">{p?.style_tag || ''}</span>
                                <span
                                  className={`font-mono font-bold ${
                                    (st?.total_pt ?? 0) >= 0 ? 'text-emerald-300' : 'text-red-400'
                                  }`}
                                >
                                  {fmtPt(st?.total_pt ?? 0)}
                                </span>
                              </div>
                              {pid !== 'human' && (
                                <div className="text-[9px] text-stone-500 truncate mt-0.5">{p?.engine_label}</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Other NPC Tables */}
                    {currentRoundObj.npc_tables.length > 0 && (
                      <div className="rounded-xl bg-black/30 border border-white/10 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-stone-200">
                            同轮其他桌（{currentRoundObj.npc_tables.length} 桌 · 后台真实模型推理）
                          </span>
                        </div>
                        <div className="space-y-2">
                          {currentRoundObj.npc_tables.map((nt) => {
                            const pct =
                              nt.status === 'done'
                                ? 100
                                : nt.status === 'error'
                                  ? 0
                                  : Math.max(0, Math.min(100, nt.progress_pct ?? (nt.status === 'running' ? 12 : 0)));
                            return (
                              <div
                                key={nt.table_index}
                                className="rounded-lg bg-black/35 border border-white/10 px-3 py-2 text-xs space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-stone-200">第 {nt.table_index} 桌</span>
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                                        nt.status === 'done'
                                          ? 'bg-emerald-500/20 text-emerald-300'
                                          : nt.status === 'running'
                                            ? 'bg-amber-500/20 text-amber-200'
                                            : nt.status === 'error'
                                              ? 'bg-red-500/20 text-red-300'
                                              : 'bg-white/5 text-stone-400'
                                      }`}
                                    >
                                      {nt.status === 'done'
                                        ? '已完赛'
                                        : nt.status === 'running'
                                          ? nt.progress || '真实模型推理中…'
                                          : nt.status === 'error'
                                            ? nt.progress || '推理异常'
                                            : '等待开赛后自动推理'}
                                    </span>
                                    <span
                                      className={`font-mono text-[11px] font-bold w-9 text-right ${
                                        nt.status === 'done'
                                          ? 'text-emerald-300'
                                          : nt.status === 'running'
                                            ? 'text-amber-300'
                                            : 'text-stone-500'
                                      }`}
                                    >
                                      {pct}%
                                    </span>
                                  </div>
                                </div>
                                {/* Auto-Inference Real-Time Progress Bar */}
                                <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-500 ${
                                      nt.status === 'done'
                                        ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                                        : nt.status === 'running'
                                          ? 'bg-gradient-to-r from-amber-500 via-yellow-400 to-emerald-400 animate-pulse'
                                          : nt.status === 'error'
                                            ? 'bg-red-500'
                                            : 'bg-stone-600/40'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <div className="flex flex-wrap gap-1.5 text-[11px] text-stone-300">
                                  {nt.player_ids.map((pid) => (
                                    <span
                                      key={pid}
                                      className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10"
                                    >
                                      {rosterById[pid]?.name || pid}
                                      <span className="text-[9px] text-stone-400 ml-1">
                                        ({rosterById[pid]?.style_tag})
                                      </span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Season Champion Banner */}
              {active.status === 'finished' && active.champion && (
                <div className="rounded-xl bg-gradient-to-r from-amber-500/25 via-yellow-500/15 to-emerald-900/40 border border-amber-400/60 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Trophy className="w-8 h-8 text-amber-300" />
                    <div>
                      <div className="text-xs text-amber-200 font-bold">赛季总冠军诞生！</div>
                      <div className="text-lg font-black text-white">
                        {active.champion.name}
                        <span className="ml-2 font-mono text-amber-300">
                          {fmtPt(active.champion.total_pt)} pt
                        </span>
                      </div>
                      <div className="text-[11px] text-stone-300">{active.champion.engine_label}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCreator(true)}
                    className="px-4 py-2 rounded-xl font-black text-xs bg-amber-400 hover:bg-amber-300 text-stone-950 cursor-pointer"
                  >
                    开启下一赛季
                  </button>
                </div>
              )}
            </div>

            {/* === LIVE ROLLING STANDINGS TABLE (滚榜) + TRAJECTORY CHART === */}
            <div className="bg-[#091c17]/94 border border-[#245c4e]/75 rounded-2xl p-5 shadow-2xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-black text-stone-100 flex items-center gap-2">
                  <Award className="w-5 h-5 text-amber-400" />
                  联赛实时积分滚榜（共 {active.standings.length} 位选手）
                </h3>
                <div className="text-[11px] text-stone-400 flex items-center gap-3">
                  {active.config.has_finals && active.status === 'regular' && (
                    <span className="text-emerald-300">● 前 4 名晋级决定战</span>
                  )}
                  {active.standings.length >= 12 && active.status === 'regular' && (
                    <span className="text-red-300">● 后 4 名降级区</span>
                  )}
                </div>
              </div>

              <LeagueChartSvg league={active} />

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] text-stone-400 border-b border-white/15">
                      <th className="py-2 px-2">名次</th>
                      <th className="py-2 px-2">选手</th>
                      <th className="py-2 px-2">模型与流派</th>
                      <th className="py-2 px-2 text-center">半庄</th>
                      <th className="py-2 px-2 text-center">1-2-3-4</th>
                      <th className="py-2 px-2 text-right">均顺</th>
                      <th className="py-2 px-2 text-right">最高分</th>
                      <th className="py-2 px-2 text-right">上轮</th>
                      <th className="py-2 px-2 text-right">总积分 (pt)</th>
                      <th className="py-2 px-2 text-right">距榜首</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.standings.map((row, idx) => {
                      const gap = round1(row.total_pt - leaderPt);
                      const isCutLineTop4 =
                        active.config.has_finals && active.status === 'regular' && idx === 3;
                      const isDemotionLine =
                        active.standings.length >= 12 &&
                        active.status === 'regular' &&
                        idx === active.standings.length - 5;
                      return (
                        <tr
                          key={row.player_id}
                          className={`border-b ${
                            isCutLineTop4
                              ? 'border-b-2 border-b-emerald-400/75'
                              : isDemotionLine
                                ? 'border-b-2 border-b-red-500/65'
                                : 'border-white/5'
                          } ${row.is_human ? 'bg-emerald-500/15' : 'hover:bg-white/5'}`}
                        >
                          <td className="py-2 px-2 font-mono whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <span
                                className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-black ${
                                  row.rank === 1
                                    ? 'bg-amber-400 text-stone-950'
                                    : row.rank <= 4
                                      ? 'bg-emerald-700/80 text-emerald-100'
                                      : 'bg-stone-800 text-stone-300'
                                }`}
                              >
                                {row.rank}
                              </span>
                              {row.rank_delta > 0 && (
                                <span className="inline-flex items-center text-[10px] text-emerald-300 font-bold">
                                  <ArrowUp className="w-3 h-3" />
                                  {row.rank_delta}
                                </span>
                              )}
                              {row.rank_delta < 0 && (
                                <span className="inline-flex items-center text-[10px] text-red-400 font-bold">
                                  <ArrowDown className="w-3 h-3" />
                                  {Math.abs(row.rank_delta)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-2 font-bold text-stone-100 whitespace-nowrap">
                            {row.name}
                            {row.is_human && (
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/30 text-emerald-200 border border-emerald-400/50">
                                本人
                              </span>
                            )}
                            {row.in_finals && active.status === 'finals' && (
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.2 rounded bg-amber-400/25 text-amber-200 border border-amber-400/45">
                                决战
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-amber-200 font-semibold">
                                {row.style_tag}
                              </span>
                              <span className="text-[11px] text-stone-400">{row.engine_label}</span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-stone-300">{row.games}</td>
                          <td className="py-2 px-2 text-center font-mono text-[11px] text-stone-400">
                            {row.ranks_count.join('-')}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-stone-200">
                            {row.games > 0 ? row.avg_rank.toFixed(2) : '-'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-stone-300">
                            {row.max_score > 0 ? row.max_score.toLocaleString() : '-'}
                          </td>
                          <td
                            className={`py-2 px-2 text-right font-mono ${
                              row.last_pt > 0
                                ? 'text-emerald-300'
                                : row.last_pt < 0
                                  ? 'text-red-400'
                                  : 'text-stone-500'
                            }`}
                          >
                            {row.games > 0 ? fmtPt(row.last_pt) : '-'}
                          </td>
                          <td
                            className={`py-2 px-2 text-right font-mono text-sm font-black ${
                              row.total_pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                            }`}
                          >
                            {fmtPt(row.total_pt)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-[11px] text-stone-400">
                            {idx === 0 ? '榜首' : fmtPt(gap)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* === COMPLETED ROUNDS LOG === */}
            {active.rounds.some((r) => r.status === 'done') && (
              <div className="bg-[#091c17]/90 border border-white/10 rounded-2xl p-5 space-y-2.5">
                <h3 className="text-sm font-black text-stone-200">往轮全桌战报</h3>
                <div className="space-y-2">
                  {active.rounds
                    .filter((r) => r.status === 'done')
                    .reverse()
                    .map((r) => {
                      const isOpen = expandedRound === r.round_number;
                      const hRes = r.human_table.result;
                      const hIdx = hRes ? hRes.player_ids.indexOf('human') : -1;
                      return (
                        <div
                          key={r.round_number}
                          className="rounded-xl bg-black/30 border border-white/10 overflow-hidden"
                        >
                          <div
                            onClick={() => setExpandedRound(isOpen ? null : r.round_number)}
                            className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-white/5 cursor-pointer text-xs"
                          >
                            <div className="flex items-center gap-2.5">
                              <span className="font-bold text-amber-200">
                                {r.phase === 'finals' ? '决定战' : '常规赛'} 第 {r.round_number} 轮
                              </span>
                              {hRes && hIdx >= 0 && (
                                <span className="font-mono text-stone-300">
                                  你的成绩：{hRes.ranks[hIdx]} 位 · {hRes.scores[hIdx].toLocaleString()} 点（
                                  <strong
                                    className={hRes.pts[hIdx] >= 0 ? 'text-emerald-300' : 'text-red-400'}
                                  >
                                    {fmtPt(hRes.pts[hIdx])} pt
                                  </strong>
                                  ）
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {r.human_table.replay_id && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenReview(r.human_table.replay_id!);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600/35 hover:bg-emerald-600/60 border border-emerald-400/45 text-emerald-100 text-[11px] cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  复盘本战
                                </button>
                              )}
                              {isOpen ? (
                                <ChevronUp className="w-4 h-4 text-stone-400" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-stone-400" />
                              )}
                            </div>
                          </div>

                          {isOpen && (
                            <div className="px-4 pb-3 pt-2 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                              {[
                                { label: '第 1 桌（主桌）', res: r.human_table.result },
                                ...r.npc_tables.map((nt) => ({
                                  label: `第 ${nt.table_index} 桌（真实模型 NPC 桌）`,
                                  res: nt.result,
                                })),
                              ].map(
                                (tb, ti) =>
                                  tb.res && (
                                    <div
                                      key={ti}
                                      className="rounded-lg bg-black/35 border border-white/10 p-2.5 space-y-1"
                                    >
                                      <div className="text-[11px] font-bold text-stone-300 mb-1">
                                        {tb.label}
                                      </div>
                                      {[0, 1, 2, 3]
                                        .sort((a, b) => tb.res!.ranks[a] - tb.res!.ranks[b])
                                        .map((s) => (
                                          <div
                                            key={s}
                                            className="flex items-center justify-between font-mono text-[11px]"
                                          >
                                            <span className="font-sans text-stone-200">
                                              {tb.res!.ranks[s]}位 {tb.res!.names[s]}
                                            </span>
                                            <span>
                                              <span className="text-stone-400 mr-2">
                                                {tb.res!.scores[s].toLocaleString()}
                                              </span>
                                              <span
                                                className={
                                                  tb.res!.pts[s] >= 0
                                                    ? 'text-emerald-300 font-bold'
                                                    : 'text-red-400 font-bold'
                                                }
                                              >
                                                {fmtPt(tb.res!.pts[s])}
                                              </span>
                                            </span>
                                          </div>
                                        ))}
                                    </div>
                                  ),
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* === LEAGUE CREATION WIZARD === */}
        {showCreator && overview && (
          <div className="bg-[#091c17]/94 border border-[#245c4e]/75 rounded-2xl p-6 shadow-2xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-black text-amber-200 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                创建新赛季 · 职业个人联赛
              </h2>
              <span className="text-xs text-stone-400">
                所有选手均由本机真实 AI 模型驱动（Mortal 流派偏移 + Akochan 深度战术）
              </span>
            </div>

            {/* Step 1: Rule Selection (6 Official Rulesets) */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-stone-200">1. 选择联赛规则（任意组合）</div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {overview.rulesets.map((rs) => {
                  const sel = rulePreset === rs.id;
                  return (
                    <button
                      key={rs.id}
                      type="button"
                      onClick={() => setRulePreset(rs.id)}
                      className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer space-y-1.5 ${
                        sel
                          ? 'bg-emerald-950/75 border-emerald-400 ring-1 ring-emerald-400/50 shadow-lg'
                          : 'bg-black/30 border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-black text-stone-100">{rs.name}</span>
                        {sel && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {rs.tags.map((t) => (
                          <span
                            key={t}
                            className="text-[10px] px-1.5 py-0.2 rounded bg-white/5 border border-white/10 text-amber-200"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                      <p className="text-[11px] text-stone-400 leading-snug">{rs.uma_label}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: League Format & Options */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-white/10 text-xs">
              <div className="space-y-2.5 bg-black/25 rounded-xl p-3.5 border border-white/10">
                <div className="font-bold text-amber-200">2. 赛事名称与你的参赛名</div>
                <div>
                  <label className="block text-[11px] text-stone-400 mb-1">联赛名称</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-stone-400 mb-1">你的参赛姓名</label>
                  <input
                    type="text"
                    value={humanName}
                    onChange={(e) => setHumanName(e.target.value)}
                    className="w-full bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
                  />
                </div>
              </div>

              <div className="space-y-2.5 bg-black/25 rounded-xl p-3.5 border border-white/10">
                <div className="font-bold text-amber-200">3. 参赛规模与常规赛轮数</div>
                <div>
                  <div className="text-[11px] text-stone-400 mb-1">参赛人数（含你本人）</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([8, 12, 16] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setNumPlayers(n)}
                        className={`py-1.5 rounded-lg font-mono font-bold border cursor-pointer ${
                          numPlayers === n
                            ? 'bg-emerald-600 text-white border-emerald-400'
                            : 'bg-black/35 text-stone-300 border-white/10'
                        }`}
                      >
                        {n}人 ({n / 4}桌)
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-stone-400 mb-1">常规赛轮数（每轮每人 1 战）</div>
                  <div className="grid grid-cols-5 gap-1">
                    {[4, 6, 8, 10, 12].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRegularRounds(r)}
                        className={`py-1 rounded font-mono font-bold border cursor-pointer ${
                          regularRounds === r
                            ? 'bg-emerald-600 text-white border-emerald-400'
                            : 'bg-black/35 text-stone-300 border-white/10'
                        }`}
                      >
                        {r}轮
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 bg-black/25 rounded-xl p-3.5 border border-white/10">
                <div className="font-bold text-amber-200">4. 单局赛制与决定战</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['4p-red-half', '半庄战（推荐）'],
                      ['4p-red-east', '东风战（快节奏）'],
                    ] as const
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={`py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                        mode === m
                          ? 'bg-emerald-600 text-white border-emerald-400'
                          : 'bg-black/35 text-stone-300 border-white/10'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="space-y-1.5 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer text-stone-300">
                    <input
                      type="checkbox"
                      checked={hasFinals}
                      onChange={(e) => setHasFinals(e.target.checked)}
                      className="accent-amber-400"
                    />
                    <span>开启前 4 名「决定战 Final 4 战」</span>
                  </label>
                  {hasFinals && (
                    <label className="flex items-center gap-2 cursor-pointer text-stone-400 pl-5">
                      <input
                        type="checkbox"
                        checked={finalsHalvePts}
                        onChange={(e) => setFinalsHalvePts(e.target.checked)}
                        className="accent-amber-400"
                      />
                      <span>常规赛积分折半带入决定战</span>
                    </label>
                  )}
                  <label className="flex items-center gap-2 cursor-pointer text-stone-300">
                    <input
                      type="checkbox"
                      checked={saveReplays}
                      onChange={(e) => setSaveReplays(e.target.checked)}
                      className="accent-emerald-400"
                    />
                    <span>将我的联赛牌谱存入复盘库</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Step 3: Named Pro Model Roster Editor */}
            <div className="space-y-2.5 pt-2 border-t border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
                  <Users className="w-4 h-4 text-amber-400" />
                  5. 参赛职业选手名册（{customNpcs.length} 位真实模型对手 · 姓名与流派均可自定义）
                </div>
                <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
                  <button
                    type="button"
                    onClick={() => applyRosterPreset('all_star')}
                    className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-emerald-200 cursor-pointer"
                  >
                    Mortal + Akochan 全明星
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRosterPreset('mortal_only')}
                    className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-amber-200 cursor-pointer"
                  >
                    全员 Mortal 六流派
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRosterPreset('akochan_only')}
                    className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-sky-200 cursor-pointer"
                  >
                    全员 Akochan 八战术
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {customNpcs.map((npc, idx) => (
                  <div
                    key={npc.player_id}
                    className="bg-black/30 border border-white/10 rounded-xl p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-stone-500 w-5">#{idx + 1}</span>
                      <input
                        type="text"
                        value={npc.name}
                        onChange={(e) => {
                          const v = e.target.value;
                          setCustomNpcs((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, name: v } : item)),
                          );
                        }}
                        className="flex-1 bg-black/45 border border-white/10 rounded px-2 py-1 text-xs font-bold text-stone-100"
                        placeholder="选手姓名"
                      />
                    </div>
                    <select
                      value={npc.engine_id}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCustomNpcs((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, engine_id: v } : item)),
                        );
                      }}
                      className="w-full bg-[#122520] border border-white/15 rounded-lg px-2 py-1 text-[11px] text-stone-200"
                    >
                      {overview.model_options.map((opt) => (
                        <option key={opt.engine_id} value={opt.engine_id}>
                          {opt.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-white/10">
              <div className="flex items-center gap-2 text-xs text-stone-400">
                <span>AI 出牌节奏：</span>
                {[380, 680, 1050].map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => setAiDelayMs(ms)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      aiDelayMs === ms
                        ? 'bg-emerald-600 text-white border-emerald-400'
                        : 'bg-black/30 border-white/10 text-stone-300'
                    }`}
                  >
                    {ms === 380 ? '较快' : ms === 680 ? '标准' : '舒缓'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleCreateLeague}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl font-black text-sm text-stone-950 bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 hover:from-amber-200 hover:to-amber-400 shadow-xl cursor-pointer disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trophy className="w-4 h-4" />}
                抽签排表并开启本赛季
              </button>
            </div>
          </div>
        )}

        {/* === ARCHIVED SEASONS HALL OF FAME === */}
        {overview && overview.history.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-base font-black text-stone-100 flex items-center gap-2 px-1">
              <Shield className="w-4 h-4 text-amber-400" />
              历届联赛荣誉殿堂（{overview.history.length} 季）
            </h3>
            <div className="space-y-2.5">
              {overview.history.map((h) => {
                const open = expandedHistId === h.league_id;
                const me = h.standings.find((s) => s.is_human);
                return (
                  <div
                    key={h.league_id}
                    className="rounded-2xl bg-[#091c17]/90 border border-white/12 overflow-hidden"
                  >
                    <div
                      onClick={() => setExpandedHistId(open ? null : h.league_id)}
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/5 cursor-pointer text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-stone-100">{h.title}</span>
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/35">
                            {h.rule_spec.short}
                          </span>
                          <span className="text-stone-500">{h.created_at}</span>
                        </div>
                        <div className="text-stone-400">
                          冠军：
                          <strong className="text-amber-300">
                            {h.champion?.name || '-'} ({fmtPt(h.champion?.total_pt ?? 0)} pt)
                          </strong>
                          {me && (
                            <span className="ml-3">
                              你的成绩：第 <strong className="text-stone-100">{me.rank}</strong> 名（
                              <strong className={me.total_pt >= 0 ? 'text-emerald-300' : 'text-red-400'}>
                                {fmtPt(me.total_pt)} pt
                              </strong>
                              ）
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          await api.deleteLeagueHistory(h.league_id);
                          await loadState();
                        }}
                        className="p-1.5 rounded-lg text-stone-500 hover:text-red-300 hover:bg-red-950/50 cursor-pointer"
                        title="删除此历史赛季"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {open && (
                      <div className="px-5 pb-4 pt-2 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                        {h.standings.map((row) => (
                          <div
                            key={row.player_id}
                            className={`flex items-center justify-between px-3 py-1.5 rounded-lg border ${
                              row.is_human
                                ? 'bg-emerald-500/15 border-emerald-400/45'
                                : 'bg-black/30 border-white/10'
                            }`}
                          >
                            <span>
                              <strong className="font-mono text-amber-300 mr-2">#{row.rank}</strong>
                              <span className="font-bold text-stone-100">{row.name}</span>
                              <span className="text-[10px] text-stone-400 ml-1.5">{row.style_tag}</span>
                            </span>
                            <span
                              className={`font-mono font-bold ${
                                row.total_pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                              }`}
                            >
                              {fmtPt(row.total_pt)} pt
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
