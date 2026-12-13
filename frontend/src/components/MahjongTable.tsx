import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Coins,
  Crown,
  Eye,
  Loader2,
  Play,
  Receipt,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { api, TILE_ZH, WIND_ZH } from '../api';
import type {
  ArcadeInfo,
  CoachAdvice,
  DiscardHint,
  DiscardItem,
  FuritenStatus,
  LegalActionItem,
  RoundSummary,
  SeatView,
  TableKSessionInfo,
  TableLeagueInfo,
  TableState,
  TenhouToggles,
  TileItem,
  WaitTile,
} from '../types';
import { HanchanScoreChart } from './HanchanScoreChart';
import { MeldStrip } from './MeldStrip';
import { TileSvg } from './TileSvg';
import { WinAnimationOverlay } from './WinAnimationOverlay';
import { WinResultModal } from './WinResultModal';

interface MahjongTableProps {
  kyokuLabel: string;
  honba: number;
  riichiSticks: number;
  remainingTiles: number;
  doraIndicators: string[];
  currentTurn: number;
  perspectiveSeat: number;
  players: SeatView[];
  modeLabel?: string;
  status?: 'playing' | 'round_end' | 'game_end' | 'replay';
  legalActions?: LegalActionItem[];
  discardHints?: Record<string, DiscardHint>;
  shanten?: number;
  isTenpai?: boolean;
  waits?: WaitTile[];
  furitenStatus?: FuritenStatus | null;
  lastBanner?: { id?: number; seat: number; text: string; kind: string; step_id: number } | null;
  roundSummary?: RoundSummary | null;
  gameSummary?: TableState['game_summary'];
  coachAdvice?: CoachAdvice | null;
  tenhouToggles?: TenhouToggles;
  revealAllHands?: boolean;
  /** When false (Pure Play mode), hides shanten/waits/hover ukeire/AI tile badges for an authentic Tenhou look */
  showHelpers?: boolean;
  /** When true, prompts you to report han/fu/points when YOU win */
  scoreQuizEnabled?: boolean;
  caption?: string;
  arcadeInfo?: ArcadeInfo | null;
  kSessionInfo?: TableKSessionInfo | null;
  leagueInfo?: TableLeagueInfo | null;
  onAction?: (actionIndex: number) => void;
  onNextRound?: () => void;
  onToggle?: (key: keyof TenhouToggles, value: boolean) => void;
  onNewGame?: () => void;
  onRematch?: () => void;
  onNextKHanchan?: () => void;
  onFinishKSession?: () => void;
  onNextLeagueRound?: () => void;
  onOpenReview?: (replayId: string) => void;
}

const CANVAS_W = 1040;
const CANVAS_H = 760;

const fmtSignedPt = (v: number): string => (v > 0 ? `+${v.toFixed(1)}` : v < 0 ? v.toFixed(1) : '0.0');
const ptToneCls = (v: number): string =>
  v > 0 ? 'text-emerald-300' : v < 0 ? 'text-red-400' : 'text-stone-300';

/** Pro League Broadcast-style Start / Game (post-kyoku projected) PT badge placed beside each player */
const LeagueSeatPtBadge: React.FC<{
  seat: TableLeagueInfo['table_seats'][number];
  align?: 'left' | 'right';
  compact?: boolean;
}> = ({ seat, align = 'left', compact = false }) => {
  const startVal = Number.isFinite(seat.start_pt) ? seat.start_pt : seat.total_pt;
  const gameVal = Number.isFinite(seat.game_pt) ? seat.game_pt : startVal;
  const deltaVal = Number.isFinite(seat.game_delta_pt) ? seat.game_delta_pt : 0;
  const tooltip = `赛前总分 (start): ${fmtSignedPt(startVal)} pt｜以当前局后积分结束 (game): ${fmtSignedPt(gameVal)} pt（本局实时折算 ${fmtSignedPt(deltaVal)} pt · 暂列本桌第 ${seat.live_rank || '-'} 位）`;

  return (
    <div
      title={tooltip}
      className={`rounded-md bg-[#071511]/92 border border-amber-400/35 shadow-lg font-mono tabular-nums leading-tight ${
        compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } ${align === 'right' ? 'text-right' : 'text-left'}`}
    >
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-[9px] uppercase tracking-wider text-stone-400 font-sans">start</span>
        <span className={`font-semibold ${ptToneCls(startVal)}`}>{fmtSignedPt(startVal)}</span>
      </div>
      <div className="flex items-center justify-between gap-2.5 mt-0.5 pt-0.5 border-t border-white/10">
        <span className="text-[9px] uppercase tracking-wider text-amber-300 font-sans font-bold">game</span>
        <span className={`font-black ${ptToneCls(gameVal)}`}>
          {fmtSignedPt(gameVal)}
          {deltaVal !== 0 && (
            <span className={`ml-1 text-[9px] font-semibold opacity-80 ${ptToneCls(deltaVal)}`}>
              ({fmtSignedPt(deltaVal)})
            </span>
          )}
        </span>
      </div>
    </div>
  );
};

const RiichiStick: React.FC<{ vertical?: boolean }> = ({ vertical = false }) => (
  <div
    title="立直棒（1000点）"
    className={`riichi-stick-appear relative rounded-full flex items-center justify-center shrink-0 ${
      vertical ? 'w-[13px] h-[136px]' : 'h-[13px] w-[136px]'
    }`}
    style={{
      background: vertical
        ? 'linear-gradient(90deg, #ffffff 0%, #f7f4ea 48%, #d9d1bc 100%)'
        : 'linear-gradient(180deg, #ffffff 0%, #f7f4ea 52%, #d9d1bc 100%)',
      border: '1.5px solid #9a8f75',
      boxShadow:
        '0 0 12px rgba(248, 113, 113, 0.55), 0 0 4px rgba(251, 191, 36, 0.45), 0 3px 6px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
    }}
  >
    {/* Subtle decorative end notches like real 1000-pt Tenbou */}
    <span
      className={`absolute rounded-full bg-stone-400/55 ${
        vertical ? 'top-[14px] w-[5px] h-[1.5px]' : 'left-[14px] h-[5px] w-[1.5px]'
      }`}
    />
    <span
      className={`absolute rounded-full bg-stone-400/55 ${
        vertical ? 'bottom-[14px] w-[5px] h-[1.5px]' : 'right-[14px] h-[5px] w-[1.5px]'
      }`}
    />
    {/* Iconic bold crimson center dot */}
    <div
      className="w-[8.5px] h-[8.5px] rounded-full"
      style={{
        background: 'radial-gradient(circle at 35% 35%, #ff6b6b 0%, #dc2626 55%, #991b1b 100%)',
        boxShadow: '0 0 5px rgba(239, 68, 68, 0.85)',
      }}
    />
  </div>
);

/** Classic Tenhou 6-tiles-per-row river, width = 6*38 + 5*2 = 238px (flush with 238px center compass) */
const RiverGrid: React.FC<{
  discards: DiscardItem[];
  isLastActiveSeat: boolean;
}> = ({ discards, isLastActiveSeat }) => {
  const rows: DiscardItem[][] = [
    discards.slice(0, 6),
    discards.slice(6, 12),
    discards.slice(12),
  ];

  return (
    <div className="flex flex-col gap-[3px] w-[238px] h-[156px]">
      {rows.map((row, rIdx) => (
        <div key={rIdx} className="flex items-end gap-[2px] h-[50px]">
          {row.map((d, cIdx) => {
            const globalIdx = rIdx === 0 ? cIdx : rIdx === 1 ? 6 + cIdx : 12 + cIdx;
            const isNewest = isLastActiveSeat && globalIdx === discards.length - 1;
            return (
              <div
                key={globalIdx}
                className={`relative shrink-0 ${d.called ? 'opacity-40' : ''} ${isNewest ? 'river-tile-new' : ''}`}
                title={`${TILE_ZH[d.pai] || d.pai}${d.tsumogiri ? '（摸切）' : '（手切）'}${d.is_riichi ? ' · 立直' : ''}`}
              >
                <TileSvg
                  pai={d.pai}
                  size="river"
                  rotated={d.is_riichi}
                  dimmed={d.tsumogiri}
                  highlight={isNewest ? 'last' : d.is_riichi ? 'riichi' : 'none'}
                />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};

/** Tenhou-style standing hidden tile back for left/right opponents */
const SideStandingTile: React.FC = () => (
  <div
    className="w-[30px] h-[22px] rounded-[3px] shrink-0"
    style={{
      background: 'linear-gradient(90deg, #f3efe4 0%, #f3efe4 26%, #d99526 28%, #c78119 100%)',
      border: '1px solid #7d4e0b',
      boxShadow: '0 2px 3px rgba(0,0,0,0.45)',
    }}
  />
);

/** Tenhou-style standing hidden tile back for top opponent */
const TopStandingTile: React.FC = () => (
  <div
    className="w-[34px] h-[46px] rounded-[4px] shrink-0"
    style={{
      background: 'linear-gradient(180deg, #df9c2c 0%, #c68118 74%, #efe9da 76%, #ddd5c2 100%)',
      border: '1px solid #7d4e0b',
      boxShadow: '0 2px 4px rgba(0,0,0,0.45)',
    }}
  />
);

export const MahjongTable: React.FC<MahjongTableProps> = ({
  kyokuLabel,
  honba,
  riichiSticks,
  remainingTiles,
  doraIndicators,
  currentTurn,
  perspectiveSeat,
  players,
  modeLabel,
  status = 'playing',
  legalActions = [],
  discardHints = {},
  shanten = 0,
  isTenpai = false,
  waits = [],
  furitenStatus = null,
  lastBanner,
  roundSummary,
  gameSummary,
  coachAdvice,
  tenhouToggles,
  revealAllHands = false,
  showHelpers = false,
  scoreQuizEnabled = true,
  caption,
  arcadeInfo = null,
  kSessionInfo = null,
  leagueInfo = null,
  onAction,
  onNextRound,
  onToggle,
  onNewGame,
  onRematch,
  onNextKHanchan,
  onFinishKSession,
  onNextLeagueRound,
  onOpenReview,
}) => {
  const [showDiff, setShowDiff] = useState(false);
  const [arcadeHintCollapsed, setArcadeHintCollapsed] = useState(false);
  const [mysteryRevealed, setMysteryRevealed] = useState(false);
  const [liveLeagueInfo, setLiveLeagueInfo] = useState<TableLeagueInfo | null>(leagueInfo);
  const [hoveredTile, setHoveredTile] = useState<string | null>(null);
  const [subMenuType, setSubMenuType] = useState<'chi' | 'kan' | null>(null);
  const [activeSplash, setActiveSplash] = useState<{
    key: number;
    seat: number;
    text: string;
    kind: string;
  } | null>(null);
  const lastSplashKeyRef = useRef<number>(-1);
  const [settledWinAnimKey, setSettledWinAnimKey] = useState<string | null>(null);

  const winAnimKey =
    status === 'round_end' && roundSummary && roundSummary.kind === 'hora' && roundSummary.winners.length > 0
      ? `${roundSummary.kyoku_label}-${roundSummary.honba}-${roundSummary.wall_hash}-${roundSummary.deltas.join(',')}`
      : null;

  const isPlayingWinAnim = Boolean(winAnimKey && settledWinAnimKey !== winAnimKey);

  const winAnimDurationMs = useMemo(() => {
    if (!roundSummary || roundSummary.kind !== 'hora' || roundSummary.winners.length === 0) return 1800;
    const isMyWin = roundSummary.winners.some((w) => w.seat === perspectiveSeat);
    const spoilerSafe = !(scoreQuizEnabled && isMyWin);
    const hasYakuman = spoilerSafe && roundSummary.winners.some((w) => w.yakuman || w.han >= 13);
    const isMultiRon = roundSummary.winners.length >= 2;
    if (hasYakuman) return 2200;
    if (isMultiRon) return 2050;
    return 1800;
  }, [roundSummary, perspectiveSeat, scoreQuizEnabled]);

  useEffect(() => {
    if (!winAnimKey) {
      setSettledWinAnimKey(null);
      return;
    }
    if (settledWinAnimKey === winAnimKey) return;
    const timer = setTimeout(() => {
      setSettledWinAnimKey(winAnimKey);
    }, winAnimDurationMs);
    return () => clearTimeout(timer);
  }, [winAnimKey, settledWinAnimKey, winAnimDurationMs]);

  useEffect(() => {
    setLiveLeagueInfo(leagueInfo);
  }, [leagueInfo]);

  useEffect(() => {
    if (!leagueInfo) return;
    const isGameEnd = status === 'game_end';
    const isPlaying = status === 'playing' || status === 'round_end';
    if (!isGameEnd && !isPlaying) return;
    if (isGameEnd && liveLeagueInfo?.round_status === 'done' && liveLeagueInfo?.all_npc_done) return;
    if (isPlaying && liveLeagueInfo?.all_npc_done) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const latest = await api.getLeagueRoundStatus(leagueInfo.league_id, leagueInfo.round_number);
        if (!cancelled && latest?.league_info) {
          setLiveLeagueInfo(latest.league_info);
        }
      } catch {
        // ignore transient errors
      }
    };
    const intervalMs = isGameEnd ? 1200 : 2200;
    const timer = window.setInterval(poll, intervalMs);
    if (isGameEnd) poll();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    status,
    leagueInfo?.league_id,
    leagueInfo?.round_number,
    liveLeagueInfo?.round_status,
    liveLeagueInfo?.all_npc_done,
  ]);

  const leagueSeatByIdx = useMemo(() => {
    const map = new Map<number, TableLeagueInfo['table_seats'][number]>();
    if (!liveLeagueInfo) return map;
    liveLeagueInfo.table_seats.forEach((s, idx) => {
      map.set(typeof s.seat_index === 'number' ? s.seat_index : idx, s);
    });
    return map;
  }, [liveLeagueInfo]);

  useEffect(() => {
    setMysteryRevealed(false);
    setArcadeHintCollapsed(false);
  }, [arcadeInfo?.scenario_id, arcadeInfo?.mystery]);

  const outerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        const s = Math.min((w - 8) / CANVAS_W, (h - 8) / CANVAS_H, 1.32);
        setScale(Math.max(0.42, s));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Show big Tenhou-style call/riichi splash for a full 1.15s per unique banner id (never wiped by next discard!)
  useEffect(() => {
    if (!lastBanner) return;
    const bKey = lastBanner.id ?? lastBanner.step_id;
    if (bKey === lastSplashKeyRef.current) return;
    lastSplashKeyRef.current = bKey;
    setActiveSplash({ key: bKey, seat: lastBanner.seat, text: lastBanner.text, kind: lastBanner.kind });
    const timer = setTimeout(() => {
      setActiveSplash((cur) => (cur && cur.key === bKey ? null : cur));
    }, 1150);
    return () => clearTimeout(timer);
  }, [lastBanner?.id, lastBanner?.step_id, lastBanner?.text]);

  const pBottom = players[perspectiveSeat];
  const pRight = players[(perspectiveSeat + 1) % 4];
  const pTop = players[(perspectiveSeat + 2) % 4];
  const pLeft = players[(perspectiveSeat + 3) % 4];
  const playerNames = useMemo(() => players.map((p) => p.name), [players]);
  const myScore = pBottom?.score ?? 25000;
  // Strictly honor `revealAllHands` in replay mode (where frame data always carries all 4 hands!)
  const showOpponentFaces =
    status === 'replay'
      ? revealAllHands
      : revealAllHands || status === 'round_end' || status === 'game_end';

  // Fix #2: Strictly match discardable tiles by exact tile_id (`tid`), NEVER by `pai` string!
  // Prevents clicking an identical tile in hand when only `drawn_tile` is legal (e.g., after Riichi).
  const discardActionByTid = useMemo(() => {
    const map = new Map<number, number>();
    for (const a of legalActions) {
      if (a.type === 'dahai' && a.tile_id !== null) map.set(a.tile_id, a.index);
    }
    return map;
  }, [legalActions]);

  useEffect(() => {
    setSubMenuType(null);
  }, [legalActions]);

  const canDiscard = discardActionByTid.size > 0;

  const callGroups = useMemo(() => {
    return {
      win: legalActions.filter((a) => a.type === 'hora' || a.type === 'tsumo' || a.type === 'ron'),
      riichi: legalActions.filter((a) => a.type === 'reach'),
      pon: legalActions.filter((a) => a.type === 'pon'),
      chi: legalActions.filter((a) => a.type === 'chi'),
      kan: legalActions.filter((a) => a.type === 'ankan' || a.type === 'kakan' || a.type === 'daiminkan'),
      kyushu: legalActions.filter((a) => a.type === 'ryukyoku'),
      pass: legalActions.filter((a) => a.type === 'none'),
    };
  }, [legalActions]);

  const hasCallButtons =
    callGroups.win.length > 0 ||
    callGroups.riichi.length > 0 ||
    callGroups.pon.length > 0 ||
    callGroups.chi.length > 0 ||
    callGroups.kan.length > 0 ||
    callGroups.kyushu.length > 0 ||
    callGroups.pass.length > 0;

  // Only show AI tile recommendation ring when coachAdvice is passed AND helpers/coach active
  const coachBestPai = useMemo(() => {
    if (!coachAdvice || !coachAdvice.candidates.length) return null;
    const best = coachAdvice.candidates[0];
    if (best.mjai?.type === 'dahai' && typeof best.mjai.pai === 'string') return best.mjai.pai;
    return null;
  }, [coachAdvice]);

  const coachBestActionType = useMemo(() => {
    if (!coachAdvice || !coachAdvice.candidates.length) return null;
    const t = coachAdvice.candidates[0].mjai?.type;
    return typeof t === 'string' ? t : null;
  }, [coachAdvice]);

  const formatScore = (score: number, isSelf: boolean) => {
    if (!showDiff || isSelf) return score.toString();
    const diff = score - myScore;
    return diff >= 0 ? `+${diff}` : `${diff}`;
  };

  const handleTileClick = (tile: TileItem) => {
    if (!onAction || status !== 'playing') return;
    const idx = discardActionByTid.get(tile.tid);
    if (idx !== undefined) {
      setSubMenuType(null);
      setHoveredTile(null);
      onAction(idx);
    }
  };

  const hoveredHint = showHelpers && hoveredTile ? discardHints[hoveredTile] : undefined;

  // Keep bottom hand at full Tenhou `hand` size (62x86) even with 3-4 melds
  // (each meld removes 3 hand tiles, so total row width stays well inside 1016px!).
  const bottomHandSize: 'hand' = 'hand';

  return (
    <div
      ref={outerRef}
      className="relative w-full h-full tenhou-felt overflow-hidden select-none flex items-center justify-center"
    >
      {/* Canonical 1040x760 Tenhou Table — tight authentic proportions, scales cleanly to fill viewport */}
      <div
        className="relative shrink-0"
        style={{
          width: CANVAS_W,
          height: CANVAS_H,
          transform: `scale(${scale})`,
          transformOrigin: 'center center',
        }}
      >
        <div className={`relative w-full h-full ${isPlayingWinAnim ? 'win-impact-shake' : ''}`}>
        {/* === TOP-LEFT CLASSIC TENHOU INFO PLAQUE (Dora + Sticks + Optional Helper) === */}
        <div className="absolute top-[10px] left-[12px] z-20 flex flex-col items-start gap-1">
          <div className="bg-[#081c17]/90 border border-[#245c4e]/75 rounded-lg px-2.5 py-1.5 shadow-lg">
            <div className="flex items-center justify-between text-[11px] text-emerald-200/80 mb-1">
              <span className="font-semibold tracking-wide">宝牌指示</span>
              {modeLabel && <span className="text-stone-400">{modeLabel}</span>}
            </div>
            <div className="flex items-center gap-[3px]">
              {[0, 1, 2, 3, 4].map((slot) => (
                <TileSvg key={slot} pai={doraIndicators[slot] || 'back'} size="sm" />
              ))}
            </div>
            <div className="flex items-center justify-between mt-1 pt-1 border-t border-white/10 text-[11px] text-stone-300 font-mono">
              <span className="inline-flex items-center gap-1" title="立直供托棒（1000点）">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500 border border-white/60 inline-block" />
                供托 ×{riichiSticks}
              </span>
              <span className="inline-flex items-center gap-1" title="本场棒（300点）">
                <span className="w-2.5 h-2.5 rounded-full bg-stone-200 inline-block" />
                本场 ×{honba}
              </span>
            </div>
          </div>

          {/* Shanten & Waits ONLY shown when showHelpers is true (hidden in Pure Play!) */}
          {/* Expands cleanly horizontally up to 380px (staying strictly above Left hand y=180 & nameplate y=230) */}
          {showHelpers && status === 'playing' && (() => {
            const totalRem = waits.reduce((acc, w) => acc + (w.remaining || 0), 0);
            const isMultiWait = isTenpai && waits.length > 6;
            return (
              <div
                className={`bg-[#081c17]/92 border rounded-lg px-2 py-1 text-xs shadow-xl ${
                  isTenpai ? 'border-amber-400/50' : 'border-emerald-500/35'
                } ${isMultiWait ? 'max-w-[382px]' : 'max-w-[360px]'}`}
              >
                <div className="flex items-center gap-1.5 leading-none">
                  <span
                    className={`font-bold ${
                      isTenpai ? 'text-amber-300' : shanten <= 1 ? 'text-emerald-300' : 'text-stone-200'
                    }`}
                  >
                    {isTenpai ? '听牌' : `${shanten}向听`}
                  </span>
                  {isTenpai && waits.length > 0 && (
                    <span className="text-[10px] font-mono text-stone-300">
                      {waits.length}面 · 余<b className="text-amber-200">{totalRem}</b>枚
                    </span>
                  )}
                  {isTenpai && waits.length === 13 && (
                    <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-400 text-stone-950">
                      十三面听
                    </span>
                  )}
                  {isTenpai && waits.length === 9 && (
                    <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-400/90 text-stone-950">
                      九面听
                    </span>
                  )}
                </div>

                {waits.length > 0 && isTenpai && (
                  <div
                    className={`mt-1 flex items-end ${
                      isMultiWait ? 'flex-nowrap gap-[2px]' : 'flex-wrap gap-1'
                    }`}
                  >
                    {waits.map((w) => {
                      const tip = w.in_discards
                        ? `${TILE_ZH[w.tile] || w.tile}：已切出（舍牌振听）· 余 ${w.remaining} 枚`
                        : w.ron_has_yaku === false
                          ? `${TILE_ZH[w.tile] || w.tile}：荣和无役 · 余 ${w.remaining} 枚`
                          : `${TILE_ZH[w.tile] || w.tile}：余 ${w.remaining} 枚`;
                      if (isMultiWait) {
                        return (
                          <div
                            key={w.tile}
                            title={tip}
                            className={`flex flex-col items-center rounded px-[1.5px] pt-[1.5px] pb-[1px] ${
                              w.in_discards
                                ? 'bg-red-500/35 ring-1 ring-red-400/85'
                                : w.ron_has_yaku === false
                                  ? 'bg-amber-500/25 ring-1 ring-amber-400/75'
                                  : 'bg-white/8'
                            }`}
                          >
                            <TileSvg pai={w.tile} size="xxs" dimmed={w.remaining === 0} />
                            <span
                              className={`text-[9px] leading-none font-mono font-bold mt-[1.5px] ${
                                w.remaining === 0
                                  ? 'text-stone-500'
                                  : w.in_discards
                                    ? 'text-red-200'
                                    : 'text-amber-200'
                              }`}
                            >
                              {w.remaining}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <span
                          key={w.tile}
                          title={tip}
                          className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 ${
                            w.in_discards
                              ? 'bg-red-500/30 ring-1 ring-red-400/80'
                              : w.ron_has_yaku === false
                                ? 'bg-amber-500/25 ring-1 ring-amber-400/70'
                                : 'bg-white/10'
                          }`}
                        >
                          <TileSvg pai={w.tile} size="xs" dimmed={w.remaining === 0} />
                          <span
                            className={`text-[10px] font-mono ${
                              w.remaining === 0 ? 'text-stone-500' : 'text-amber-200'
                            }`}
                          >
                            {w.remaining}
                          </span>
                          {w.in_discards && (
                            <span className="text-[9px] font-black text-red-200 bg-red-600/80 rounded px-0.5">
                              振
                            </span>
                          )}
                          {!w.in_discards && w.ron_has_yaku === false && (
                            <span className="text-[9px] font-bold text-amber-950 bg-amber-300 rounded px-0.5">
                              无役
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {caption && (
            <div className="bg-[#081c17]/90 border border-emerald-400/35 rounded-lg px-2.5 py-1.5 text-xs text-emerald-100 max-w-[208px]">
              {caption}
            </div>
          )}
        </div>

        {/* === TOP OPPONENT (对家) === */}
        {pTop && (
          <div className="absolute top-[6px] left-1/2 -translate-x-1/2 z-20 flex items-start gap-3">
            <div className="flex items-center gap-[2px]">
              {pTop.drawn_tile && (
                <div className="mr-2">
                  {showOpponentFaces && pTop.hand.length > 0 ? (
                    <TileSvg pai={pTop.drawn_tile.pai} size="sm" />
                  ) : (
                    <TopStandingTile />
                  )}
                </div>
              )}
              {showOpponentFaces && pTop.hand.length > 0
                ? pTop.hand.map((t, i) => <TileSvg key={i} pai={t.pai} size="sm" />)
                : Array.from({ length: Math.max(0, pTop.hand_count - (pTop.drawn_tile ? 1 : 0)) }).map((_, i) => (
                    <TopStandingTile key={i} />
                  ))}
            </div>
            {pTop.melds.length > 0 && (
              <MeldStrip melds={pTop.melds} ownerSeat={pTop.seat} tileSize="meld" playerNames={playerNames} />
            )}
          </div>
        )}
        {/* Top opponent quiet Tenhou nameplate + League start/game PT (top-right of top hand) */}
        {pTop && (
          <div className="absolute top-[10px] right-[16px] z-10 flex flex-col items-end gap-1">
            <div className="flex items-center gap-1.5 bg-[#081c17]/85 border border-white/10 rounded px-2.5 py-1 text-xs text-stone-200">
              <span className={pTop.is_oya ? 'text-red-400 font-bold' : 'text-emerald-400 font-semibold'}>
                {WIND_ZH[pTop.wind]}
              </span>
              <span className="font-medium max-w-[140px] truncate">{pTop.name}</span>
              {pTop.is_riichi && (
                <span className="text-[10px] px-1.5 py-0.2 bg-gradient-to-r from-red-600 to-amber-500 text-white font-extrabold border border-amber-200/80 rounded shadow-[0_0_10px_rgba(239,68,68,0.65)]">
                  立直
                </span>
              )}
            </div>
            {liveLeagueInfo && leagueSeatByIdx.get(pTop.seat) && (
              <LeagueSeatPtBadge seat={leagueSeatByIdx.get(pTop.seat)!} align="right" compact />
            )}
          </div>
        )}

        {/* === ARCADE SCENARIO GOAL FLOATING CARD (top-right, clear of all hands/rivers) === */}
        {arcadeInfo && status === 'playing' && (
          <div className="absolute top-[50px] right-[14px] z-20 flex flex-col items-end">
            {arcadeHintCollapsed ? (
              <button
                type="button"
                onClick={() => setArcadeHintCollapsed(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#161206]/90 hover:bg-[#221b08]/95 border border-amber-400/50 text-[11px] font-bold text-amber-200 shadow-lg cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-amber-300" />
                {arcadeInfo.mystery && !mysteryRevealed ? '神秘役满盲盒' : `目标：${arcadeInfo.title}`}
              </button>
            ) : (
              <div className="w-[214px] rounded-xl bg-[#111813]/92 border border-amber-400/50 shadow-2xl px-3 py-2.5 text-left space-y-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="inline-flex items-center gap-1 text-[11px] font-black text-amber-200 truncate">
                    <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="truncate">
                      {arcadeInfo.mystery && !mysteryRevealed ? '神秘役满盲盒' : arcadeInfo.title}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setArcadeHintCollapsed(true)}
                    className="text-[10px] text-stone-400 hover:text-stone-200 cursor-pointer shrink-0"
                  >
                    收起
                  </button>
                </div>

                {arcadeInfo.mystery && !mysteryRevealed ? (
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-stone-300 leading-snug">
                      观察你的手牌与进张，猜出隐藏役满并亲手胡出它！
                    </p>
                    <button
                      type="button"
                      onClick={() => setMysteryRevealed(true)}
                      className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-amber-200 font-semibold cursor-pointer"
                    >
                      偷看目标提示
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 border border-amber-400/40">
                        {arcadeInfo.han_badge}
                      </span>
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-white/5 text-stone-300 border border-white/10">
                        {arcadeInfo.allows_open ? '可副露' : '门前限定'}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-200/90 leading-snug">{arcadeInfo.goal_hint}</p>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* === K-RATE PARLOR FLOATING LEDGER CARD (top-right during virtual K session) === */}
        {kSessionInfo && !arcadeInfo && status === 'playing' && (
          <div className="absolute top-[50px] right-[14px] z-20 flex flex-col items-end">
            {arcadeHintCollapsed ? (
              <button
                type="button"
                onClick={() => setArcadeHintCollapsed(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#161206]/90 hover:bg-[#221b08]/95 border border-amber-400/50 text-[11px] font-bold text-amber-200 shadow-lg cursor-pointer"
              >
                <Coins className="w-3 h-3 text-amber-300" />
                模拟打K · 第{kSessionInfo.current_hanchan_index}/{kSessionInfo.total_hanchans}庄
              </button>
            ) : (
              <div className="w-[214px] rounded-xl bg-[#121610]/92 border border-amber-400/50 shadow-2xl px-3 py-2.5 text-left space-y-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="inline-flex items-center gap-1 text-[11px] font-black text-amber-200 truncate">
                    <Coins className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="truncate">
                      第 {kSessionInfo.current_hanchan_index}/{kSessionInfo.total_hanchans} 庄 · 模拟打K
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setArcadeHintCollapsed(true)}
                    className="text-[10px] text-stone-400 hover:text-stone-200 cursor-pointer shrink-0"
                  >
                    收起
                  </button>
                </div>
                <div className="text-[10px] text-amber-200/80 font-mono">{kSessionInfo.rules_label}</div>
                <div className="pt-1 border-t border-white/10 space-y-0.5 text-[11px] font-mono">
                  <div className="flex items-center justify-between">
                    <span className="text-stone-400 font-sans">本节累计净值</span>
                    <span
                      className={`font-black ${
                        kSessionInfo.cumulative_net_money >= 0 ? 'text-emerald-300' : 'text-red-400'
                      }`}
                    >
                      {kSessionInfo.cumulative_net_money > 0
                        ? `+¥${kSessionInfo.cumulative_net_money}`
                        : kSessionInfo.cumulative_net_money < 0
                          ? `-¥${Math.abs(kSessionInfo.cumulative_net_money)}`
                          : '¥0'}
                    </span>
                  </div>
                  {kSessionInfo.rules.shugi_value > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-stone-400 font-sans">本庄祝仪</span>
                      <span
                        className={`font-bold ${
                          (kSessionInfo.live_shugi_chips[0] ?? 0) > 0
                            ? 'text-amber-300'
                            : (kSessionInfo.live_shugi_chips[0] ?? 0) < 0
                              ? 'text-orange-300'
                              : 'text-stone-400'
                        }`}
                      >
                        {(kSessionInfo.live_shugi_chips[0] ?? 0) > 0 ? '+' : ''}
                        {kSessionInfo.live_shugi_chips[0] ?? 0}枚 (
                        {(kSessionInfo.live_shugi_money[0] ?? 0) >= 0 ? '+' : '-'}¥
                        {Math.abs(kSessionInfo.live_shugi_money[0] ?? 0)})
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* === PRO LEAGUE BACKGROUND NPC PROGRESS FLOATING CARD (top-right, clear of Top & Right seats!) === */}
        {liveLeagueInfo && !arcadeInfo && !kSessionInfo && status === 'playing' && (
          <div className="absolute top-[88px] right-[14px] z-20 flex flex-col items-end">
            {arcadeHintCollapsed ? (
              <button
                type="button"
                onClick={() => setArcadeHintCollapsed(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0d1c17]/92 hover:bg-[#132922]/95 border border-amber-400/50 text-[11px] font-bold text-amber-200 shadow-lg cursor-pointer"
              >
                <Trophy className="w-3 h-3 text-amber-300" />
                他桌进度 {liveLeagueInfo.npc_tables.filter((t) => t.status === 'done').length}/
                {liveLeagueInfo.npc_tables.length}
              </button>
            ) : (
              <div className="w-[210px] max-h-[136px] overflow-y-auto rounded-xl bg-[#0c1713]/92 border border-amber-400/45 shadow-2xl px-2.5 py-2 text-left space-y-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="inline-flex items-center gap-1 text-[10px] font-black text-amber-200 truncate">
                    <Trophy className="w-3 h-3 text-amber-300 shrink-0" />
                    <span className="truncate">
                      第 {liveLeagueInfo.round_number} 轮 · {liveLeagueInfo.rule_short}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setArcadeHintCollapsed(true)}
                    className="text-[10px] text-stone-400 hover:text-stone-200 cursor-pointer shrink-0"
                  >
                    收起
                  </button>
                </div>

                {liveLeagueInfo.npc_tables.length === 0 ? (
                  <div className="text-[10px] text-emerald-300/90">决定战主桌 · 全员同台竞技</div>
                ) : (
                  <div className="space-y-1.5 pt-1 border-t border-white/10">
                    {liveLeagueInfo.npc_tables.map((nt) => {
                      const pct =
                        nt.status === 'done'
                          ? 100
                          : nt.status === 'error'
                            ? 0
                            : Math.max(0, Math.min(100, nt.progress_pct ?? (nt.status === 'running' ? 10 : 0)));
                      return (
                        <div key={nt.table_index} className="space-y-0.5">
                          <div className="flex items-center justify-between gap-1 text-[10px]">
                            <span className="font-bold text-stone-200 shrink-0">第 {nt.table_index} 桌</span>
                            <span
                              className={`truncate ${
                                nt.status === 'done'
                                  ? 'text-emerald-300 font-semibold'
                                  : nt.status === 'running'
                                    ? 'text-amber-200'
                                    : 'text-stone-400'
                              }`}
                            >
                              {nt.status === 'done' ? '已完赛' : nt.progress || '排队中'}
                            </span>
                            <span className="font-mono text-[9px] text-stone-300 shrink-0">{pct}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                nt.status === 'done'
                                  ? 'bg-emerald-400'
                                  : nt.status === 'running'
                                    ? 'bg-gradient-to-r from-amber-500 via-yellow-300 to-emerald-400'
                                    : nt.status === 'error'
                                      ? 'bg-red-500'
                                      : 'bg-stone-600/40'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* === LEFT OPPONENT (上家) — hugging left river cleanly while giving melds 144px clear room === */}
        {pLeft && (
          <div className="absolute left-[156px] top-[336px] -translate-y-1/2 z-10 flex flex-col items-center gap-2">
            <div className="flex flex-col gap-[2px]">
              {showOpponentFaces && pLeft.hand.length > 0 ? (
                <>
                  {pLeft.hand.map((t, i) => (
                    <TileSvg key={i} pai={t.pai} size="sm" rotated />
                  ))}
                  {pLeft.drawn_tile && (
                    <div className="mt-1.5">
                      <TileSvg pai={pLeft.drawn_tile.pai} size="sm" rotated />
                    </div>
                  )}
                </>
              ) : (
                <>
                  {Array.from({ length: Math.max(0, pLeft.hand_count - (pLeft.drawn_tile ? 1 : 0)) }).map((_, i) => (
                    <SideStandingTile key={i} />
                  ))}
                  {pLeft.drawn_tile && (
                    <div className="mt-1.5">
                      <SideStandingTile />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {pLeft && (
          <div className="absolute left-[12px] top-[230px] z-10 flex flex-col items-start gap-1.5">
            <div className="flex items-center gap-1.5 bg-[#081c17]/85 border border-white/10 rounded px-2 py-1 text-xs text-stone-200">
              <span className={pLeft.is_oya ? 'text-red-400 font-bold' : 'text-emerald-400 font-semibold'}>
                {WIND_ZH[pLeft.wind]}
              </span>
              <span className="font-medium max-w-[100px] truncate">{pLeft.name}</span>
              {pLeft.is_riichi && (
                <span className="text-[10px] px-1.5 py-0.2 bg-gradient-to-r from-red-600 to-amber-500 text-white font-extrabold border border-amber-200/80 rounded shadow-[0_0_10px_rgba(239,68,68,0.65)]">
                  立直
                </span>
              )}
            </div>
            {liveLeagueInfo && leagueSeatByIdx.get(pLeft.seat) && (
              <LeagueSeatPtBadge seat={leagueSeatByIdx.get(pLeft.seat)!} align="left" compact />
            )}
            {pLeft.melds.length > 0 && (
              <div className="flex flex-col items-start gap-2">
                {pLeft.melds.map((m, i) => (
                  <MeldStrip key={i} melds={[m]} ownerSeat={pLeft.seat} tileSize="meld" playerNames={playerNames} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* === RIGHT OPPONENT (下家) — hugging right river cleanly while giving melds 144px clear room === */}
        {pRight && (
          <div className="absolute right-[156px] top-[336px] -translate-y-1/2 z-10 flex flex-col items-center gap-2">
            <div className="flex flex-col gap-[2px]">
              {showOpponentFaces && pRight.hand.length > 0 ? (
                <>
                  {pRight.drawn_tile && (
                    <div className="mb-1.5">
                      <TileSvg pai={pRight.drawn_tile.pai} size="sm" rotated />
                    </div>
                  )}
                  {pRight.hand.map((t, i) => (
                    <TileSvg key={i} pai={t.pai} size="sm" rotated />
                  ))}
                </>
              ) : (
                <>
                  {pRight.drawn_tile && (
                    <div className="mb-1.5">
                      <SideStandingTile />
                    </div>
                  )}
                  {Array.from({ length: Math.max(0, pRight.hand_count - (pRight.drawn_tile ? 1 : 0)) }).map((_, i) => (
                    <SideStandingTile key={i} />
                  ))}
                </>
              )}
            </div>
          </div>
        )}
        {pRight && (
          <div className="absolute right-[12px] top-[230px] z-10 flex flex-col items-end gap-1.5">
            <div className="flex items-center gap-1.5 bg-[#081c17]/85 border border-white/10 rounded px-2 py-1 text-xs text-stone-200">
              <span className={pRight.is_oya ? 'text-red-400 font-bold' : 'text-emerald-400 font-semibold'}>
                {WIND_ZH[pRight.wind]}
              </span>
              <span className="font-medium max-w-[100px] truncate">{pRight.name}</span>
              {pRight.is_riichi && (
                <span className="text-[10px] px-1.5 py-0.2 bg-gradient-to-r from-red-600 to-amber-500 text-white font-extrabold border border-amber-200/80 rounded shadow-[0_0_10px_rgba(239,68,68,0.65)]">
                  立直
                </span>
              )}
            </div>
            {liveLeagueInfo && leagueSeatByIdx.get(pRight.seat) && (
              <LeagueSeatPtBadge seat={leagueSeatByIdx.get(pRight.seat)!} align="right" compact />
            )}
            {pRight.melds.length > 0 && (
              <div className="flex flex-col items-end gap-2">
                {pRight.melds.map((m, i) => (
                  <MeldStrip key={i} melds={[m]} ownerSeat={pRight.seat} tileSize="meld" playerNames={playerNames} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* === CENTER COMPASS + 4 FLUSH TENHOU RIVERS + DEDICATED 17px RIICHI STICK GUTTERS (centered at x=520, y=336) === */}
        {/* Top River (对家牌河, rotated 180°, y=54..210, followed by 17px dedicated Riichi stick trough y=210..227) */}
        <div className="absolute left-1/2 -translate-x-1/2 top-[54px] flex flex-col items-center">
          <div style={{ transform: 'rotate(180deg)' }}>
            <RiverGrid discards={pTop?.discards || []} isLastActiveSeat={currentTurn === pTop?.seat} />
          </div>
          <div className="h-[17px] flex items-center justify-center z-20">
            {pTop?.is_riichi && <RiichiStick />}
          </div>
        </div>

        {/* Bottom River (自家牌河, 17px dedicated Riichi stick trough y=445..462, river y=462..618) */}
        <div className="absolute left-1/2 -translate-x-1/2 top-[445px] flex flex-col items-center">
          <div className="h-[17px] flex items-center justify-center z-20">
            {pBottom?.is_riichi && <RiichiStick />}
          </div>
          <RiverGrid discards={pBottom?.discards || []} isLastActiveSeat={currentTurn === pBottom?.seat} />
        </div>

        {/* Left River (上家牌河, rotated 90°, x=238..394, followed by 17px Riichi stick trough x=394..411) */}
        <div
          className="absolute top-[336px] -translate-y-1/2 flex items-center"
          style={{ left: 238 }}
        >
          <div className="w-[156px] h-[238px] flex items-center justify-center">
            <div style={{ transform: 'rotate(90deg)' }}>
              <RiverGrid discards={pLeft?.discards || []} isLastActiveSeat={currentTurn === pLeft?.seat} />
            </div>
          </div>
          <div className="w-[17px] flex items-center justify-center z-20">
            {pLeft?.is_riichi && <RiichiStick vertical />}
          </div>
        </div>

        {/* Right River (下家牌河, rotated -90°, 17px Riichi stick trough x=629..646, river x=646..802) */}
        <div
          className="absolute top-[336px] -translate-y-1/2 flex items-center"
          style={{ left: 629 }}
        >
          <div className="w-[17px] flex items-center justify-center z-20">
            {pRight?.is_riichi && <RiichiStick vertical />}
          </div>
          <div className="w-[156px] h-[238px] flex items-center justify-center">
            <div style={{ transform: 'rotate(-90deg)' }}>
              <RiverGrid discards={pRight?.discards || []} isLastActiveSeat={currentTurn === pRight?.seat} />
            </div>
          </div>
        </div>

        {/* Classic Tenhou Center Square Compass (218x218 centered at x=520, y=336 -> clean 17px Riichi gutter on all 4 sides!) */}
        <button
          type="button"
          onClick={() => setShowDiff((v) => !v)}
          title="点击切换点数 / 点差显示"
          className="absolute left-1/2 top-[336px] -translate-x-1/2 -translate-y-1/2 z-10 w-[218px] h-[218px] rounded-[10px] bg-[#071814] border-2 border-[#235c4e] shadow-[0_8px_30px_rgba(0,0,0,0.55)] flex flex-col items-center justify-between p-2 hover:border-emerald-400/70 transition-colors cursor-pointer"
        >
          {/* Top seat (对家) */}
          <div
            className={`w-full flex items-center justify-center gap-1.5 py-1 rounded transition-colors ${
              currentTurn === pTop?.seat
                ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/60'
                : pTop?.is_riichi
                  ? 'bg-red-950/55 text-red-100 ring-1 ring-red-400/70'
                  : 'text-stone-300'
            }`}
          >
            <span
              className={`w-5 h-5 rounded text-xs font-extrabold flex items-center justify-center ${
                pTop?.is_oya ? 'bg-red-700 text-white' : 'bg-emerald-900/90 text-emerald-300'
              }`}
            >
              {WIND_ZH[pTop?.wind || 'W']}
            </span>
            <span className="font-mono text-base font-bold tabular-nums tracking-tight">
              {formatScore(pTop?.score ?? 25000, false)}
            </span>
            {pTop?.is_riichi && (
              <span className="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.95)]" title="立直中" />
            )}
          </div>

          {/* Middle row: Left | Center Round & Remaining | Right */}
          <div className="w-full flex items-center justify-between gap-1">
            <div
              className={`flex flex-col items-center px-1.5 py-1.5 rounded min-w-[52px] ${
                currentTurn === pLeft?.seat
                  ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/60'
                  : pLeft?.is_riichi
                    ? 'bg-red-950/55 text-red-100 ring-1 ring-red-400/70'
                    : 'text-stone-300'
              }`}
            >
              <span
                className={`w-5 h-5 rounded text-xs font-extrabold flex items-center justify-center mb-0.5 ${
                  pLeft?.is_oya ? 'bg-red-700 text-white' : 'bg-emerald-900/90 text-emerald-300'
                }`}
              >
                {WIND_ZH[pLeft?.wind || 'N']}
              </span>
              <span className="font-mono text-xs font-bold tabular-nums">
                {formatScore(pLeft?.score ?? 25000, false)}
              </span>
            </div>

            <div className="flex flex-col items-center justify-center text-center">
              <div className="text-[21px] font-black text-amber-100 tracking-wider leading-none">
                {kyokuLabel}
              </div>
              <div className="text-xs text-emerald-300 font-mono font-semibold mt-1.5">
                余 {remainingTiles} 张
              </div>
              {showDiff && (
                <div className="text-[10px] text-amber-300 bg-amber-500/15 border border-amber-400/30 rounded px-1.5 mt-1">
                  点差
                </div>
              )}
            </div>

            <div
              className={`flex flex-col items-center px-1.5 py-1.5 rounded min-w-[52px] ${
                currentTurn === pRight?.seat
                  ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/60'
                  : pRight?.is_riichi
                    ? 'bg-red-950/55 text-red-100 ring-1 ring-red-400/70'
                    : 'text-stone-300'
              }`}
            >
              <span
                className={`w-5 h-5 rounded text-xs font-extrabold flex items-center justify-center mb-0.5 ${
                  pRight?.is_oya ? 'bg-red-700 text-white' : 'bg-emerald-900/90 text-emerald-300'
                }`}
              >
                {WIND_ZH[pRight?.wind || 'S']}
              </span>
              <span className="font-mono text-xs font-bold tabular-nums">
                {formatScore(pRight?.score ?? 25000, false)}
              </span>
            </div>
          </div>

          {/* Bottom seat (自家) */}
          <div
            className={`w-full flex items-center justify-center gap-1.5 py-1 rounded transition-colors ${
              currentTurn === pBottom?.seat
                ? 'bg-amber-400/25 text-amber-100 ring-1 ring-amber-400/70'
                : pBottom?.is_riichi
                  ? 'bg-red-950/55 text-red-100 ring-1 ring-red-400/70'
                  : 'text-stone-100'
            }`}
          >
            <span
              className={`w-5 h-5 rounded text-xs font-extrabold flex items-center justify-center ${
                pBottom?.is_oya ? 'bg-red-700 text-white' : 'bg-emerald-800 text-emerald-200'
              }`}
            >
              {WIND_ZH[pBottom?.wind || 'E']}
            </span>
            <span className="font-mono text-base font-extrabold tabular-nums tracking-tight">
              {formatScore(pBottom?.score ?? 25000, true)}
            </span>
            {pBottom?.is_riichi && (
              <span className="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.95)]" title="立直中" />
            )}
          </div>
        </button>

        {/* === DRAMATIC TENHOU-STYLE CALL / RIICHI / WIN SPLASH (near calling player's seat!) === */}
        {activeSplash && status === 'playing' && (() => {
          const rel = (activeSplash.seat - perspectiveSeat + 4) % 4;
          // 0 = bottom (you), 1 = right (下家), 2 = top (对家), 3 = left (上家)
          const posClass =
            rel === 0
              ? 'bottom-[155px] left-1/2 -translate-x-1/2'
              : rel === 1
                ? 'right-[195px] top-[332px] -translate-y-1/2'
                : rel === 2
                  ? 'top-[95px] left-1/2 -translate-x-1/2'
                  : 'left-[195px] top-[332px] -translate-y-1/2';

          const isRiichi = activeSplash.kind === 'riichi';
          const isHora = activeSplash.kind === 'hora';
          const isKan = activeSplash.kind === 'ankan' || activeSplash.kind === 'kakan' || activeSplash.kind === 'daiminkan';

          const styleCls = isHora
            ? 'from-red-600 via-red-500 to-amber-500 text-amber-50 border-amber-200 shadow-[0_0_40px_rgba(239,68,68,0.85)]'
            : isRiichi
              ? 'from-amber-600 via-orange-500 to-red-600 text-white border-amber-200 shadow-[0_0_36px_rgba(245,158,11,0.85)]'
              : isKan
                ? 'from-sky-600 via-blue-600 to-cyan-500 text-white border-sky-200 shadow-[0_0_30px_rgba(14,165,233,0.75)]'
                : 'from-emerald-600 via-teal-600 to-emerald-500 text-white border-emerald-200 shadow-[0_0_30px_rgba(16,185,129,0.75)]';

          return (
            <div key={activeSplash.key} className={`pointer-events-none absolute ${posClass} z-40`}>
              <div
                className={`tenhou-call-splash bg-gradient-to-br ${styleCls} border-2 rounded-2xl px-7 py-2.5 flex items-center gap-3 whitespace-nowrap`}
              >
                <span className="text-4xl font-black tracking-[0.18em] drop-shadow-[0_3px_4px_rgba(0,0,0,0.65)]">
                  {activeSplash.text}！
                </span>
                <span className="text-xs font-bold bg-black/35 px-2 py-0.5 rounded-full text-white/95">
                  {players[activeSplash.seat]?.name}
                </span>
              </div>
            </div>
          );
        })()}

        {/* === HOVER TOOLTIP (ONLY when showHelpers=true!) === */}
        {showHelpers && hoveredTile && hoveredHint && status === 'playing' && (
          <div className="absolute bottom-[106px] left-1/2 -translate-x-1/2 z-30 pointer-events-none">
            <div className="flex items-center gap-2 bg-[#071411]/95 border border-emerald-400/50 rounded-lg px-3 py-1.5 text-xs shadow-2xl whitespace-nowrap">
              <span className="text-stone-300">
                切 <strong className="text-white">{TILE_ZH[hoveredTile] || hoveredTile}</strong> →
              </span>
              <span className={hoveredHint.is_tenpai ? 'text-amber-300 font-bold' : 'text-emerald-300 font-semibold'}>
                {hoveredHint.is_tenpai ? '听牌！' : `${hoveredHint.shanten}向听`}
              </span>
              <span className="text-stone-400">
                {hoveredHint.is_tenpai ? '待牌' : '进张'} {hoveredHint.ukeire_total} 枚
              </span>
              {hoveredHint.is_tenpai && hoveredHint.would_be_furiten && (
                <span className="px-1.5 py-0.5 rounded bg-red-600/90 border border-red-300/70 text-[10px] font-bold text-white">
                  ⚠ 切后振听
                </span>
              )}
              {hoveredHint.is_tenpai && hoveredHint.yaku_status === 'no_yaku_open' && (
                <span className="px-1.5 py-0.5 rounded bg-orange-600/90 border border-orange-300/70 text-[10px] font-bold text-white">
                  ⚠ 副露无役
                </span>
              )}
              {hoveredHint.is_tenpai && hoveredHint.yaku_status === 'no_yaku_closed' && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/30 border border-amber-300/70 text-[10px] font-bold text-amber-200">
                  门前无役
                </span>
              )}
              {hoveredHint.is_tenpai && hoveredHint.yaku_status === 'katagari' && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/30 border border-amber-300/70 text-[10px] font-bold text-amber-200">
                  片听无役
                </span>
              )}
              {hoveredHint.waits.length > 0 && (() => {
                const maxShow = hoveredHint.is_tenpai ? hoveredHint.waits.length : 13;
                const shown = hoveredHint.waits.slice(0, maxShow);
                const useMini = shown.length > 7;
                return (
                  <div className="flex items-center gap-1 ml-1">
                    {shown.map((w) => (
                      <span key={w.tile} className="inline-flex items-center gap-0.5 bg-white/10 px-1 rounded">
                        <TileSvg pai={w.tile} size={useMini ? 'xxs' : 'xs'} dimmed={w.remaining === 0} />
                        <span className="text-[10px] font-mono text-amber-200">{w.remaining}</span>
                      </span>
                    ))}
                    {hoveredHint.waits.length > maxShow && (
                      <span className="text-stone-400 text-[10px]">+{hoveredHint.waits.length - maxShow}种</span>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* === CALL / RIICHI / WIN ACTION BAR (Classic Tenhou right above hand) === */}
        {status === 'playing' && hasCallButtons && onAction && (
          <div className="absolute bottom-[104px] right-[18px] z-30 flex flex-col items-end gap-1.5">
            {subMenuType === 'chi' && callGroups.chi.length > 1 && (
              <div className="flex items-center gap-2 bg-[#071612]/95 border border-emerald-400/60 rounded-lg px-3 py-1.5 shadow-2xl">
                <span className="text-xs text-stone-300">选择吃牌：</span>
                {callGroups.chi.map((a) => (
                  <button
                    key={a.index}
                    type="button"
                    onClick={() => {
                      setSubMenuType(null);
                      onAction(a.index);
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-700/70 hover:bg-emerald-600 border border-emerald-300/60 cursor-pointer"
                  >
                    {a.consume_tiles.map((t, i) => (
                      <TileSvg key={i} pai={t} size="xs" />
                    ))}
                  </button>
                ))}
              </div>
            )}
            {subMenuType === 'kan' && callGroups.kan.length > 1 && (
              <div className="flex items-center gap-2 bg-[#071612]/95 border border-sky-400/60 rounded-lg px-3 py-1.5 shadow-2xl">
                <span className="text-xs text-stone-300">选择杠牌：</span>
                {callGroups.kan.map((a) => (
                  <button
                    key={a.index}
                    type="button"
                    onClick={() => {
                      setSubMenuType(null);
                      onAction(a.index);
                    }}
                    className="px-2.5 py-1 rounded bg-sky-700 hover:bg-sky-600 text-xs text-white cursor-pointer"
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2">
              {callGroups.win.map((a) => (
                <button
                  key={a.index}
                  type="button"
                  onClick={() => onAction(a.index)}
                  className="px-6 py-2 rounded-lg font-extrabold text-base bg-gradient-to-b from-red-500 to-red-700 hover:from-red-400 hover:to-red-600 text-white shadow-xl border border-red-200/70 cursor-pointer"
                >
                  {a.label}
                </button>
              ))}
              {callGroups.riichi.map((a) => (
                <button
                  key={a.index}
                  type="button"
                  onClick={() => onAction(a.index)}
                  className={`px-6 py-2 rounded-lg font-extrabold text-base bg-gradient-to-b from-amber-500 to-amber-700 hover:from-amber-400 hover:to-amber-600 text-white shadow-xl border cursor-pointer ${
                    coachBestActionType === 'reach' ? 'border-emerald-300 ring-2 ring-emerald-400' : 'border-amber-200/70'
                  }`}
                >
                  立直
                </button>
              ))}
              {callGroups.pon.length > 0 && (
                <button
                  key="pon"
                  type="button"
                  onClick={() => onAction(callGroups.pon[0].index)}
                  className={`px-5 py-2 rounded-lg font-extrabold text-base bg-emerald-600 hover:bg-emerald-500 text-white shadow-xl border cursor-pointer ${
                    coachBestActionType === 'pon' ? 'border-emerald-200 ring-2 ring-emerald-300' : 'border-emerald-300/60'
                  }`}
                >
                  碰
                </button>
              )}
              {callGroups.chi.length > 0 && (
                <button
                  key="chi"
                  type="button"
                  onClick={() =>
                    callGroups.chi.length === 1
                      ? onAction(callGroups.chi[0].index)
                      : setSubMenuType((v) => (v === 'chi' ? null : 'chi'))
                  }
                  className={`px-5 py-2 rounded-lg font-extrabold text-base bg-teal-600 hover:bg-teal-500 text-white shadow-xl border cursor-pointer ${
                    coachBestActionType === 'chi' ? 'border-emerald-200 ring-2 ring-emerald-300' : 'border-teal-300/60'
                  }`}
                >
                  吃{callGroups.chi.length > 1 ? `(${callGroups.chi.length})` : ''}
                </button>
              )}
              {callGroups.kan.length > 0 && (
                <button
                  key="kan"
                  type="button"
                  onClick={() =>
                    callGroups.kan.length === 1
                      ? onAction(callGroups.kan[0].index)
                      : setSubMenuType((v) => (v === 'kan' ? null : 'kan'))
                  }
                  className="px-5 py-2 rounded-lg font-extrabold text-base bg-sky-600 hover:bg-sky-500 text-white shadow-xl border border-sky-300/60 cursor-pointer"
                >
                  杠
                </button>
              )}
              {callGroups.kyushu.length > 0 && (
                <button
                  key="kyushu"
                  type="button"
                  onClick={() => onAction(callGroups.kyushu[0].index)}
                  className="px-4 py-2 rounded-lg font-bold text-sm bg-stone-700 hover:bg-stone-600 text-stone-100 border border-stone-400/60 cursor-pointer"
                >
                  九种九牌
                </button>
              )}
              {callGroups.pass.length > 0 && (
                <button
                  key="pass"
                  type="button"
                  onClick={() => {
                    setSubMenuType(null);
                    onAction(callGroups.pass[0].index);
                  }}
                  className={`px-5 py-2 rounded-lg font-bold text-base bg-stone-900/90 hover:bg-stone-800 text-stone-100 border cursor-pointer ${
                    coachBestActionType === 'none' ? 'border-emerald-400 ring-1 ring-emerald-400' : 'border-stone-500/70'
                  }`}
                >
                  过
                </button>
              )}
            </div>
          </div>
        )}

        {/* === BOTTOM PLAYER LEAGUE NAMEPLATE + START / GAME PT (above toggles, left of river) === */}
        {pBottom && liveLeagueInfo && leagueSeatByIdx.get(pBottom.seat) && (status === 'playing' || status === 'round_end') && (
          <div className="absolute bottom-[144px] left-[16px] z-20 flex flex-col items-start gap-1">
            <div className="flex items-center gap-1.5 bg-[#081c17]/88 border border-amber-400/45 rounded px-2.5 py-1 text-xs text-amber-100 shadow-lg">
              <span className={pBottom.is_oya ? 'text-red-400 font-bold' : 'text-emerald-400 font-semibold'}>
                {WIND_ZH[pBottom.wind]}
              </span>
              <span className="font-bold max-w-[116px] truncate">{pBottom.name}</span>
              <span className="text-[10px] font-mono text-amber-300/90">
                #{leagueSeatByIdx.get(pBottom.seat)!.rank}
              </span>
            </div>
            <LeagueSeatPtBadge seat={leagueSeatByIdx.get(pBottom.seat)!} align="left" compact />
          </div>
        )}

        {/* === CLASSIC TENHOU HORIZONTAL TOGGLES + RIICHI / FURITEN / NO-YAKU STATUS === */}
        {status === 'playing' && (
          <div className="absolute bottom-[106px] left-[16px] z-20 flex flex-wrap items-center gap-2 max-w-[740px]">
            {tenhouToggles && onToggle && (
              <div className="flex items-center gap-3 bg-[#081c17]/80 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-stone-200 whitespace-nowrap">
                {(
                  [
                    ['auto_win', '自动和牌'],
                    ['no_call', '不鸣牌'],
                    ['auto_tsumogiri', '自动摸切'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer hover:text-white">
                    <input
                      type="checkbox"
                      checked={tenhouToggles[key]}
                      onChange={(e) => onToggle(key, e.target.checked)}
                      className="accent-emerald-500 cursor-pointer"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            )}

            {pBottom?.is_riichi && (
              <div className="bg-amber-600/30 border border-amber-400/70 text-amber-200 rounded-lg px-2.5 py-1.5 text-xs font-bold whitespace-nowrap">
                立直中 · 自动摸切
              </div>
            )}

            {/* Tenhou-style Furiten Red Alert (always shown in Pure Play & Live Coach!) */}
            {furitenStatus?.is_furiten && (
              <div
                className="inline-flex items-center gap-1.5 bg-red-700/92 border border-red-300/85 text-white rounded-lg px-2.5 py-1 text-xs font-bold shadow-[0_0_16px_rgba(239,68,68,0.65)]"
                title={furitenStatus.furiten_detail}
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                <span className="whitespace-nowrap">{furitenStatus.furiten_label || '振听'}</span>
                {furitenStatus.furiten_detail && (
                  <span className="text-[11px] font-normal text-red-100/95 border-l border-white/25 pl-1.5 max-w-[260px] truncate">
                    {furitenStatus.furiten_detail}
                  </span>
                )}
              </div>
            )}

            {/* No-Yaku / Katagari Warning Badge (always shown when tenpai without Ron yaku!) */}
            {furitenStatus?.yaku_label && (
              <div
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold border ${
                  furitenStatus.yaku_status === 'no_yaku_open'
                    ? 'bg-orange-700/90 border-orange-300/85 text-white shadow-[0_0_14px_rgba(249,115,22,0.55)]'
                    : 'bg-amber-600/35 border-amber-400/75 text-amber-100'
                }`}
                title={furitenStatus.yaku_detail}
              >
                <span className="whitespace-nowrap">{furitenStatus.yaku_label}</span>
                {furitenStatus.yaku_detail && (
                  <span className="text-[11px] font-normal opacity-90 border-l border-white/25 pl-1.5 max-w-[230px] truncate">
                    {furitenStatus.yaku_detail}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* === BOTTOM PLAYER HAND (BIG, BOLD, CHUNKY TENHOU HAND!) === */}
        <div className="absolute bottom-[8px] left-1/2 -translate-x-1/2 z-20 flex items-end justify-center gap-5 max-w-[1016px]">
          <div className="flex items-end gap-[2px]">
            {(pBottom?.hand || []).map((tile) => {
              const clickable =
                status === 'playing' &&
                canDiscard &&
                discardActionByTid.has(tile.tid);
              const isCoachBest = clickable && coachBestPai === tile.pai;
              const dimmedUnplayable = status === 'playing' && canDiscard && !clickable;
              return (
                <button
                  key={tile.tid}
                  type="button"
                  disabled={!clickable}
                  onClick={() => handleTileClick(tile)}
                  onMouseEnter={() => clickable && setHoveredTile(tile.pai)}
                  onMouseLeave={() => setHoveredTile(null)}
                  className={`relative p-0 bg-transparent border-0 ${
                    clickable ? 'tile-hoverable cursor-pointer' : 'cursor-default'
                  } ${dimmedUnplayable ? 'opacity-45' : ''}`}
                >
                  {isCoachBest && (
                    <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] font-extrabold bg-emerald-400 text-stone-950 px-1.5 py-0.2 rounded-full shadow-md">
                      荐
                    </span>
                  )}
                  <TileSvg
                    pai={tile.pai}
                    size={bottomHandSize}
                    dimmed={dimmedUnplayable}
                    highlight={isCoachBest ? 'coach' : 'none'}
                  />
                </button>
              );
            })}

            {/* Drawn tile (摸牌) with authentic Tenhou gap */}
            {pBottom?.drawn_tile && (
              <div className="ml-4">
                {(() => {
                  const tile = pBottom.drawn_tile;
                  const clickable =
                    status === 'playing' &&
                    canDiscard &&
                    discardActionByTid.has(tile.tid);
                  const isCoachBest = clickable && coachBestPai === tile.pai;
                  const dimmedUnplayable = status === 'playing' && canDiscard && !clickable;
                  return (
                    <button
                      type="button"
                      disabled={!clickable}
                      onClick={() => handleTileClick(tile)}
                      onMouseEnter={() => clickable && setHoveredTile(tile.pai)}
                      onMouseLeave={() => setHoveredTile(null)}
                      className={`relative p-0 bg-transparent border-0 ${
                        clickable ? 'tile-hoverable cursor-pointer' : 'cursor-default'
                      } ${dimmedUnplayable ? 'opacity-45' : ''}`}
                    >
                      {isCoachBest && (
                        <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] font-extrabold bg-emerald-400 text-stone-950 px-1.5 py-0.2 rounded-full shadow-md">
                          荐
                        </span>
                      )}
                      <TileSvg
                        pai={tile.pai}
                        size={bottomHandSize}
                        dimmed={dimmedUnplayable}
                        highlight={isCoachBest ? 'coach' : 'none'}
                      />
                    </button>
                  );
                })()}
              </div>
            )}
          </div>

          {pBottom && pBottom.melds.length > 0 && (
            <div className="mb-1 shrink-0">
              <MeldStrip
                melds={pBottom.melds}
                ownerSeat={pBottom.seat}
                tileSize="river"
                playerNames={playerNames}
              />
            </div>
          )}
        </div>

        {/* === RON / TSUMO DRAMATIC TABLE ANIMATION (plays before settlement modal!) === */}
        {isPlayingWinAnim && roundSummary && winAnimKey && (
          <WinAnimationOverlay
            key={winAnimKey}
            roundSummary={roundSummary}
            players={players}
            perspectiveSeat={perspectiveSeat}
            hideScoreSpoiler={scoreQuizEnabled}
            durationMs={winAnimDurationMs}
            onSkip={() => setSettledWinAnimKey(winAnimKey)}
          />
        )}
        </div>
      </div>

      {/* === ROUND RESULT OVERLAY (和牌报番报点 / 结算 / 流局) === */}
      {status === 'round_end' && roundSummary && !isPlayingWinAnim && (
        <WinResultModal
          key={`${roundSummary.kyoku_label}-${roundSummary.deltas.join(',')}`}
          roundSummary={roundSummary}
          players={players}
          perspectiveSeat={perspectiveSeat}
          scoreQuizEnabled={scoreQuizEnabled}
          onNextRound={onNextRound}
        />
      )}

      {/* === GAME END OVERLAY (终局成绩 / 役满体验结语 / 模拟打K雀庄结账单 / 职业联赛滚榜结算) === */}
      {status === 'game_end' && gameSummary && (
        <div className="absolute inset-0 z-40 bg-black/72 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`w-full max-h-[92%] overflow-y-auto bg-[#0e1b17] border border-amber-500/50 rounded-2xl shadow-2xl p-6 text-stone-100 ${
              kSessionInfo?.latest_hanchan || liveLeagueInfo ? 'max-w-[740px]' : 'max-w-[490px]'
            }`}
          >
            <div className="flex items-center justify-between gap-2.5 mb-4">
              <div className="flex items-center gap-2.5">
                {kSessionInfo ? (
                  <Coins className="w-6 h-6 text-amber-300" />
                ) : liveLeagueInfo ? (
                  <Trophy className="w-6 h-6 text-amber-300" />
                ) : arcadeInfo ? (
                  <Crown className="w-6 h-6 text-amber-300" />
                ) : (
                  <Trophy className="w-6 h-6 text-amber-400" />
                )}
                <h3 className="text-xl font-bold">
                  {kSessionInfo
                    ? `模拟打K · 第 ${kSessionInfo.completed_hanchans}/${kSessionInfo.total_hanchans} 庄结账单`
                    : liveLeagueInfo
                      ? `${liveLeagueInfo.title} · 第 ${liveLeagueInfo.round_number} 轮赛果`
                      : arcadeInfo
                        ? arcadeInfo.achieved_target
                          ? `圆梦成功 · ${arcadeInfo.title}`
                          : `体验局结束 · ${arcadeInfo.title}`
                        : '对局结束 · 终局顺位'}
                </h3>
              </div>
              {kSessionInfo && (
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200 font-mono font-bold">
                  {kSessionInfo.rules_label}
                </span>
              )}
              {liveLeagueInfo && (
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200 font-bold">
                  {liveLeagueInfo.rule_short} · {liveLeagueInfo.phase_label}
                </span>
              )}
            </div>

            {/* Pro League Round Settlement & Rolling Standings */}
            {liveLeagueInfo ? (
              <div className="space-y-4">
                {/* Champion Banner if season finished */}
                {liveLeagueInfo.status === 'finished' && liveLeagueInfo.champion && (
                  <div className="rounded-xl bg-gradient-to-r from-amber-500/25 via-yellow-500/15 to-emerald-900/35 border border-amber-400/60 px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Crown className="w-6 h-6 text-amber-300 shrink-0" />
                      <div>
                        <div className="text-xs font-bold text-amber-200">本赛季圆满落幕 · 总冠军诞生！</div>
                        <div className="text-base font-black text-white">
                          {liveLeagueInfo.champion.name}
                          <span className="ml-2 text-xs font-normal text-stone-300">
                            （{liveLeagueInfo.champion.engine_label}）
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="font-mono text-xl font-black text-amber-300">
                      {liveLeagueInfo.champion.total_pt >= 0 ? '+' : ''}
                      {liveLeagueInfo.champion.total_pt.toFixed(1)} pt
                    </div>
                  </div>
                )}

                {/* Your Table (Table 1) Result */}
                <div className="bg-black/30 rounded-xl border border-white/10 p-3.5 space-y-2">
                  <div className="text-xs font-bold text-emerald-200 flex items-center justify-between">
                    <span>第 1 桌（本桌赛果）</span>
                    <span className="text-[11px] font-normal text-stone-400">{liveLeagueInfo.rule_name}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(() => {
                      const res = liveLeagueInfo.human_table_result;
                      if (res) {
                        return [0, 1, 2, 3]
                          .sort((a, b) => (res.ranks[a] || 4) - (res.ranks[b] || 4))
                          .map((i) => {
                            const isMe = res.player_ids[i] === 'human';
                            const rk = res.ranks[i];
                            const pt = res.pts[i];
                            return (
                              <div
                                key={res.player_ids[i]}
                                className={`flex items-center justify-between px-3 py-2 rounded-lg border ${
                                  isMe
                                    ? 'bg-amber-500/15 border-amber-400/55'
                                    : rk === 1
                                      ? 'bg-emerald-950/45 border-emerald-500/30'
                                      : 'bg-black/30 border-white/10'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-6 h-6 rounded-full flex items-center justify-center font-black text-xs shrink-0 ${
                                      rk === 1
                                        ? 'bg-amber-400 text-stone-950'
                                        : rk === 4
                                          ? 'bg-red-900/75 text-red-200'
                                          : 'bg-stone-700 text-stone-200'
                                    }`}
                                  >
                                    {rk}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold truncate">
                                      {res.names[i]}
                                      {isMe && <span className="ml-1 text-[10px] text-amber-300">(你)</span>}
                                    </div>
                                    <div className="text-[10px] text-stone-400 truncate">
                                      {res.engine_labels[i]}
                                    </div>
                                  </div>
                                </div>
                                <div className="text-right font-mono shrink-0 ml-2">
                                  <div
                                    className={`text-sm font-black ${
                                      pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                                    }`}
                                  >
                                    {pt >= 0 ? '+' : ''}
                                    {pt.toFixed(1)} pt
                                  </div>
                                  <div className="text-[11px] text-stone-300">
                                    {res.scores[i].toLocaleString()} 点
                                  </div>
                                </div>
                              </div>
                            );
                          });
                      }
                      return [0, 1, 2, 3]
                        .sort((a, b) => (gameSummary.ranks[a] || 4) - (gameSummary.ranks[b] || 4))
                        .map((seat) => (
                          <div
                            key={seat}
                            className="flex items-center justify-between px-3 py-2 rounded-lg bg-black/30 border border-white/10 text-xs"
                          >
                            <span>
                              #{gameSummary.ranks[seat]} {gameSummary.names[seat]}
                            </span>
                            <span className="font-mono font-bold">{gameSummary.scores[seat]} 点</span>
                          </div>
                        ));
                    })()}
                  </div>
                </div>

                {/* M-League Style Per-Kyoku Score Progression Curve */}
                {(() => {
                  const res = liveLeagueInfo.human_table_result;
                  const tl = res?.score_timeline || gameSummary.score_timeline;
                  if (!tl || tl.length < 2) return null;
                  const hIdx = res ? res.player_ids.indexOf('human') : perspectiveSeat;
                  return (
                    <HanchanScoreChart
                      timeline={tl}
                      names={res ? res.names : gameSummary.names}
                      ranks={res ? res.ranks : gameSummary.ranks}
                      pts={res ? res.pts : undefined}
                      highlightSeat={hIdx >= 0 ? hIdx : 0}
                      startScore={liveLeagueInfo.start_score ?? 25000}
                      returnScore={liveLeagueInfo.return_score ?? 30000}
                      title={`第 ${liveLeagueInfo.round_number} 轮 · 本桌半庄点数推移曲线`}
                    />
                  );
                })()}

                {/* Same-Round Real-Model NPC Tables Status */}
                {liveLeagueInfo.npc_tables.length > 0 && (
                  <div className="bg-black/30 rounded-xl border border-white/10 p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-stone-200">同轮其余 NPC 真实模型对局</span>
                      {!liveLeagueInfo.all_npc_done ? (
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-300">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          模型实时推理结算中…
                        </span>
                      ) : (
                        <span className="text-[11px] text-emerald-300 font-semibold">全桌完赛 · 已计入总榜</span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {liveLeagueInfo.npc_tables.map((nt) => {
                        const pct =
                          nt.status === 'done'
                            ? 100
                            : nt.status === 'error'
                              ? 0
                              : Math.max(0, Math.min(100, nt.progress_pct ?? (nt.status === 'running' ? 12 : 0)));
                        return (
                          <div
                            key={nt.table_index}
                            className="rounded-lg bg-black/35 border border-white/10 px-3 py-2 text-[11px] space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-stone-300">第 {nt.table_index} 桌</span>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`text-[10px] font-semibold ${
                                    nt.status === 'done'
                                      ? 'text-emerald-300'
                                      : nt.status === 'running'
                                        ? 'text-amber-300'
                                        : nt.status === 'error'
                                          ? 'text-red-400'
                                          : 'text-stone-400'
                                  }`}
                                >
                                  {nt.status === 'done' ? '已完赛' : nt.progress || '排队中'}
                                </span>
                                <span
                                  className={`font-mono text-[10px] font-bold ${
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
                            {/* Real-Time Progress Bar */}
                            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                  nt.status === 'done'
                                    ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                                    : nt.status === 'running'
                                      ? 'bg-gradient-to-r from-amber-500 via-yellow-300 to-emerald-400 animate-pulse'
                                      : nt.status === 'error'
                                        ? 'bg-red-500'
                                        : 'bg-stone-600/40'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            {nt.result ? (
                              <div className="space-y-0.5 pt-0.5">
                                {[0, 1, 2, 3]
                                  .sort((a, b) => (nt.result!.ranks[a] || 4) - (nt.result!.ranks[b] || 4))
                                  .map((i) => (
                                    <div key={nt.result!.player_ids[i]} className="flex items-center justify-between">
                                      <span className="text-stone-200 truncate">
                                        <span className="text-stone-500 mr-1">{nt.result!.ranks[i]}.</span>
                                        {nt.result!.names[i]}
                                      </span>
                                      <span
                                        className={`font-mono ${
                                          nt.result!.pts[i] >= 0 ? 'text-emerald-300' : 'text-red-400'
                                        }`}
                                      >
                                        {nt.result!.pts[i] >= 0 ? '+' : ''}
                                        {nt.result!.pts[i].toFixed(1)}
                                      </span>
                                    </div>
                                  ))}
                              </div>
                            ) : (
                              <div className="text-stone-400 py-0.5 flex items-center gap-1.5 text-[10px]">
                                <Loader2 className="w-3 h-3 animate-spin text-amber-300 shrink-0" />
                                真实模型自动推理进行中…
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Updated Rolling League Standings */}
                <div className="bg-black/30 rounded-xl border border-white/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-amber-200">
                      联赛最新滚榜（{liveLeagueInfo.round_status === 'done' ? '已更新' : '待全桌完赛更新'}）
                    </span>
                    {liveLeagueInfo.human_standing && (
                      <span className="text-[11px] font-mono text-stone-300">
                        你的实时排名：<b className="text-amber-300">#{liveLeagueInfo.human_standing.rank}</b>（
                        {liveLeagueInfo.human_standing.total_pt >= 0 ? '+' : ''}
                        {liveLeagueInfo.human_standing.total_pt.toFixed(1)} pt）
                      </span>
                    )}
                  </div>
                  <div className="max-h-[220px] overflow-y-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="text-[10px] text-stone-400 border-b border-white/10">
                          <th className="py-1 px-1.5">排名</th>
                          <th className="py-1 px-1.5">选手</th>
                          <th className="py-1 px-1.5 text-right">本轮</th>
                          <th className="py-1 px-1.5 text-right">累计 pt</th>
                          <th className="py-1 px-1.5 text-right">距榜首</th>
                          <th className="py-1 px-1.5 text-right">均顺</th>
                          <th className="py-1 px-1.5 text-right">连对/避四</th>
                          <th className="py-1 px-1.5 text-right">和/铳率</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono">
                        {(() => {
                          const topPt = liveLeagueInfo.all_standings[0]?.total_pt ?? 0;
                          return liveLeagueInfo.all_standings.map((row) => {
                            const gap = Math.round((row.total_pt - topPt) * 10) / 10;
                            const rt =
                              row.ren_tai_rate ??
                              (row.games > 0
                                ? Math.round(((row.ranks_count[0] + row.ranks_count[1]) / row.games) * 1000) / 10
                                : 0);
                            const la =
                              row.last_avoid_rate ??
                              (row.games > 0
                                ? Math.round(((row.games - row.ranks_count[3]) / row.games) * 1000) / 10
                                : 0);
                            return (
                              <tr
                                key={row.player_id}
                                className={`border-b border-white/5 ${
                                  row.is_human
                                    ? 'bg-amber-500/15 font-bold'
                                    : row.rank === 4
                                      ? 'border-b-amber-400/45'
                                      : ''
                                }`}
                              >
                                <td className="py-1.5 px-1.5 whitespace-nowrap">
                                  <span className="font-bold text-stone-100">#{row.rank}</span>
                                  {row.rank_delta > 0 && (
                                    <span className="ml-1 inline-flex items-center text-[10px] text-emerald-300">
                                      <ArrowUp className="w-2.5 h-2.5" />
                                      {row.rank_delta}
                                    </span>
                                  )}
                                  {row.rank_delta < 0 && (
                                    <span className="ml-1 inline-flex items-center text-[10px] text-red-400">
                                      <ArrowDown className="w-2.5 h-2.5" />
                                      {Math.abs(row.rank_delta)}
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-1.5 font-sans whitespace-nowrap">
                                  <span className={row.is_human ? 'text-amber-200' : 'text-stone-100'}>
                                    {row.name}
                                  </span>
                                  <span className="ml-1 text-[10px] text-stone-500">{row.style_tag}</span>
                                </td>
                                <td
                                  className={`py-1.5 px-1.5 text-right ${
                                    row.last_pt > 0
                                      ? 'text-emerald-300'
                                      : row.last_pt < 0
                                        ? 'text-red-400'
                                        : 'text-stone-500'
                                  }`}
                                >
                                  {row.last_pt > 0 ? '+' : ''}
                                  {row.last_pt.toFixed(1)}
                                </td>
                                <td
                                  className={`py-1.5 px-1.5 text-right font-bold ${
                                    row.total_pt > 0
                                      ? 'text-emerald-300'
                                      : row.total_pt < 0
                                        ? 'text-red-400'
                                        : 'text-stone-300'
                                  }`}
                                >
                                  {row.total_pt > 0 ? '+' : ''}
                                  {row.total_pt.toFixed(1)}
                                </td>
                                <td className="py-1.5 px-1.5 text-right text-[11px] text-stone-400">
                                  {row.rank === 1 ? '榜首' : `${gap > 0 ? '+' : ''}${gap.toFixed(1)}`}
                                </td>
                                <td className="py-1.5 px-1.5 text-right text-stone-300">
                                  {row.games > 0 ? row.avg_rank.toFixed(2) : '-'}
                                </td>
                                <td className="py-1.5 px-1.5 text-right text-[11px] text-stone-300 whitespace-nowrap">
                                  {row.games > 0 ? `${rt.toFixed(0)}%/${la.toFixed(0)}%` : '-'}
                                </td>
                                <td className="py-1.5 px-1.5 text-right text-[11px] whitespace-nowrap">
                                  {(row.kyokus ?? 0) > 0 ? (
                                    <>
                                      <span className="text-emerald-300">{(row.win_rate ?? 0).toFixed(1)}%</span>
                                      <span className="text-stone-500">/</span>
                                      <span className="text-rose-300">{(row.deal_in_rate ?? 0).toFixed(1)}%</span>
                                    </>
                                  ) : (
                                    <span className="text-stone-500">-</span>
                                  )}
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Action Footer */}
                <div className="pt-1 flex flex-wrap items-center justify-end gap-2.5">
                  {liveLeagueInfo.round_status === 'done' &&
                    liveLeagueInfo.status !== 'finished' &&
                    (liveLeagueInfo.status === 'regular' || liveLeagueInfo.human_standing?.in_finals) &&
                    onNextLeagueRound && (
                      <button
                        type="button"
                        onClick={onNextLeagueRound}
                        className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg font-black text-sm bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-stone-950 shadow-lg cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        {liveLeagueInfo.status === 'finals' && liveLeagueInfo.round_phase === 'regular'
                          ? '晋级四强！开启决定战'
                          : `进入第 ${liveLeagueInfo.round_number + 1} 轮`}
                      </button>
                    )}
                  {onOpenReview && gameSummary.replay_id && (
                    <button
                      type="button"
                      onClick={() => onOpenReview(gameSummary.replay_id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold text-sm bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                      立即 AI 复盘
                    </button>
                  )}
                  {onNewGame && (
                    <button
                      type="button"
                      onClick={onNewGame}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold text-sm bg-stone-700 hover:bg-stone-600 text-white cursor-pointer"
                    >
                      <Trophy className="w-4 h-4 text-amber-300" />
                      返回职业联赛总榜
                    </button>
                  )}
                </div>
              </div>
            ) : kSessionInfo?.latest_hanchan ? (
              <div className="space-y-4">
                <div className="overflow-x-auto bg-black/30 rounded-xl border border-white/10 p-3">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="text-[11px] text-stone-400 border-b border-white/10">
                        <th className="py-1.5 px-2">顺位</th>
                        <th className="py-1.5 px-2">玩家</th>
                        <th className="py-1.5 px-2 text-right">终局分</th>
                        <th className="py-1.5 px-2 text-right">精算 pt</th>
                        <th className="py-1.5 px-2 text-right">牌点 ¥</th>
                        <th className="py-1.5 px-2 text-right">祝仪</th>
                        <th className="py-1.5 px-2 text-right">场代</th>
                        <th className="py-1.5 px-2 text-right">本庄净值</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {[...kSessionInfo.latest_hanchan.seats]
                        .sort((a, b) => a.rank - b.rank)
                        .map((s) => (
                          <tr
                            key={s.seat}
                            className={`border-b border-white/5 ${
                              s.seat === 0 ? 'bg-amber-500/10' : ''
                            }`}
                          >
                            <td className="py-2 px-2">
                              <span
                                className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-black ${
                                  s.rank === 1
                                    ? 'bg-amber-400 text-stone-950'
                                    : s.rank === 4
                                      ? 'bg-red-900/75 text-red-200'
                                      : 'bg-stone-700 text-stone-200'
                                }`}
                              >
                                {s.rank}
                              </span>
                            </td>
                            <td className="py-2 px-2 font-sans font-bold text-stone-100">
                              {s.name}
                              {s.tobi_pt > 0 && (
                                <span className="ml-1 text-[10px] px-1 rounded bg-emerald-500/20 text-emerald-300">
                                  击飞+{s.tobi_pt}
                                </span>
                              )}
                              {s.tobi_pt < 0 && (
                                <span className="ml-1 text-[10px] px-1 rounded bg-red-500/20 text-red-300">
                                  被飞{s.tobi_pt}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2 text-right text-stone-200">{s.score.toLocaleString()}</td>
                            <td
                              className={`py-2 px-2 text-right ${
                                s.total_pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                              }`}
                              title={`原${s.raw_pt} + 返${s.oka_pt} + 马${s.uma_pt}${s.tobi_pt ? ` + 飞${s.tobi_pt}` : ''}`}
                            >
                              {s.total_pt >= 0 ? '+' : ''}
                              {s.total_pt}
                            </td>
                            <td
                              className={`py-2 px-2 text-right ${
                                s.score_money >= 0 ? 'text-emerald-300' : 'text-red-400'
                              }`}
                            >
                              {s.score_money >= 0 ? '+' : '-'}¥{Math.abs(s.score_money)}
                            </td>
                            <td
                              className={`py-2 px-2 text-right ${
                                s.shugi_money > 0
                                  ? 'text-amber-300'
                                  : s.shugi_money < 0
                                    ? 'text-orange-300'
                                    : 'text-stone-500'
                              }`}
                            >
                              {s.shugi_chips === 0
                                ? '0'
                                : `${s.shugi_chips > 0 ? '+' : ''}${s.shugi_chips} (${s.shugi_money > 0 ? '+' : '-'}¥${Math.abs(s.shugi_money)})`}
                            </td>
                            <td className="py-2 px-2 text-right text-amber-300/80">-¥{s.table_fee}</td>
                            <td
                              className={`py-2 px-2 text-right font-black ${
                                s.net_money >= 0 ? 'text-emerald-300' : 'text-red-400'
                              }`}
                            >
                              {s.net_money >= 0 ? '+' : '-'}¥{Math.abs(s.net_money)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                {/* Cumulative Session Ledger Bar */}
                <div className="rounded-xl bg-black/40 border border-amber-400/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-stone-400">
                      你的本节累计（已完成 {kSessionInfo.completed_hanchans}/{kSessionInfo.total_hanchans} 庄 · 纯虚拟）
                    </div>
                    <div className="text-xs font-mono text-stone-300 mt-1 flex flex-wrap gap-3">
                      <span>
                        牌点 {kSessionInfo.cumulative_score_money >= 0 ? '+' : '-'}¥
                        {Math.abs(kSessionInfo.cumulative_score_money)}
                      </span>
                      <span>
                        祝仪 {kSessionInfo.cumulative_shugi_chips >= 0 ? '+' : ''}
                        {kSessionInfo.cumulative_shugi_chips}枚 (
                        {kSessionInfo.cumulative_shugi_money >= 0 ? '+' : '-'}¥
                        {Math.abs(kSessionInfo.cumulative_shugi_money)})
                      </span>
                      <span className="text-amber-300">累计场代 -¥{kSessionInfo.cumulative_fees}</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`text-2xl font-black font-mono ${
                        kSessionInfo.cumulative_net_money >= 0 ? 'text-emerald-300' : 'text-red-400'
                      }`}
                    >
                      {kSessionInfo.cumulative_net_money >= 0 ? '+' : '-'}¥
                      {Math.abs(kSessionInfo.cumulative_net_money).toLocaleString()}
                    </div>
                    <div className="text-[10px] text-stone-400">本节净盈亏</div>
                  </div>
                </div>

                {/* Show Anti-Gambling Reality Insight immediately when full session finishes */}
                {kSessionInfo.status === 'finished' && kSessionInfo.insight && (
                  <div className="rounded-xl bg-amber-950/40 border border-amber-400/50 px-4 py-3 space-y-1.5 text-xs">
                    <div className="font-black text-amber-200 flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-amber-400" />
                      本节完结 · 防上头冷静账单
                    </div>
                    <div className="font-bold text-stone-100">{kSessionInfo.insight.headline}</div>
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-stone-300 leading-relaxed">
                      {kSessionInfo.insight.bullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5">
                  {kSessionInfo.status !== 'finished' &&
                    kSessionInfo.completed_hanchans < kSessionInfo.total_hanchans &&
                    onNextKHanchan && (
                      <button
                        type="button"
                        onClick={onNextKHanchan}
                        className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg font-black text-sm bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-stone-950 shadow-lg cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        进入第 {kSessionInfo.completed_hanchans + 1}/{kSessionInfo.total_hanchans} 庄
                      </button>
                    )}
                  {kSessionInfo.status !== 'finished' && onFinishKSession && (
                    <button
                      type="button"
                      onClick={onFinishKSession}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold text-sm bg-stone-700 hover:bg-stone-600 text-white cursor-pointer"
                    >
                      <Receipt className="w-4 h-4" />
                      提前结账离桌
                    </button>
                  )}
                  {kSessionInfo.status === 'finished' && onNewGame && (
                    <button
                      type="button"
                      onClick={onNewGame}
                      className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg font-black text-sm bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg cursor-pointer"
                    >
                      <Receipt className="w-4 h-4" />
                      返回雀庄看完整走势图
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {arcadeInfo && (
                  <div
                    className={`mb-4 rounded-xl border px-4 py-3 text-xs space-y-1.5 ${
                      arcadeInfo.achieved_target
                        ? 'bg-gradient-to-r from-amber-500/20 via-yellow-500/10 to-emerald-900/30 border-amber-400/55'
                        : 'bg-black/35 border-white/15'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-bold text-amber-200">
                        {arcadeInfo.mystery ? `盲盒揭晓：${arcadeInfo.title}` : `剧本：${arcadeInfo.title}`}
                        <span className="ml-2 text-[11px] text-stone-300 font-normal">
                          （{arcadeInfo.difficulty_label}）
                        </span>
                      </span>
                      {arcadeInfo.newly_unlocked && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-stone-950">
                          <Sparkles className="w-3 h-3" />
                          新点亮役满图鉴！
                        </span>
                      )}
                    </div>
                    {arcadeInfo.achieved_target ? (
                      <div className="text-amber-100/90">
                        🎉 成功胡出{' '}
                        <span className="font-bold text-amber-300">
                          {(arcadeInfo.achieved_yaku || [arcadeInfo.title]).join(' + ')}
                        </span>
                        {arcadeInfo.achieved_points ? (
                          <span className="ml-1.5 font-mono font-bold text-yellow-200">
                            （{arcadeInfo.achieved_points.toLocaleString()} 点）
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <div className="text-stone-300">
                        本局尚未达成目标役型，换副新牌山再来一局试试手感吧！（提示：{arcadeInfo.goal_hint}）
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  {[0, 1, 2, 3]
                    .sort((a, b) => (gameSummary.ranks[a] || 4) - (gameSummary.ranks[b] || 4))
                    .map((seat) => {
                      const rank = gameSummary.ranks[seat];
                      const score = gameSummary.scores[seat];
                      return (
                        <div
                          key={seat}
                          className={`flex items-center justify-between px-4 py-2.5 rounded-xl border ${
                            rank === 1 ? 'bg-amber-500/15 border-amber-400/50' : 'bg-black/30 border-white/10'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-sm ${
                                rank === 1
                                  ? 'bg-amber-400 text-stone-950'
                                  : rank === 4
                                    ? 'bg-red-900/70 text-red-200'
                                    : 'bg-stone-700 text-stone-200'
                              }`}
                            >
                              {rank}
                            </span>
                            <div>
                              <div className="font-bold text-sm">{gameSummary.names[seat]}</div>
                              <div className="text-[11px] text-stone-400">{gameSummary.seat_engines[seat]}</div>
                            </div>
                          </div>
                          <div className="font-mono font-bold text-lg">{score}</div>
                        </div>
                      );
                    })}
                </div>

                <div className="mt-6 flex items-center justify-end gap-3">
                  {arcadeInfo && onRematch && (
                    <button
                      type="button"
                      onClick={onRematch}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-extrabold text-sm bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-stone-950 shadow-lg cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      {arcadeInfo.mystery ? '再抽一个盲盒' : '再来一把此剧本'}
                    </button>
                  )}
                  {!arcadeInfo && onOpenReview && gameSummary.replay_id && (
                    <button
                      type="button"
                      onClick={() => onOpenReview(gameSummary.replay_id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold text-sm bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                      立即 AI 复盘
                    </button>
                  )}
                  {onNewGame && (
                    <button
                      type="button"
                      onClick={onNewGame}
                      className="px-4 py-2 rounded-lg font-semibold text-sm bg-stone-700 hover:bg-stone-600 text-white cursor-pointer"
                    >
                      {arcadeInfo ? '返回体验馆' : '返回大厅'}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
