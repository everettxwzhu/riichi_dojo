import React, { useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import type { ScoreTimelinePoint } from '../types';

interface HanchanScoreChartProps {
  timeline: ScoreTimelinePoint[];
  names: string[];
  ranks: number[];
  pts?: number[];
  highlightSeat?: number;
  startScore?: number;
  returnScore?: number;
  title?: string;
  compact?: boolean;
}

const SEAT_COLORS = ['#fbbf24', '#38bdf8', '#f472b6', '#34d399'];

function fmtDelta(v: number): string {
  if (v > 0) return `+${v.toLocaleString()}`;
  if (v < 0) return v.toLocaleString();
  return '0';
}

export const HanchanScoreChart: React.FC<HanchanScoreChartProps> = ({
  timeline,
  names,
  ranks,
  pts,
  highlightSeat = 0,
  startScore = 25000,
  returnScore = 30000,
  title = '半庄点数推移曲线',
  compact = false,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const validPoints = useMemo(
    () => (timeline || []).filter((p) => Array.isArray(p.scores) && p.scores.length === 4),
    [timeline],
  );

  if (validPoints.length < 2) return null;

  const W = 660;
  const H = compact ? 186 : 216;
  const padL = 52;
  const padR = 26;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals: number[] = [startScore];
  for (const pt of validPoints) {
    for (const s of pt.scores) allVals.push(s);
  }
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  // Anchor grid ticks cleanly on startScore (25k for M-League/Tenhou/Majsoul, 30k for Saikouisen/JPML)
  const yMin = startScore + Math.floor((rawMin - startScore - 3000) / 5000) * 5000;
  const yMax = startScore + Math.ceil((rawMax - startScore + 3000) / 5000) * 5000;
  const ySpan = Math.max(10000, yMax - yMin);

  const stepVal = ySpan <= 30000 ? 5000 : ySpan <= 70000 ? 10000 : 20000;
  const firstOffset = Math.ceil((yMin - startScore) / stepVal) * stepVal;
  const gridTicks: number[] = [];
  for (let v = startScore + firstOffset; v <= yMax; v += stepVal) {
    gridTicks.push(v);
  }

  const n = validPoints.length;
  const xFor = (i: number) => padL + (n <= 1 ? 0 : (i / (n - 1)) * plotW);
  const yFor = (sc: number) => padT + ((yMax - sc) / ySpan) * plotH;

  const labelStep = n > 14 ? 3 : n > 9 ? 2 : 1;
  const activeIdx = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < n ? hoverIdx : null;
  const activePoint = activeIdx !== null ? validPoints[activeIdx] : null;
  const prevPoint = activeIdx !== null && activeIdx > 0 ? validPoints[activeIdx - 1] : null;

  const sortedSeats = [0, 1, 2, 3].sort((a, b) => (ranks[a] || 4) - (ranks[b] || 4));
  // Draw non-highlighted seats first so highlighted/1st-place curve renders cleanly on top
  const drawOrder = [0, 1, 2, 3].sort((a, b) => {
    const pa = a === highlightSeat ? 2 : ranks[a] === 1 ? 1 : 0;
    const pb = b === highlightSeat ? 2 : ranks[b] === 1 ? 1 : 0;
    return pa - pb;
  });

  return (
    <div className="rounded-xl bg-[#071310]/95 border border-amber-400/30 p-3 space-y-2">
      {/* Header + Interactive Kyoku Readout / Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="inline-flex items-center gap-1.5 font-bold text-amber-200">
          <TrendingUp className="w-3.5 h-3.5 text-amber-300" />
          <span>{title}</span>
          <span className="text-[10px] font-normal text-stone-400">
            （共 {Math.max(1, n - 1)} 局 · 悬停节点看逐局变动）
          </span>
        </div>
        {activePoint ? (
          <span className="text-[11px] font-bold text-amber-300 bg-amber-500/15 border border-amber-400/40 rounded px-2 py-0.5">
            {activePoint.full_label || activePoint.label}
            {activePoint.event === 'ryukyoku' && activeIdx! > 0 ? ' · 流局' : ''}
          </span>
        ) : (
          <span className="text-[10px] font-mono text-stone-400">
            虚线：原点 {startScore.toLocaleString()}
            {returnScore !== startScore ? ` · 返点 ${returnScore.toLocaleString()}` : ''}
          </span>
        )}
      </div>

      {/* Live 4-Seat Score Legend (updates dynamically when hovering any kyoku!) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
        {(activePoint
          ? [0, 1, 2, 3].sort((a, b) => activePoint.scores[b] - activePoint.scores[a])
          : sortedSeats
        ).map((s) => {
          const color = SEAT_COLORS[s];
          const sc = activePoint ? activePoint.scores[s] : validPoints[n - 1].scores[s];
          const delta = activePoint && prevPoint ? activePoint.scores[s] - prevPoint.scores[s] : null;
          const pt = pts?.[s];
          return (
            <div
              key={s}
              className={`rounded-lg px-2 py-1 border flex items-center justify-between gap-1 ${
                s === highlightSeat
                  ? 'bg-amber-500/12 border-amber-400/40'
                  : 'bg-black/35 border-white/10'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: color, boxShadow: `0 0 6px ${color}80` }}
                />
                <span className="font-semibold text-stone-100 truncate">
                  {!activePoint && <span className="text-stone-400 mr-0.5">{ranks[s]}.</span>}
                  {names[s] || `P${s + 1}`}
                </span>
              </div>
              <div className="font-mono text-right shrink-0">
                <div className="font-bold text-stone-100 leading-tight">{sc.toLocaleString()}</div>
                {delta !== null ? (
                  <div
                    className={`text-[9px] leading-tight ${
                      delta > 0 ? 'text-emerald-300' : delta < 0 ? 'text-red-400' : 'text-stone-500'
                    }`}
                  >
                    {fmtDelta(delta)}
                  </div>
                ) : pt !== undefined ? (
                  <div
                    className={`text-[9px] leading-tight font-bold ${
                      pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                    }`}
                  >
                    {pt >= 0 ? '+' : ''}
                    {pt.toFixed(1)} pt
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {/* M-League Broadcast SVG Polyline Chart */}
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto block select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal grid lines (anchored on startScore: 25k for M-League, 30k for Saikouisen/JPML) */}
          {gridTicks.map((v) => {
            const y = yFor(v);
            const isBase = v === startScore;
            const isZero = v === 0;
            return (
              <g key={v}>
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={y}
                  y2={y}
                  stroke={
                    isBase
                      ? 'rgba(251,191,36,0.52)'
                      : isZero
                        ? 'rgba(248,113,113,0.45)'
                        : 'rgba(255,255,255,0.08)'
                  }
                  strokeWidth={isBase || isZero ? 1.25 : 1}
                  strokeDasharray={isBase ? '5 3' : isZero ? '3 3' : undefined}
                />
                <text
                  x={padL - 7}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="9.5"
                  fontFamily="ui-monospace, SFMono-Regular, monospace"
                  fill={isBase ? '#fcd34d' : isZero ? '#fca5a5' : '#9ca3af'}
                  fontWeight={isBase ? 700 : 400}
                >
                  {v === 0 ? '0' : `${(v / 1000).toFixed(0)}k`}
                </text>
              </g>
            );
          })}

          {/* Show subtle 0-point line when negative scores appear and 0 isn't on a gridTick */}
          {yMin <= 0 && yMax >= 0 && !gridTicks.includes(0) && (
            <line
              x1={padL}
              x2={W - padR}
              y1={yFor(0)}
              y2={yFor(0)}
              stroke="rgba(248,113,113,0.45)"
              strokeWidth={1.1}
              strokeDasharray="3 3"
            />
          )}

          {/* Hover vertical crosshair */}
          {activeIdx !== null && (
            <line
              x1={xFor(activeIdx)}
              x2={xFor(activeIdx)}
              y1={padT}
              y2={H - padB}
              stroke="rgba(251,191,36,0.5)"
              strokeWidth={1.2}
              strokeDasharray="3 3"
            />
          )}

          {/* 4-Seat Score Curves */}
          {drawOrder.map((s) => {
            const color = SEAT_COLORS[s];
            const isHi = s === highlightSeat;
            const pathD = validPoints
              .map((pt, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yFor(pt.scores[s]).toFixed(1)}`)
              .join(' ');
            return (
              <g key={s}>
                {isHi && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke={color}
                    strokeOpacity={0.22}
                    strokeWidth={6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                <path
                  d={pathD}
                  fill="none"
                  stroke={color}
                  strokeWidth={isHi ? 2.8 : 2}
                  strokeOpacity={isHi ? 1 : 0.88}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {validPoints.map((pt, i) => {
                  const isHovered = activeIdx === i;
                  const r = isHovered ? (isHi ? 5 : 4.2) : i === n - 1 ? (isHi ? 4 : 3.2) : isHi ? 2.8 : 2.2;
                  return (
                    <circle
                      key={i}
                      cx={xFor(i)}
                      cy={yFor(pt.scores[s])}
                      r={r}
                      fill={color}
                      stroke="#071310"
                      strokeWidth={isHovered ? 1.5 : 1}
                    />
                  );
                })}
              </g>
            );
          })}

          {/* X-Axis Kyoku Labels */}
          {validPoints.map((pt, i) => {
            const show = i === 0 || i === n - 1 || i % labelStep === 0 || activeIdx === i;
            if (!show) return null;
            return (
              <text
                key={i}
                x={xFor(i)}
                y={H - 8}
                textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
                fontSize="9.5"
                fill={activeIdx === i ? '#fcd34d' : '#9ca3af'}
                fontWeight={activeIdx === i || i === n - 1 ? 700 : 400}
              >
                {pt.label}
              </text>
            );
          })}

          {/* Invisible Wide Hit Zones for Smooth Column Hover */}
          {validPoints.map((_, i) => {
            const x = xFor(i);
            const halfGap = n > 1 ? plotW / (n - 1) / 2 : plotW / 2;
            const rx = Math.max(padL, x - halfGap);
            const rw = Math.min(W - padR, x + halfGap) - rx;
            return (
              <rect
                key={i}
                x={rx}
                y={padT}
                width={Math.max(8, rw)}
                height={plotH + padB}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoverIdx(i)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
};
