import React, { useEffect, useState } from 'react';
import { TILE_ZH, WIND_ZH } from '../api';
import type { RoundSummary, SeatView } from '../types';
import { TileSvg } from './TileSvg';

interface WinAnimationOverlayProps {
  roundSummary: RoundSummary;
  players: SeatView[];
  perspectiveSeat: number;
  /** When true AND human is among winners, hide han/tier badges to avoid spoiling the score quiz */
  hideScoreSpoiler: boolean;
  /** Duration in ms before transitioning cleanly to the settlement modal */
  durationMs: number;
  onSkip: () => void;
}

const SEAT_HAND_POS: Record<number, { x: number; y: number }> = {
  0: { x: 520, y: 668 }, // 自家 (Bottom)
  1: { x: 878, y: 332 }, // 下家 (Right)
  2: { x: 520, y: 46 },  // 对家 (Top)
  3: { x: 162, y: 332 }, // 上家 (Left)
};

const SEAT_RIVER_POS: Record<number, { x: number; y: number }> = {
  0: { x: 520, y: 508 }, // 自家牌河
  1: { x: 745, y: 332 }, // 下家牌河
  2: { x: 520, y: 156 }, // 对家牌河
  3: { x: 295, y: 332 }, // 上家牌河
};

const SEAT_LOSER_TAG_POS: Record<number, { x: number; y: number }> = {
  0: { x: 520, y: 512 }, // 自家牌河上方
  1: { x: 805, y: 244 }, // 下家牌河右上（避开中央横幅）
  2: { x: 520, y: 156 }, // 对家牌河下方
  3: { x: 235, y: 244 }, // 上家牌河左上（避开中央横幅）
};

const SEAT_TAG_POS: Record<number, { x: number; y: number }> = {
  0: { x: 520, y: 598 }, // 自家
  1: { x: 816, y: 424 }, // 下家（避开中央横幅）
  2: { x: 520, y: 102 }, // 对家
  3: { x: 224, y: 424 }, // 上家（避开中央横幅）
};

const SPARKS = [
  { x: -195, y: -38, delay: 90, size: 7 },
  { x: -140, y: 42, delay: 150, size: 5 },
  { x: -75, y: -56, delay: 120, size: 6 },
  { x: 88, y: -52, delay: 110, size: 7 },
  { x: 155, y: 36, delay: 170, size: 6 },
  { x: 210, y: -28, delay: 130, size: 5 },
  { x: -240, y: 12, delay: 200, size: 5 },
  { x: 245, y: 16, delay: 210, size: 6 },
];

function computeBeamPath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  // Subtle dramatic bow toward the table interior
  const bend = Math.min(72, len * 0.16);
  const cx = mx + (-dy / len) * bend * 0.6;
  const cy = my + (dx / len) * bend * 0.6;
  return `M ${from.x} ${from.y} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${to.x} ${to.y}`;
}

export const WinAnimationOverlay: React.FC<WinAnimationOverlayProps> = ({
  roundSummary,
  players,
  perspectiveSeat,
  hideScoreSpoiler,
  durationMs,
  onSkip,
}) => {
  const [fadingOut, setFadingOut] = useState(false);

  const winners = roundSummary.winners;
  const primary = winners[0];
  const isTsumo = Boolean(primary?.is_tsumo);
  const isMultiRon = !isTsumo && winners.length >= 2;
  const isMyWin = winners.some((w) => w.seat === perspectiveSeat);
  const spoilerSafe = !(hideScoreSpoiler && isMyWin);

  const hasYakuman = spoilerSafe && winners.some((w) => w.yakuman || w.han >= 13);
  const topTierLabel = spoilerSafe
    ? winners
        .map((w) => w.tier_label)
        .filter(Boolean)
        .sort((a, b) => {
          const rank = (t: string) =>
            t.includes('役满') ? 5 : t.includes('三倍') ? 4 : t.includes('倍满') ? 3 : t.includes('跳满') ? 2 : 1;
          return rank(b) - rank(a);
        })[0] || ''
    : '';

  const loserSeat = !isTsumo && primary ? primary.from_seat : -1;
  const loserRel = loserSeat >= 0 ? (loserSeat - perspectiveSeat + 4) % 4 : -1;
  const loserPlayer = loserSeat >= 0 ? players[loserSeat] : undefined;

  // Trigger smooth fade-out right before modal reveals
  useEffect(() => {
    const fadeDelay = Math.max(250, durationMs - 240);
    const t = setTimeout(() => setFadingOut(true), fadeDelay);
    return () => clearTimeout(t);
  }, [durationMs]);

  // Allow Space / Enter / Escape to skip straight to settlement modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        onSkip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSkip]);

  if (!primary) return null;

  const mainTitle = isTsumo ? '自 摸' : '荣 和';
  const subHeader = isMultiRon
    ? winners.length >= 3
      ? '三家和 · 三响'
      : '双家荣和 · 双响'
    : isTsumo
      ? `${WIND_ZH[primary.seat_wind] || ''} · ${primary.name}`
      : `${WIND_ZH[primary.seat_wind] || ''} · ${primary.name}`;

  const winningTilePai = primary.winning_tile;
  const winningTileName = TILE_ZH[winningTilePai] || winningTilePai;

  // Color theme: Tsumo = Imperial Gold + Jade; Ron = Crimson + Gold; Yakuman = Obsidian + Liquid Gold
  const ribbonGradient = hasYakuman
    ? 'from-amber-950/95 via-amber-700/95 to-yellow-600/95 border-yellow-300/90'
    : isTsumo
      ? 'from-emerald-950/92 via-emerald-700/92 to-amber-500/92 border-amber-300/90'
      : 'from-red-950/94 via-red-700/94 to-amber-600/92 border-amber-300/90';

  const titleGlow = hasYakuman
    ? 'text-yellow-100 drop-shadow-[0_0_24px_rgba(250,204,21,0.95)]'
    : isTsumo
      ? 'text-amber-50 drop-shadow-[0_0_24px_rgba(52,211,153,0.9)]'
      : 'text-amber-50 drop-shadow-[0_0_26px_rgba(239,68,68,0.95)]';

  const sparkColor = hasYakuman ? '#fde047' : isTsumo ? '#6ee7b7' : '#fbbf24';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSkip}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onSkip();
      }}
      className={`absolute inset-0 z-[35] cursor-pointer select-none overflow-hidden transition-opacity duration-200 ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Subtle cinematic vignette (keeps all 4 revealed hands visible underneath!) */}
      <div
        className="absolute inset-0 win-backdrop-in"
        style={{
          background: hasYakuman
            ? 'radial-gradient(ellipse at 50% 45%, rgba(24,14,4,0.34) 0%, rgba(7,6,4,0.72) 100%)'
            : isTsumo
              ? 'radial-gradient(ellipse at 50% 45%, rgba(6,38,30,0.28) 0%, rgba(3,16,13,0.64) 100%)'
              : 'radial-gradient(ellipse at 50% 45%, rgba(46,10,10,0.30) 0%, rgba(12,6,8,0.68) 100%)',
        }}
      />

      {/* Directional SVG energy beams (Ron: loser river -> winner hand) & radial burst (Tsumo) */}
      <svg
        viewBox="0 0 1040 760"
        className="absolute inset-0 w-full h-full pointer-events-none"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="ronBeamGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ef4444" stopOpacity="0.95" />
            <stop offset="55%" stopColor="#f97316" stopOpacity="1" />
            <stop offset="100%" stopColor="#fde047" stopOpacity="1" />
          </linearGradient>
          <filter id="beamGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Ron directional beams from 放铳家 river to every 和牌家 hand */}
        {!isTsumo &&
          loserRel >= 0 &&
          winners.map((w, idx) => {
            const wRel = (w.seat - perspectiveSeat + 4) % 4;
            const from = SEAT_RIVER_POS[loserRel];
            const to = SEAT_HAND_POS[wRel];
            const d = computeBeamPath(from, to);
            return (
              <g key={w.seat}>
                <path
                  d={d}
                  fill="none"
                  stroke="url(#ronBeamGrad)"
                  strokeWidth={hasYakuman ? 10 : 7}
                  strokeLinecap="round"
                  filter="url(#beamGlow)"
                  className="win-beam-draw"
                  style={{ animationDelay: `${idx * 70}ms` }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke="#fffbeb"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  className="win-beam-draw"
                  style={{ animationDelay: `${idx * 70}ms` }}
                />
              </g>
            );
          })}
      </svg>

      {/* Loser pulse ring & tag on Ron (放铳定位提示) */}
      {!isTsumo && loserRel >= 0 && (
        <>
          <div
            className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
            style={{ left: SEAT_RIVER_POS[loserRel].x, top: SEAT_RIVER_POS[loserRel].y }}
          >
            <div className="w-24 h-24 rounded-full border-2 border-red-400/90 bg-red-600/20 win-ripple-out" />
            <div
              className="absolute inset-0 w-24 h-24 rounded-full border-2 border-amber-300/75 win-ripple-out"
              style={{ animationDelay: '160ms' }}
            />
          </div>
          <div
            className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
            style={{ left: SEAT_LOSER_TAG_POS[loserRel].x, top: SEAT_LOSER_TAG_POS[loserRel].y }}
          >
            <div className="px-2.5 py-0.5 rounded-full bg-red-950/92 border border-red-400/85 text-[11px] font-extrabold text-red-100 whitespace-nowrap shadow-lg win-tag-pop">
              放铳{loserPlayer ? ` · ${loserPlayer.name}` : ''}
            </div>
          </div>
        </>
      )}

      {/* Winner seat shockwaves + seat highlight tags */}
      {winners.map((w, idx) => {
        const wRel = (w.seat - perspectiveSeat + 4) % 4;
        const handPos = SEAT_HAND_POS[wRel];
        const tagPos = SEAT_TAG_POS[wRel];
        const ringColor = hasYakuman
          ? 'border-yellow-300 bg-yellow-400/20'
          : isTsumo
            ? 'border-emerald-300 bg-emerald-400/20'
            : 'border-amber-300 bg-red-500/20';
        const ring2Color = hasYakuman
          ? 'border-amber-400/85'
          : isTsumo
            ? 'border-amber-300/85'
            : 'border-red-400/85';

        return (
          <React.Fragment key={w.seat}>
            {/* Expanding shockwave rings from winner's hand */}
            <div
              className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
              style={{ left: handPos.x, top: handPos.y }}
            >
              <div
                className={`w-32 h-32 rounded-full border-[3px] ${ringColor} win-ripple-out`}
                style={{ animationDelay: `${isTsumo ? 30 : 140 + idx * 70}ms` }}
              />
              <div
                className={`absolute inset-0 w-32 h-32 rounded-full border-2 ${ring2Color} win-ripple-out`}
                style={{ animationDelay: `${isTsumo ? 210 : 300 + idx * 70}ms` }}
              />
            </div>

            {/* Per-seat winner badge (especially clear on Double/Triple Ron or opponent wins!) */}
            {(isMultiRon || wRel !== 0) && (
              <div
                className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                style={{ left: tagPos.x, top: tagPos.y }}
              >
                <div
                  className={`win-tag-pop px-3.5 py-1 rounded-full border font-black text-sm tracking-wider shadow-xl whitespace-nowrap flex items-center gap-1.5 ${
                    isTsumo
                      ? 'bg-emerald-900/92 border-amber-300 text-amber-100'
                      : 'bg-red-900/92 border-amber-300 text-amber-100'
                  }`}
                  style={{ animationDelay: `${isTsumo ? 90 : 180 + idx * 70}ms` }}
                >
                  <span>{isTsumo ? '自摸' : '荣和'}</span>
                  <span className="text-xs font-semibold text-white/90">· {w.name}</span>
                </div>
              </div>
            )}
          </React.Fragment>
        );
      })}

      {/* === CENTER HERO CALLIGRAPHY BANNER + WINNING TILE SHOWCASE === */}
      <div className="absolute left-1/2 top-[332px] -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center">
        {/* Decorative radial glow halo behind banner */}
        <div
          className="absolute w-[460px] h-[190px] rounded-full blur-3xl opacity-70 win-halo-pulse"
          style={{
            background: hasYakuman
              ? 'radial-gradient(circle, rgba(250,204,21,0.55) 0%, rgba(180,83,9,0) 72%)'
              : isTsumo
                ? 'radial-gradient(circle, rgba(16,185,129,0.5) 0%, rgba(245,158,11,0.18) 45%, rgba(0,0,0,0) 75%)'
                : 'radial-gradient(circle, rgba(239,68,68,0.55) 0%, rgba(245,158,11,0.2) 45%, rgba(0,0,0,0) 75%)',
          }}
        />

        {/* Floating golden sparks */}
        {SPARKS.map((sp, i) => (
          <span
            key={i}
            className="absolute rounded-full win-spark-float"
            style={{
              left: `calc(50% + ${sp.x}px)`,
              top: `calc(50% + ${sp.y}px)`,
              width: sp.size,
              height: sp.size,
              backgroundColor: sparkColor,
              boxShadow: `0 0 10px ${sparkColor}`,
              animationDelay: `${sp.delay}ms`,
            }}
          />
        ))}

        {/* Diagonal metallic calligraphy slash ribbon */}
        <div
          className={`relative win-ribbon-slash bg-gradient-to-r ${ribbonGradient} border-y-2 px-12 py-4 rounded-2xl shadow-[0_18px_55px_rgba(0,0,0,0.75)] flex items-center gap-7`}
        >
          {/* Decorative corner gold ticks */}
          <span className="absolute top-1.5 left-3 w-5 h-[2px] bg-amber-200/80 rounded-full" />
          <span className="absolute bottom-1.5 right-3 w-5 h-[2px] bg-amber-200/80 rounded-full" />

          {/* Main Calligraphy Title */}
          <div className="flex flex-col items-start">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-[11px] font-bold tracking-[0.22em] text-amber-200/95 uppercase">
                {roundSummary.kyoku_label}
              </span>
              <span className="text-amber-300/60">·</span>
              <span className="text-xs font-bold text-white/95">{subHeader}</span>
            </div>

            <div
              className={`win-title-slam text-[62px] leading-none font-black tracking-[0.16em] ${titleGlow}`}
              style={{
                fontFamily: '"Songti SC", "STSong", "Noto Serif SC", "PingFang SC", serif',
              }}
            >
              {mainTitle}
            </div>

            {/* Secondary info line: loser on Ron, or multi-ron winner names */}
            <div className="mt-1.5 flex items-center gap-2 text-xs text-amber-100/90 font-semibold">
              {isMultiRon ? (
                <span>和牌：{winners.map((w) => w.name).join(' / ')}</span>
              ) : !isTsumo && loserPlayer ? (
                <span>
                  放铳：<strong className="text-white">{loserPlayer.name}</strong>
                </span>
              ) : (
                <span>{primary.melds.some((m) => m.opened) ? '副露 · 自摸和牌' : '门前清 · 自摸和牌'}</span>
              )}
              {primary.is_riichi && (
                <span className="px-1.5 py-0.2 rounded bg-amber-400/25 border border-amber-300/70 text-amber-100 text-[10px] font-bold">
                  立直
                </span>
              )}
            </div>
          </div>

          {/* Winning Tile Pedestal Showcase */}
          {winningTilePai && (
            <div className="win-tile-pop flex flex-col items-center gap-1 bg-black/45 border border-amber-300/70 rounded-xl px-3.5 py-2.5 shadow-[0_0_24px_rgba(251,191,36,0.45)]">
              <span className="text-[10px] font-bold tracking-widest text-amber-200/95">和了牌</span>
              <div className="drop-shadow-[0_6px_12px_rgba(0,0,0,0.7)]">
                <TileSvg pai={winningTilePai} size="lg" highlight="riichi" />
              </div>
              <span className="text-[11px] font-bold text-stone-100">{winningTileName}</span>
            </div>
          )}
        </div>

        {/* High-tier stamp (满贯 / 跳满 / 倍满 / 三倍满 / 役满) — strictly hidden during self-score quiz! */}
        {topTierLabel && (
          <div className="mt-3 win-tier-pop">
            <div
              className={`px-6 py-1 rounded-full border-2 font-black tracking-[0.28em] text-lg shadow-[0_6px_24px_rgba(0,0,0,0.65)] ${
                hasYakuman
                  ? 'bg-gradient-to-r from-yellow-500 via-amber-300 to-yellow-500 text-stone-950 border-yellow-100'
                  : 'bg-gradient-to-r from-amber-600 via-amber-400 to-amber-600 text-stone-950 border-amber-100'
              }`}
            >
              {topTierLabel}
            </div>
          </div>
        )}
      </div>

      {/* Subtle unobtrusive skip hint at bottom */}
      <div className="absolute bottom-3 right-5 pointer-events-none text-[11px] text-stone-300/75 bg-black/45 border border-white/10 rounded-full px-3 py-1">
        点击任意处或按空格跳过
      </div>
    </div>
  );
};
