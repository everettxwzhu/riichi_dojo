import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Award,
  BarChart3,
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
  RotateCcw,
  Shield,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { HanchanScoreChart } from './HanchanScoreChart';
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
  const [expandedRoundChartTable, setExpandedRoundChartTable] = useState<Record<number, number>>({});
  const [expandedHistId, setExpandedHistId] = useState<string | null>(null);
  const [standingsTab, setStandingsTab] = useState<'overview' | 'pro_stats'>('overview');
  const [sortBy, setSortBy] = useState<string>('rank');
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [showResetBar, setShowResetBar] = useState(false);
  const [resetTargetRound, setResetTargetRound] = useState<number>(1);
  const [resetSuccessMsg, setResetSuccessMsg] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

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

  const applyRosterPreset = (kind: 'all_star' | 'new_gen_only' | 'mortal_only' | 'akochan_only') => {
    if (!overview) return;
    const mortals = overview.model_options.filter((m) => m.family === 'mortal');
    const akos = overview.model_options.filter((m) => m.family === 'akochan');
    const newGens = overview.model_options.filter(
      (m) => m.family === 'mikiri' || m.family === 'pxr' || m.family === 'epsilon',
    );
    setCustomNpcs((prev) =>
      prev.map((npc, idx) => {
        if (kind === 'new_gen_only' && newGens.length > 0) {
          return { ...npc, engine_id: newGens[idx % newGens.length].engine_id };
        }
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
      setShowResetBar(false);
      await loadState();
    } finally {
      setBusy(false);
    }
  };

  // Eligible rounds for "重置到第 n 轮开打前": all rounds 1..k where every prior round < k is done
  const resettableRounds = useMemo(() => {
    if (!active) return [];
    const list: { roundNumber: number; phase: 'regular' | 'finals'; label: string }[] = [];
    for (const r of active.rounds) {
      const priorAllDone = active.rounds
        .filter((prev) => prev.round_number < r.round_number)
        .every((prev) => prev.status === 'done');
      if (!priorAllDone) break;
      const phaseTag =
        r.phase === 'finals'
          ? `决定战 第 ${r.round_number - active.total_regular_rounds} 战`
          : `常规赛 第 ${r.round_number} 轮`;
      list.push({
        roundNumber: r.round_number,
        phase: r.phase,
        label: `第 ${r.round_number} 轮开打前（${phaseTag}）`,
      });
    }
    return list;
  }, [active]);

  const openResetBarFor = (targetRound?: number) => {
    if (!active || resettableRounds.length === 0) return;
    const maxAvail = resettableRounds[resettableRounds.length - 1].roundNumber;
    const desired = targetRound ?? Math.min(active.current_round, maxAvail);
    setResetTargetRound(Math.max(1, Math.min(desired, maxAvail)));
    setResetSuccessMsg('');
    setShowResetBar(true);
  };

  const handleConfirmResetToRound = async () => {
    if (!active) return;
    setBusy(true);
    setError('');
    setResetSuccessMsg('');
    try {
      await api.resetLeagueToRound(active.league_id, resetTargetRound);
      setShowResetBar(false);
      setExpandedRound(null);
      setResetSuccessMsg(`已重置到第 ${resetTargetRound} 轮开打前，积分榜与统计数据已按前 ${resetTargetRound - 1} 轮精确重算。`);
      await loadState();
    } catch (e) {
      setError(`重置轮次失败：${e instanceof Error ? e.message : String(e)}`);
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

  const toggleSort = (key: string, defaultAsc = false) => {
    if (sortBy === key) {
      setSortAsc((v) => !v);
    } else {
      setSortBy(key);
      setSortAsc(defaultAsc);
    }
  };

  const sortedStandings = useMemo(() => {
    if (!active) return [];
    const list = [...active.standings];
    const getVal = (r: LeagueStandingRow, k: string): number => {
      switch (k) {
        case 'rank':
          return r.rank;
        case 'total_pt':
          return r.total_pt;
        case 'last_pt':
          return r.last_pt;
        case 'avg_rank':
          return r.games > 0 ? r.avg_rank : 99;
        case 'top_rate':
          return r.top_rate ?? (r.games > 0 ? (r.ranks_count[0] / r.games) * 100 : 0);
        case 'ren_tai_rate':
          return r.ren_tai_rate ?? (r.games > 0 ? ((r.ranks_count[0] + r.ranks_count[1]) / r.games) * 100 : 0);
        case 'last_avoid_rate':
          return r.last_avoid_rate ?? (r.games > 0 ? ((r.games - r.ranks_count[3]) / r.games) * 100 : 0);
        case 'max_score':
          return r.max_score;
        case 'avg_score':
          return r.avg_score ?? 0;
        case 'kyokus':
          return r.kyokus ?? 0;
        case 'win_rate':
          return r.win_rate ?? 0;
        case 'deal_in_rate':
          return r.deal_in_rate ?? 0;
        case 'win_minus_dealin':
          return r.win_minus_dealin ?? 0;
        case 'riichi_rate':
          return r.riichi_rate ?? 0;
        case 'furo_rate':
          return r.furo_rate ?? 0;
        case 'tsumo_rate':
          return r.tsumo_rate ?? 0;
        case 'avg_win_score':
          return r.avg_win_score ?? 0;
        case 'avg_deal_in_score':
          return r.avg_deal_in_score ?? 0;
        case 'mangan_plus':
          return r.mangan_plus ?? 0;
        default:
          return r.rank;
      }
    };
    list.sort((a, b) => {
      const va = getVal(a, sortBy);
      const vb = getVal(b, sortBy);
      if (va === vb) return a.rank - b.rank;
      return sortAsc ? va - vb : vb - va;
    });
    return list;
  }, [active, sortBy, sortAsc]);

  const leagueAnalytics = useMemo(() => {
    if (!active) return null;
    const played = active.standings.filter((r) => r.games > 0);
    if (played.length === 0) return null;

    const totalKyokusAll = played.reduce((acc, r) => acc + (r.kyokus ?? 0), 0);
    const totalWinsAll = played.reduce((acc, r) => acc + (r.wins ?? 0), 0);
    const totalDealInsAll = played.reduce((acc, r) => acc + (r.deal_ins ?? 0), 0);
    const totalRiichisAll = played.reduce((acc, r) => acc + (r.riichis ?? 0), 0);
    const totalFuroAll = played.reduce((acc, r) => acc + (r.furo_kyokus ?? 0), 0);
    const totalWinPtsAll = played.reduce((acc, r) => acc + (r.win_points_sum ?? 0), 0);
    const totalDealInPtsAll = played.reduce((acc, r) => acc + (r.deal_in_points_sum ?? 0), 0);
    const totalManganAll = played.reduce((acc, r) => acc + (r.mangan_plus ?? 0), 0);
    const totalYakumanAll = played.reduce((acc, r) => acc + (r.yakuman_count ?? 0), 0);
    const totalTablesDone = active.rounds.reduce(
      (acc, r) =>
        acc +
        (r.human_table.status === 'done' ? 1 : 0) +
        r.npc_tables.filter((nt) => nt.status === 'done').length,
      0,
    );

    const withKyokus = played.filter((r) => (r.kyokus ?? 0) > 0);
    const pickBest = (
      arr: LeagueStandingRow[],
      fn: (r: LeagueStandingRow) => number,
      lowest = false,
    ): LeagueStandingRow | null => {
      if (arr.length === 0) return null;
      return arr.reduce((best, cur) => {
        const vb = fn(best);
        const vc = fn(cur);
        return lowest ? (vc < vb ? cur : best) : vc > vb ? cur : best;
      });
    };

    const avgWinRate = totalKyokusAll > 0 ? round1((totalWinsAll / totalKyokusAll) * 100) : 0;
    const avgDealInRate = totalKyokusAll > 0 ? round1((totalDealInsAll / totalKyokusAll) * 100) : 0;
    const avgRiichiRate = totalKyokusAll > 0 ? round1((totalRiichisAll / totalKyokusAll) * 100) : 0;
    const avgFuroRate = totalKyokusAll > 0 ? round1((totalFuroAll / totalKyokusAll) * 100) : 0;
    const avgWinScore = totalWinsAll > 0 ? Math.round(totalWinPtsAll / totalWinsAll) : 0;
    const avgDealInScore = totalDealInsAll > 0 ? Math.round(totalDealInPtsAll / totalDealInsAll) : 0;

    return {
      totalTablesDone,
      // Each kyoku involves 4 player-kyokus
      uniqueKyokus: Math.round(totalKyokusAll / 4),
      totalWinsAll,
      totalManganAll,
      totalYakumanAll,
      avgWinRate,
      avgDealInRate,
      avgWinMinusDealIn: round1(avgWinRate - avgDealInRate),
      avgRiichiRate,
      avgFuroRate,
      avgWinScore,
      avgDealInScore,
      mvp: pickBest(played, (r) => r.total_pt),
      maxScoreKing: pickBest(played, (r) => r.max_score),
      winRateKing: pickBest(withKyokus, (r) => r.win_rate ?? 0),
      ironDefenseKing: pickBest(withKyokus, (r) => r.deal_in_rate ?? 99, true),
      heavyCannonKing: pickBest(
        withKyokus.filter((r) => (r.wins ?? 0) > 0),
        (r) => r.avg_win_score ?? 0,
      ),
      lastAvoidKing: pickBest(
        played,
        (r) => r.last_avoid_rate ?? ((r.games - r.ranks_count[3]) / Math.max(1, r.games)) * 100,
      ),
    };
  }, [active]);

  return (
    <div ref={scrollContainerRef} className="flex-1 overflow-y-auto tenhou-felt">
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
              与有名有姓的职业 AI 选手同场竞技：集结 Mortal 六流派、Miai/Mikiri 四风格、PxR 注意力网络、Epsilon-Prism 纯自博弈与 Akochan 战术模型，每轮均衡卓组抽签、全桌真实模型演算并实时结算 pt 滚榜。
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
                    disabled={busy || resettableRounds.length === 0}
                    onClick={() => (showResetBar ? setShowResetBar(false) : openResetBarFor())}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border cursor-pointer transition-colors disabled:opacity-50 ${
                      showResetBar
                        ? 'bg-amber-500/25 border-amber-400/70 text-amber-100'
                        : 'bg-white/5 hover:bg-amber-500/15 border-white/10 hover:border-amber-400/50 text-stone-200 hover:text-amber-100'
                    }`}
                    title="将联赛回退并重置到指定第 n 轮开打前"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    重置轮次
                  </button>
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

              {resetSuccessMsg && (
                <div className="rounded-xl bg-emerald-950/65 border border-emerald-400/45 px-3.5 py-2 text-xs text-emerald-200 flex items-center justify-between gap-2">
                  <span>{resetSuccessMsg}</span>
                  <button
                    type="button"
                    onClick={() => setResetSuccessMsg('')}
                    className="text-emerald-300/80 hover:text-emerald-100 text-[11px] cursor-pointer"
                  >
                    知道了
                  </button>
                </div>
              )}

              {/* Reset-to-Round N Inline Confirmation Panel */}
              {showResetBar && resettableRounds.length > 0 && (
                <div className="rounded-xl bg-amber-950/35 border border-amber-400/50 p-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 font-black text-amber-200">
                      <RotateCcw className="w-4 h-4 text-amber-300" />
                      重置联赛到指定轮次开打前
                    </div>
                    <span className="text-[11px] text-amber-200/80">
                      将保留前 {Math.max(0, resetTargetRound - 1)} 轮战绩，清空第 {resetTargetRound} 轮及之后所有对局并重算总榜
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="text-stone-300 text-[11px] shrink-0">目标位置：</label>
                    <select
                      value={resetTargetRound}
                      onChange={(e) => setResetTargetRound(Number(e.target.value))}
                      className="bg-[#0d1d17] border border-amber-400/45 rounded-lg px-3 py-1.5 text-xs font-semibold text-stone-100 focus:outline-none focus:border-amber-300"
                    >
                      {resettableRounds.map((opt) => (
                        <option key={opt.roundNumber} value={opt.roundNumber}>
                          {opt.label}
                          {opt.roundNumber === 1
                            ? ' · 清空全部轮次'
                            : ` · 保留第 1~${opt.roundNumber - 1} 轮`}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleConfirmResetToRound}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-black text-xs bg-amber-500 hover:bg-amber-400 text-stone-950 shadow cursor-pointer disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                      确认重置到第 {resetTargetRound} 轮开打前
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowResetBar(false)}
                      className="px-3 py-1.5 rounded-lg text-xs text-stone-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}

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
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <h3 className="text-base font-black text-stone-100 flex items-center gap-2">
                    <Award className="w-5 h-5 text-amber-400" />
                    联赛实时积分滚榜（共 {active.standings.length} 位选手）
                  </h3>
                  <div className="inline-flex items-center bg-black/45 p-0.5 rounded-lg border border-white/10 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setStandingsTab('overview');
                        setSortBy('rank');
                        setSortAsc(true);
                      }}
                      className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                        standingsTab === 'overview'
                          ? 'bg-emerald-600 text-white shadow'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      综合积分滚榜
                    </button>
                    <button
                      type="button"
                      onClick={() => setStandingsTab('pro_stats')}
                      className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                        standingsTab === 'pro_stats'
                          ? 'bg-amber-500 text-stone-950 shadow'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      深度局数与牌风数据
                    </button>
                  </div>
                </div>
                <div className="text-[11px] text-stone-400 flex items-center gap-3 flex-wrap">
                  {sortBy !== 'rank' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSortBy('rank');
                        setSortAsc(true);
                      }}
                      className="text-amber-300 hover:text-amber-200 underline cursor-pointer"
                    >
                      恢复默认名次排序
                    </button>
                  )}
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
                {standingsTab === 'overview' ? (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="text-[11px] text-stone-400 border-b border-white/15 select-none">
                        <th
                          onClick={() => toggleSort('rank', true)}
                          className="py-2 px-2 cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          名次 {sortBy === 'rank' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th className="py-2 px-2 whitespace-nowrap">选手</th>
                        <th className="py-2 px-2 whitespace-nowrap">流派 / 模型</th>
                        <th className="py-2 px-1.5 text-center whitespace-nowrap">半庄</th>
                        <th className="py-2 px-1.5 text-center whitespace-nowrap">1-2-3-4</th>
                        <th
                          onClick={() => toggleSort('avg_rank', true)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          均顺 {sortBy === 'avg_rank' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('top_rate', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          一位率 {sortBy === 'top_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('ren_tai_rate', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          连对率 {sortBy === 'ren_tai_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('last_avoid_rate', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          避四率 {sortBy === 'last_avoid_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('max_score', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          最高/均分 {sortBy === 'max_score' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th className="py-2 px-1.5 text-center whitespace-nowrap">近期顺位</th>
                        <th
                          onClick={() => toggleSort('last_pt', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          上轮 {sortBy === 'last_pt' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('total_pt', false)}
                          className="py-2 px-2 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          总积分 {sortBy === 'total_pt' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th className="py-2 px-1.5 text-right whitespace-nowrap">距榜首</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedStandings.map((row, idx) => {
                        const gap = round1(row.total_pt - leaderPt);
                        const topRate =
                          row.top_rate ?? (row.games > 0 ? round1((row.ranks_count[0] / row.games) * 100) : 0);
                        const renTaiRate =
                          row.ren_tai_rate ??
                          (row.games > 0 ? round1(((row.ranks_count[0] + row.ranks_count[1]) / row.games) * 100) : 0);
                        const lastAvoidRate =
                          row.last_avoid_rate ??
                          (row.games > 0 ? round1(((row.games - row.ranks_count[3]) / row.games) * 100) : 0);
                        const isCutLineTop4 =
                          sortBy === 'rank' &&
                          sortAsc &&
                          active.config.has_finals &&
                          active.status === 'regular' &&
                          idx === 3;
                        const isDemotionLine =
                          sortBy === 'rank' &&
                          sortAsc &&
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
                              <div className="inline-flex items-center gap-1">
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
                                <span className="ml-1 text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/30 text-emerald-200 border border-emerald-400/50">
                                  本人
                                </span>
                              )}
                              {row.in_finals && active.status === 'finals' && (
                                <span className="ml-1 text-[10px] px-1.5 py-0.2 rounded bg-amber-400/25 text-amber-200 border border-amber-400/45">
                                  决战
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-amber-200 font-semibold">
                                  {row.style_tag}
                                </span>
                                <span className="text-[10px] text-stone-400 max-w-[125px] truncate">
                                  {row.engine_label}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 px-1.5 text-center font-mono text-stone-300">{row.games}</td>
                            <td className="py-2 px-1.5 text-center font-mono text-[11px] text-stone-400 whitespace-nowrap">
                              {row.ranks_count.join('-')}
                            </td>
                            <td className="py-2 px-1.5 text-right font-mono text-stone-200">
                              {row.games > 0 ? row.avg_rank.toFixed(2) : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right font-mono text-amber-200">
                              {row.games > 0 ? `${topRate.toFixed(1)}%` : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right font-mono text-emerald-300/90">
                              {row.games > 0 ? `${renTaiRate.toFixed(1)}%` : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right font-mono text-sky-300/90">
                              {row.games > 0 ? `${lastAvoidRate.toFixed(1)}%` : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right font-mono text-[11px] whitespace-nowrap">
                              {row.games > 0 ? (
                                <span title={`单场最低：${(row.min_score ?? 0).toLocaleString()} 点`}>
                                  <span className="text-stone-100">{row.max_score.toLocaleString()}</span>
                                  <span className="text-stone-500">
                                    {' / '}
                                    {(row.avg_score ?? 0).toLocaleString()}
                                  </span>
                                </span>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="py-2 px-1.5 text-center whitespace-nowrap">
                              {row.recent_ranks && row.recent_ranks.length > 0 ? (
                                <div className="inline-flex items-center gap-0.5">
                                  {row.recent_ranks.slice(-5).map((rk, ri) => (
                                    <span
                                      key={ri}
                                      className={`w-4 h-4 rounded text-[10px] font-mono font-black inline-flex items-center justify-center ${
                                        rk === 1
                                          ? 'bg-amber-400 text-stone-950'
                                          : rk === 2
                                            ? 'bg-emerald-600/75 text-white'
                                            : rk === 3
                                              ? 'bg-stone-700 text-stone-200'
                                              : 'bg-red-900/80 text-red-200'
                                      }`}
                                    >
                                      {rk}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-stone-600">-</span>
                              )}
                            </td>
                            <td
                              className={`py-2 px-1.5 text-right font-mono ${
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
                            <td className="py-2 px-1.5 text-right font-mono text-[11px] text-stone-400 whitespace-nowrap">
                              {row.rank === 1 ? '榜首' : fmtPt(gap)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="text-[11px] text-stone-400 border-b border-white/15 select-none">
                        <th
                          onClick={() => toggleSort('rank', true)}
                          className="py-2 px-2 cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          名次 {sortBy === 'rank' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th className="py-2 px-2 whitespace-nowrap">选手</th>
                        <th
                          onClick={() => toggleSort('kyokus', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          局数 {sortBy === 'kyokus' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('win_rate', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          和牌率 {sortBy === 'win_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('deal_in_rate', true)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          放铳率 {sortBy === 'deal_in_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('win_minus_dealin', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          和铳差 {sortBy === 'win_minus_dealin' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('riichi_rate', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          立直率 {sortBy === 'riichi_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('furo_rate', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          副露率 {sortBy === 'furo_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('tsumo_rate', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          自摸占比 {sortBy === 'tsumo_rate' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('avg_win_score', false)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          场均和点 {sortBy === 'avg_win_score' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('avg_deal_in_score', true)}
                          className="py-2 px-1.5 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          场均铳点 {sortBy === 'avg_deal_in_score' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('mangan_plus', false)}
                          className="py-2 px-1.5 text-center cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          满贯+/役满 {sortBy === 'mangan_plus' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                        <th
                          onClick={() => toggleSort('total_pt', false)}
                          className="py-2 px-2 text-right cursor-pointer hover:text-stone-200 whitespace-nowrap"
                        >
                          总积分 {sortBy === 'total_pt' ? (sortAsc ? '↑' : '↓') : ''}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {sortedStandings.map((row) => {
                        const ky = row.kyokus ?? 0;
                        const wmd = row.win_minus_dealin ?? 0;
                        return (
                          <tr
                            key={row.player_id}
                            className={`border-b border-white/5 ${
                              row.is_human ? 'bg-emerald-500/15' : 'hover:bg-white/5'
                            }`}
                          >
                            <td className="py-2 px-2 font-bold text-stone-200">#{row.rank}</td>
                            <td className="py-2 px-2 font-sans whitespace-nowrap">
                              <span className="font-bold text-stone-100">{row.name}</span>
                              {row.is_human && (
                                <span className="ml-1 text-[10px] px-1 py-0.2 rounded bg-emerald-500/30 text-emerald-200">
                                  本人
                                </span>
                              )}
                              <span className="ml-1.5 text-[10px] text-stone-500">{row.style_tag}</span>
                            </td>
                            <td className="py-2 px-1.5 text-right text-stone-300">{ky > 0 ? ky : '-'}</td>
                            <td className="py-2 px-1.5 text-right text-emerald-300 font-semibold">
                              {ky > 0 ? `${(row.win_rate ?? 0).toFixed(1)}%` : '-'}
                            </td>
                            <td
                              className={`py-2 px-1.5 text-right font-semibold ${
                                ky > 0 && (row.deal_in_rate ?? 0) <= 11
                                  ? 'text-sky-300'
                                  : ky > 0 && (row.deal_in_rate ?? 0) >= 16
                                    ? 'text-red-400'
                                    : 'text-stone-200'
                              }`}
                            >
                              {ky > 0 ? `${(row.deal_in_rate ?? 0).toFixed(1)}%` : '-'}
                            </td>
                            <td
                              className={`py-2 px-1.5 text-right font-bold ${
                                wmd > 0 ? 'text-emerald-300' : wmd < 0 ? 'text-red-400' : 'text-stone-400'
                              }`}
                            >
                              {ky > 0 ? `${wmd > 0 ? '+' : ''}${wmd.toFixed(1)}%` : '-'}
                            </td>
                            <td
                              className="py-2 px-1.5 text-right text-amber-200"
                              title={
                                (row.riichis ?? 0) > 0
                                  ? `立直 ${row.riichis} 次 · 立直和牌率 ${(row.riichi_win_rate ?? 0).toFixed(1)}%`
                                  : ''
                              }
                            >
                              {ky > 0 ? `${(row.riichi_rate ?? 0).toFixed(1)}%` : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right text-cyan-300/90">
                              {ky > 0 ? `${(row.furo_rate ?? 0).toFixed(1)}%` : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right text-stone-300">
                              {(row.wins ?? 0) > 0 ? `${(row.tsumo_rate ?? 0).toFixed(1)}%` : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right text-amber-300 font-semibold">
                              {(row.avg_win_score ?? 0) > 0 ? row.avg_win_score!.toLocaleString() : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-right text-rose-300/90">
                              {(row.avg_deal_in_score ?? 0) > 0 ? row.avg_deal_in_score!.toLocaleString() : '-'}
                            </td>
                            <td className="py-2 px-1.5 text-center text-stone-200">
                              {ky > 0 ? (
                                <span>
                                  {row.mangan_plus ?? 0}
                                  {(row.yakuman_count ?? 0) > 0 && (
                                    <span className="ml-1 px-1 rounded bg-amber-400 text-stone-950 font-black text-[10px]">
                                      役满×{row.yakuman_count}
                                    </span>
                                  )}
                                </span>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td
                              className={`py-2 px-2 text-right font-black ${
                                row.total_pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                              }`}
                            >
                              {fmtPt(row.total_pt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* === LEAGUE STATISTICS HUB: PERSONAL AWARDS + YOU VS LEAGUE AVERAGE === */}
            <div className="bg-[#091c17]/94 border border-[#245c4e]/75 rounded-2xl p-5 shadow-2xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-black text-stone-100 flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-emerald-400" />
                  联赛赛季统计中心 · 单项个人赏与全联盟对比
                </h3>
                {leagueAnalytics && (
                  <div className="flex items-center gap-3 text-[11px] font-mono text-stone-300 flex-wrap">
                    <span>
                      已完赛 <b className="text-amber-300">{leagueAnalytics.totalTablesDone}</b> 桌
                    </span>
                    <span>
                      累计 <b className="text-emerald-300">{leagueAnalytics.uniqueKyokus}</b> 小局
                    </span>
                    <span>
                      总和牌 <b>{leagueAnalytics.totalWinsAll}</b> 次
                    </span>
                    <span>
                      满贯+ <b className="text-amber-200">{leagueAnalytics.totalManganAll}</b>
                      {leagueAnalytics.totalYakumanAll > 0 && (
                        <span className="ml-1 text-amber-300 font-black">
                          · 役满 {leagueAnalytics.totalYakumanAll}
                        </span>
                      )}
                    </span>
                  </div>
                )}
              </div>

              {!leagueAnalytics ? (
                <div className="rounded-xl bg-black/25 border border-white/10 py-6 text-center text-xs text-stone-400">
                  完成第 1 轮全桌结算后，这里将自动解锁全联赛 6 项个人赏（MVP / 最高打点 / 进攻王 / 铁壁赏 / 重炮王 / 避四王）及你的牌风均值对比！
                </div>
              ) : (
                <div className="space-y-4">
                  {/* 6 Pro League Individual Awards Cards */}
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    {[
                      {
                        label: 'MVP 积分领跑',
                        icon: <Trophy className="w-3.5 h-3.5 text-amber-300" />,
                        row: leagueAnalytics.mvp,
                        val: leagueAnalytics.mvp ? `${fmtPt(leagueAnalytics.mvp.total_pt)} pt` : '-',
                        tone: 'border-amber-400/50 bg-amber-500/10',
                      },
                      {
                        label: '最高打点赏',
                        icon: <Zap className="w-3.5 h-3.5 text-yellow-300" />,
                        row: leagueAnalytics.maxScoreKing,
                        val: leagueAnalytics.maxScoreKing
                          ? `${leagueAnalytics.maxScoreKing.max_score.toLocaleString()} 点`
                          : '-',
                        tone: 'border-yellow-400/40 bg-yellow-500/10',
                      },
                      {
                        label: '最高和牌率',
                        icon: <Target className="w-3.5 h-3.5 text-emerald-300" />,
                        row: leagueAnalytics.winRateKing,
                        val: leagueAnalytics.winRateKing
                          ? `${(leagueAnalytics.winRateKing.win_rate ?? 0).toFixed(1)}%`
                          : '-',
                        tone: 'border-emerald-400/40 bg-emerald-500/10',
                      },
                      {
                        label: '铁壁低铳赏',
                        icon: <Shield className="w-3.5 h-3.5 text-sky-300" />,
                        row: leagueAnalytics.ironDefenseKing,
                        val: leagueAnalytics.ironDefenseKing
                          ? `${(leagueAnalytics.ironDefenseKing.deal_in_rate ?? 0).toFixed(1)}%`
                          : '-',
                        tone: 'border-sky-400/40 bg-sky-500/10',
                      },
                      {
                        label: '重炮均点赏',
                        icon: <Flame className="w-3.5 h-3.5 text-orange-300" />,
                        row: leagueAnalytics.heavyCannonKing,
                        val: leagueAnalytics.heavyCannonKing
                          ? `${(leagueAnalytics.heavyCannonKing.avg_win_score ?? 0).toLocaleString()} 点`
                          : '-',
                        tone: 'border-orange-400/40 bg-orange-500/10',
                      },
                      {
                        label: '最高避四赏',
                        icon: <Crown className="w-3.5 h-3.5 text-purple-300" />,
                        row: leagueAnalytics.lastAvoidKing,
                        val: leagueAnalytics.lastAvoidKing
                          ? `${(leagueAnalytics.lastAvoidKing.last_avoid_rate ?? 0).toFixed(1)}%`
                          : '-',
                        tone: 'border-purple-400/40 bg-purple-500/10',
                      },
                    ].map((card) => (
                      <div
                        key={card.label}
                        className={`rounded-xl border px-3 py-2.5 space-y-1 ${card.tone}`}
                      >
                        <div className="flex items-center gap-1 text-[10px] font-bold text-stone-300">
                          {card.icon}
                          <span className="truncate">{card.label}</span>
                        </div>
                        <div className="text-sm font-black text-white truncate">
                          {card.row ? card.row.name : '-'}
                          {card.row?.is_human && (
                            <span className="ml-1 text-[9px] px-1 rounded bg-emerald-500/40 text-emerald-100">
                              你
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-xs font-extrabold text-amber-200">{card.val}</div>
                      </div>
                    ))}
                  </div>

                  {/* You vs League Average Technical Comparison */}
                  {humanStanding && humanStanding.games > 0 && (
                    <div className="rounded-xl bg-black/35 border border-white/10 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-black text-emerald-200">
                          你的本季技术指标 vs 全联赛均值（共打 {humanStanding.games} 庄 ·{' '}
                          {humanStanding.kyokus ?? 0} 小局）
                        </span>
                        <span className="text-[11px] font-mono text-stone-400">
                          全联盟均值：和牌 {leagueAnalytics.avgWinRate.toFixed(1)}% · 放铳{' '}
                          {leagueAnalytics.avgDealInRate.toFixed(1)}% · 立直{' '}
                          {leagueAnalytics.avgRiichiRate.toFixed(1)}% · 副露{' '}
                          {leagueAnalytics.avgFuroRate.toFixed(1)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        {[
                          {
                            label: '和牌率',
                            mine: `${(humanStanding.win_rate ?? 0).toFixed(1)}%`,
                            avg: `${leagueAnalytics.avgWinRate.toFixed(1)}%`,
                            good: (humanStanding.win_rate ?? 0) >= leagueAnalytics.avgWinRate,
                          },
                          {
                            label: '放铳率（越低越优）',
                            mine: `${(humanStanding.deal_in_rate ?? 0).toFixed(1)}%`,
                            avg: `${leagueAnalytics.avgDealInRate.toFixed(1)}%`,
                            good: (humanStanding.deal_in_rate ?? 0) <= leagueAnalytics.avgDealInRate,
                          },
                          {
                            label: '和铳差',
                            mine: `${(humanStanding.win_minus_dealin ?? 0) > 0 ? '+' : ''}${(humanStanding.win_minus_dealin ?? 0).toFixed(1)}%`,
                            avg: `${leagueAnalytics.avgWinMinusDealIn > 0 ? '+' : ''}${leagueAnalytics.avgWinMinusDealIn.toFixed(1)}%`,
                            good: (humanStanding.win_minus_dealin ?? 0) >= leagueAnalytics.avgWinMinusDealIn,
                          },
                          {
                            label: '场均和牌打点',
                            mine: `${(humanStanding.avg_win_score ?? 0).toLocaleString()}`,
                            avg: `${leagueAnalytics.avgWinScore.toLocaleString()}`,
                            good: (humanStanding.avg_win_score ?? 0) >= leagueAnalytics.avgWinScore,
                          },
                          {
                            label: '立直率',
                            mine: `${(humanStanding.riichi_rate ?? 0).toFixed(1)}%`,
                            avg: `${leagueAnalytics.avgRiichiRate.toFixed(1)}%`,
                            good: null as boolean | null,
                          },
                          {
                            label: '副露率',
                            mine: `${(humanStanding.furo_rate ?? 0).toFixed(1)}%`,
                            avg: `${leagueAnalytics.avgFuroRate.toFixed(1)}%`,
                            good: null as boolean | null,
                          },
                          {
                            label: '连对率（1+2位）',
                            mine: `${(humanStanding.ren_tai_rate ?? 0).toFixed(1)}%`,
                            avg: '50.0%',
                            good: (humanStanding.ren_tai_rate ?? 0) >= 50.0,
                          },
                          {
                            label: '避四率（1~3位）',
                            mine: `${(humanStanding.last_avoid_rate ?? 0).toFixed(1)}%`,
                            avg: '75.0%',
                            good: (humanStanding.last_avoid_rate ?? 0) >= 75.0,
                          },
                        ].map((m) => (
                          <div
                            key={m.label}
                            className="rounded-lg bg-black/40 border border-white/10 px-3 py-2 space-y-0.5"
                          >
                            <div className="text-[10px] text-stone-400">{m.label}</div>
                            <div className="flex items-baseline justify-between gap-1 font-mono">
                              <span
                                className={`text-sm font-black ${
                                  m.good === true
                                    ? 'text-emerald-300'
                                    : m.good === false
                                      ? 'text-rose-300'
                                      : 'text-amber-200'
                                }`}
                              >
                                {m.mine}
                              </span>
                              <span className="text-[10px] text-stone-500">均 {m.avg}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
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
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openResetBarFor(r.round_number);
                                  scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-[11px] cursor-pointer"
                                title={`将联赛回退到第 ${r.round_number} 轮开打前`}
                              >
                                <RotateCcw className="w-3 h-3" />
                                重置到此轮前
                              </button>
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

                          {isOpen && (() => {
                            const tablesList = [
                              { tableNo: 1, label: '第 1 桌（主桌）', res: r.human_table.result },
                              ...r.npc_tables.map((nt) => ({
                                tableNo: nt.table_index,
                                label: `第 ${nt.table_index} 桌（真实模型 NPC 桌）`,
                                res: nt.result,
                              })),
                            ].filter((t) => Boolean(t.res));
                            const selectedIdx = Math.min(
                              expandedRoundChartTable[r.round_number] ?? 0,
                              Math.max(0, tablesList.length - 1),
                            );
                            const selectedTb = tablesList[selectedIdx];
                            const selectedRes = selectedTb?.res;
                            return (
                              <div className="px-4 pb-3.5 pt-2.5 border-t border-white/10 space-y-3 text-xs">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                  {tablesList.map((tb, ti) => (
                                    <div
                                      key={ti}
                                      onClick={() =>
                                        setExpandedRoundChartTable((prev) => ({
                                          ...prev,
                                          [r.round_number]: ti,
                                        }))
                                      }
                                      className={`rounded-lg border p-2.5 space-y-1 cursor-pointer transition-colors ${
                                        ti === selectedIdx
                                          ? 'bg-emerald-950/45 border-amber-400/50'
                                          : 'bg-black/35 border-white/10 hover:border-white/25'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between text-[11px] font-bold text-stone-300 mb-1">
                                        <span>{tb.label}</span>
                                        {tb.res?.score_timeline && tb.res.score_timeline.length >= 2 && (
                                          <span
                                            className={`text-[10px] font-normal ${
                                              ti === selectedIdx ? 'text-amber-300' : 'text-stone-500'
                                            }`}
                                          >
                                            {ti === selectedIdx ? '● 曲线展示中' : '点击查看曲线'}
                                          </span>
                                        )}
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
                                  ))}
                                </div>

                                {selectedRes?.score_timeline && selectedRes.score_timeline.length >= 2 && (
                                  <HanchanScoreChart
                                    timeline={selectedRes.score_timeline}
                                    names={selectedRes.names}
                                    ranks={selectedRes.ranks}
                                    pts={selectedRes.pts}
                                    highlightSeat={Math.max(0, selectedRes.player_ids.indexOf('human'))}
                                    startScore={active.rule_spec.start_score}
                                    returnScore={active.rule_spec.return_score}
                                    title={`第 ${r.round_number} 轮 · ${selectedTb.label} 点数推移曲线`}
                                    compact
                                  />
                                )}
                              </div>
                            );
                          })()}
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
                    五大家族全明星
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRosterPreset('new_gen_only')}
                    className="px-2.5 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 cursor-pointer"
                  >
                    新开源阵列（Miai/PxR/Epsilon）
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
