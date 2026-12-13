import React, { useMemo, useState } from 'react';
import { CheckCircle2, HelpCircle, Sparkles, XCircle } from 'lucide-react';
import { WIND_ZH } from '../api';
import type { RoundSummary, SeatView, WinnerDetail } from '../types';
import { MeldStrip } from './MeldStrip';
import { TileSvg } from './TileSvg';

interface WinResultModalProps {
  roundSummary: RoundSummary;
  players: SeatView[];
  perspectiveSeat: number;
  scoreQuizEnabled: boolean;
  onNextRound?: () => void;
}

// Standard quick-pick score buttons for fast one-click reporting
const KO_RON_PRESETS = [1000, 1300, 1600, 2000, 2600, 3200, 3900, 5200, 6400, 8000, 12000, 16000, 24000, 32000];
const OYA_RON_PRESETS = [1500, 2000, 2400, 2900, 3900, 4800, 5800, 7700, 9600, 12000, 18000, 24000, 36000, 48000];
const OYA_TSUMO_PRESETS = [500, 700, 800, 1000, 1300, 1600, 2000, 2600, 3200, 4000, 6000, 8000, 12000, 16000];
const KO_TSUMO_PRESETS: [number, number][] = [
  [300, 500], [400, 700], [500, 1000], [700, 1300], [800, 1600],
  [1000, 2000], [1300, 2600], [1600, 3200], [2000, 4000], [3000, 6000],
  [4000, 8000], [6000, 12000], [8000, 16000],
];

interface QuizGrade {
  hanGuess: number;
  fuGuess: number | null;
  scoreGuessLabel: string;
  hanCorrect: boolean;
  fuCorrect: boolean | null;
  scoreCorrect: boolean;
  skipped: boolean;
}

function parseScoreGuess(raw: string, w: WinnerDetail): { ok: boolean; display: string } {
  const cleaned = raw.trim().replace(/点|ALL|all|全|每家/g, '').trim();
  if (!cleaned) return { ok: false, display: '未填' };

  // Handle "ko/oya" or "ko-oya" for non-dealer tsumo
  if (w.is_tsumo && !w.is_oya) {
    const parts = cleaned.split(/[/\-,\s]+/).map((s) => parseInt(s, 10)).filter((n) => !Number.isNaN(n));
    if (parts.length === 2) {
      const [a, b] = parts[0] <= parts[1] ? parts : [parts[1], parts[0]];
      const ok = a === w.tsumo_ko && b === w.tsumo_oya;
      return { ok, display: `${a}/${b}点` };
    }
    if (parts.length === 1) {
      const ok = parts[0] === w.base_points || parts[0] === w.points;
      return { ok, display: `${parts[0]}点` };
    }
    return { ok: false, display: raw };
  }

  // Dealer tsumo: user may enter per-player payment (e.g. 4000) OR total (e.g. 12000)
  if (w.is_tsumo && w.is_oya) {
    const n = parseInt(cleaned, 10);
    if (Number.isNaN(n)) return { ok: false, display: raw };
    const ok = n === w.tsumo_ko || n === w.base_points || n === w.points;
    return { ok, display: n === w.tsumo_ko ? `${n}点 ALL` : `${n}点` };
  }

  // Ron
  const n = parseInt(cleaned, 10);
  if (Number.isNaN(n)) return { ok: false, display: raw };
  const ok = n === w.base_points || n === w.points;
  return { ok, display: `${n}点` };
}

export const WinResultModal: React.FC<WinResultModalProps> = ({
  roundSummary,
  players,
  perspectiveSeat,
  scoreQuizEnabled,
  onNextRound,
}) => {
  const myWin = useMemo(
    () => roundSummary.winners.find((w) => w.seat === perspectiveSeat) || null,
    [roundSummary.winners, perspectiveSeat],
  );

  const shouldQuiz = Boolean(scoreQuizEnabled && myWin && myWin.han > 0);
  const [grade, setGrade] = useState<QuizGrade | null>(null);
  const [hanGuess, setHanGuess] = useState<number>(1);
  const [fuGuess, setFuGuess] = useState<number | null>(null);
  const [scoreInput, setScoreInput] = useState<string>('');

  const revealed = !shouldQuiz || grade !== null;

  const handleSubmitQuiz = (e: React.FormEvent) => {
    e.preventDefault();
    if (!myWin) return;
    const actualHan = myWin.yakuman ? 13 : myWin.han;
    const hanCorrect = myWin.yakuman ? hanGuess >= 13 : hanGuess === actualHan;
    const fuNeeded = !myWin.yakuman && myWin.han <= 4 && myWin.tier_label === '';
    const fuCorrect = fuGuess !== null && fuNeeded ? fuGuess === myWin.fu : null;
    const parsed = parseScoreGuess(scoreInput, myWin);

    setGrade({
      hanGuess,
      fuGuess,
      scoreGuessLabel: parsed.display,
      hanCorrect,
      fuCorrect,
      scoreCorrect: parsed.ok,
      skipped: false,
    });
  };

  const handleSkipQuiz = () => {
    setGrade({
      hanGuess: 0,
      fuGuess: null,
      scoreGuessLabel: '',
      hanCorrect: false,
      fuCorrect: null,
      scoreCorrect: false,
      skipped: true,
    });
  };

  return (
    <div className="absolute inset-0 z-40 bg-black/68 backdrop-blur-[2px] flex items-center justify-center p-4 win-modal-backdrop">
      <div className="w-full max-w-[700px] max-h-[92%] overflow-y-auto bg-[#0e1b17] border border-emerald-600/60 rounded-2xl shadow-2xl p-5 text-stone-100 win-modal-card">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
          <div className="flex items-center gap-2">
            {!revealed ? (
              <HelpCircle className="w-5 h-5 text-amber-400" />
            ) : (
              <Sparkles className="w-5 h-5 text-amber-400" />
            )}
            <h3 className="text-lg font-bold">
              {roundSummary.kyoku_label} ·{' '}
              {!revealed
                ? '你和牌了！试试自己报番数和点数'
                : roundSummary.kind === 'hora'
                  ? '和牌结算'
                  : roundSummary.reason || '流局结算'}
            </h3>
          </div>
          {!revealed && (
            <button
              type="button"
              onClick={handleSkipQuiz}
              className="text-xs text-stone-400 hover:text-stone-200 underline cursor-pointer"
            >
              跳过，直接看答案
            </button>
          )}
        </div>

        {/* === PHASE 1: SELF-SCORING QUIZ (when YOU win) === */}
        {!revealed && myWin ? (
          <form onSubmit={handleSubmitQuiz} className="space-y-4">
            {/* Show all public/table clues needed to calculate hand score */}
            <div className="bg-black/35 rounded-xl p-4 border border-amber-500/35 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-emerald-900/70 border border-emerald-500/40 text-emerald-200 font-semibold">
                    场风：{WIND_ZH[myWin.round_wind] || myWin.round_wind}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-900/70 border border-emerald-500/40 text-emerald-200 font-semibold">
                    自风：{WIND_ZH[myWin.seat_wind] || myWin.seat_wind}（{myWin.is_oya ? '庄家' : '闲家'}）
                  </span>
                  <span className="px-2 py-0.5 rounded bg-red-600/30 border border-red-400/50 text-red-200 font-bold">
                    {myWin.is_tsumo ? '自摸' : '荣和'}
                  </span>
                  {myWin.is_riichi && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/25 border border-amber-400/50 text-amber-200 font-bold">
                      立直
                    </span>
                  )}
                </div>

                {/* Dora & Ura Dora indicators */}
                <div className="flex items-center gap-3">
                  {myWin.dora_indicators.length > 0 && (
                    <div className="flex items-center gap-1">
                      <span className="text-stone-400">宝牌指示</span>
                      {myWin.dora_indicators.map((d, i) => (
                        <TileSvg key={i} pai={d} size="xs" />
                      ))}
                    </div>
                  )}
                  {myWin.ura_dora_indicators.length > 0 && (
                    <div className="flex items-center gap-1">
                      <span className="text-amber-300">里宝指示</span>
                      {myWin.ura_dora_indicators.map((u, i) => (
                        <TileSvg key={i} pai={u} size="xs" />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Your Winning Hand */}
              <div className="flex flex-wrap items-end gap-3 pt-1">
                <div className="flex items-end gap-[2px]">
                  {myWin.hand.map((p, i) => (
                    <TileSvg key={i} pai={p} size="md" />
                  ))}
                  {myWin.winning_tile && (
                    <div className="ml-2.5">
                      <TileSvg pai={myWin.winning_tile} size="md" highlight="riichi" />
                    </div>
                  )}
                </div>
                <MeldStrip
                  melds={myWin.melds}
                  ownerSeat={myWin.seat}
                  tileSize="sm"
                  playerNames={players.map((p) => p.name)}
                />
              </div>
            </div>

            {/* Quiz Input 1: 番数 */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-stone-300">1. 选择番数（含宝牌 / 赤宝 / 里宝）</div>
              <div className="flex flex-wrap gap-1.5">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHanGuess(h)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                      hanGuess === h
                        ? 'bg-emerald-600 border-emerald-300 text-white shadow'
                        : 'bg-black/35 border-white/10 text-stone-300 hover:bg-white/10'
                    }`}
                  >
                    {h === 13 ? '13番 / 役满' : `${h}番`}
                  </button>
                ))}
              </div>
            </div>

            {/* Quiz Input 2: 符数 (Optional, auto-dimmed for >= 5 han) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-300">2. 符数（选填）</span>
                {hanGuess >= 5 && <span className="text-[11px] text-emerald-300">5 番及以上满贯起，无需算符</span>}
              </div>
              <div className={`flex flex-wrap gap-1.5 ${hanGuess >= 5 ? 'opacity-40 pointer-events-none' : ''}`}>
                {[20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110].map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFuGuess((prev) => (prev === f ? null : f))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border cursor-pointer ${
                      fuGuess === f
                        ? 'bg-sky-600 border-sky-300 text-white'
                        : 'bg-black/35 border-white/10 text-stone-300 hover:bg-white/10'
                    }`}
                  >
                    {f}符
                  </button>
                ))}
              </div>
            </div>

            {/* Quiz Input 3: 点数 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-300">
                  3. 报点数（不含本场与供托）—{' '}
                  {myWin.is_tsumo
                    ? myWin.is_oya
                      ? '庄家自摸：填每家支付（如 4000）'
                      : '闲家自摸：填 闲/庄（如 2000/4000）'
                    : `${myWin.is_oya ? '庄家' : '闲家'}荣和：填点数（如 ${myWin.is_oya ? '12000' : '8000'}）`}
                </span>
              </div>

              <input
                type="text"
                value={scoreInput}
                onChange={(e) => setScoreInput(e.target.value)}
                placeholder={
                  myWin.is_tsumo
                    ? myWin.is_oya
                      ? '输入如 2000 或点下方快捷点数'
                      : '输入如 1000/2000 或点下方快捷点数'
                    : '输入如 3900 / 8000 或点下方快捷点数'
                }
                className="w-full bg-black/45 border border-emerald-500/45 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-emerald-300"
              />

              {/* Quick score pills */}
              <div className="flex flex-wrap gap-1.5">
                {myWin.is_tsumo && !myWin.is_oya
                  ? KO_TSUMO_PRESETS.map(([ko, oya]) => {
                      const val = `${ko}/${oya}`;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setScoreInput(val)}
                          className={`px-2 py-1 rounded text-[11px] font-mono border cursor-pointer ${
                            scoreInput === val
                              ? 'bg-amber-600 border-amber-300 text-white font-bold'
                              : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/10'
                          }`}
                        >
                          {val}
                        </button>
                      );
                    })
                  : myWin.is_tsumo && myWin.is_oya
                    ? OYA_TSUMO_PRESETS.map((n) => {
                        const val = `${n}`;
                        return (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setScoreInput(val)}
                            className={`px-2 py-1 rounded text-[11px] font-mono border cursor-pointer ${
                              scoreInput === val
                                ? 'bg-amber-600 border-amber-300 text-white font-bold'
                                : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/10'
                            }`}
                          >
                            {n} ALL
                          </button>
                        );
                      })
                    : (myWin.is_oya ? OYA_RON_PRESETS : KO_RON_PRESETS).map((n) => {
                        const val = `${n}`;
                        return (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setScoreInput(val)}
                            className={`px-2 py-1 rounded text-[11px] font-mono border cursor-pointer ${
                              scoreInput === val
                                ? 'bg-amber-600 border-amber-300 text-white font-bold'
                                : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/10'
                            }`}
                          >
                            {n}
                          </button>
                        );
                      })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={handleSkipQuiz}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
              >
                直接看答案
              </button>
              <button
                type="submit"
                className="px-6 py-2 rounded-lg text-sm font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg cursor-pointer"
              >
                确认报点并核对
              </button>
            </div>
          </form>
        ) : (
          /* === PHASE 2: REVEALED SETTLEMENT (with Quiz Feedback if answered!) === */
          <div className="space-y-4">
            {/* Self-scoring Quiz Result Banner */}
            {grade && !grade.skipped && myWin && (
              <div
                className={`rounded-xl p-3.5 border flex flex-wrap items-center justify-between gap-2 ${
                  grade.hanCorrect && grade.scoreCorrect
                    ? 'bg-emerald-950/60 border-emerald-400/60'
                    : 'bg-amber-950/50 border-amber-400/50'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-bold">
                  {grade.hanCorrect && grade.scoreCorrect ? (
                    <>
                      <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                      <span className="text-emerald-200">报点完全正确！算点很稳！</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-5 h-5 text-amber-400" />
                      <span className="text-amber-200">核对结果如下：</span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      grade.hanCorrect
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-red-500/20 border-red-400/50 text-red-200'
                    }`}
                  >
                    番数：你报 {grade.hanGuess === 13 ? '役满' : `${grade.hanGuess}番`}{' '}
                    {grade.hanCorrect ? '✓' : `（实为 ${myWin.yakuman ? '役满' : `${myWin.han}番`}）`}
                  </span>

                  {grade.fuCorrect !== null && (
                    <span
                      className={`px-2 py-0.5 rounded border ${
                        grade.fuCorrect
                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                          : 'bg-red-500/20 border-red-400/50 text-red-200'
                      }`}
                    >
                      符数：你报 {grade.fuGuess}符 {grade.fuCorrect ? '✓' : `（实为 ${myWin.fu}符）`}
                    </span>
                  )}

                  <span
                    className={`px-2 py-0.5 rounded border ${
                      grade.scoreCorrect
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-red-500/20 border-red-400/50 text-red-200'
                    }`}
                  >
                    点数：你报 {grade.scoreGuessLabel}{' '}
                    {grade.scoreCorrect ? '✓' : `（实为 ${myWin.score_text || `${myWin.base_points}点`}）`}
                  </span>
                </div>
              </div>
            )}

            {/* Winners Breakdown — Authentic Tenhou Yaku Ledger + Big Han/Fu/Score Banner */}
            {roundSummary.winners.length > 0 ? (
              <div className="space-y-4">
                {roundSummary.winners.map((w, idx) => (
                  <div key={idx} className="bg-[#081512] rounded-xl p-4 border border-emerald-700/50 space-y-3.5 shadow-inner">
                    {/* Top Winner Identity + Dora Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-emerald-800/80 text-emerald-100 text-xs font-bold">
                          {WIND_ZH[w.seat_wind] || ''} · {w.is_oya ? '庄家' : '闲家'}
                        </span>
                        <span className="font-black text-amber-200 text-lg">{w.name}</span>
                        <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-600/35 border border-red-400/60 text-red-100 font-bold">
                          {w.is_tsumo ? '自摸和牌' : `荣和 · 放铳：${players[w.from_seat]?.name || ''}`}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-stone-300">
                        {w.dora_indicators.length > 0 && (
                          <div className="flex items-center gap-1">
                            <span className="text-stone-400">宝牌</span>
                            {w.dora_indicators.map((d, i) => (
                              <TileSvg key={i} pai={d} size="xs" />
                            ))}
                          </div>
                        )}
                        {w.ura_dora_indicators.length > 0 && (
                          <div className="flex items-center gap-1">
                            <span className="text-amber-300">里宝</span>
                            {w.ura_dora_indicators.map((u, i) => (
                              <TileSvg key={i} pai={u} size="xs" />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Winning Hand + Melds */}
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="flex items-end gap-[2px]">
                        {w.hand.map((p, i) => (
                          <TileSvg key={i} pai={p} size="md" />
                        ))}
                        {w.winning_tile && (
                          <div className="ml-3">
                            <TileSvg pai={w.winning_tile} size="md" highlight="riichi" />
                          </div>
                        )}
                      </div>
                      <MeldStrip
                        melds={w.melds}
                        ownerSeat={w.seat}
                        tileSize="sm"
                        playerNames={players.map((p) => p.name)}
                      />
                    </div>

                    {/* Tenhou Two-Column Yaku-by-Yaku Ledger */}
                    {w.yaku.length > 0 && (
                      <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 bg-black/35 rounded-lg px-4 py-3 border border-white/10">
                        {w.yaku.map((y, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between text-sm border-b border-white/5 pb-1"
                          >
                            <span className={y.is_dora ? 'text-amber-200/90 font-medium' : 'text-stone-100 font-semibold'}>
                              {y.name}
                            </span>
                            <span className="font-mono font-bold text-emerald-300">
                              {y.han && y.han >= 13
                                ? y.han >= 26
                                  ? '双倍役满'
                                  : '役满'
                                : y.han
                                  ? `${y.han}番`
                                  : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Optional Local Yaku (古役) Display Strip — informational only, NOT counted in score */}
                    {w.local_yaku && w.local_yaku.length > 0 && (
                      <div className="rounded-lg bg-gradient-to-r from-violet-950/65 via-fuchsia-950/40 to-amber-950/35 border border-violet-400/45 px-3.5 py-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-bold text-violet-200">
                            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                            达成古役彩蛋
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-black/35 border border-violet-300/30 text-violet-200/80">
                            仅展示 · 不参与计番算点
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {w.local_yaku.map((ly) => (
                            <div
                              key={ly.id}
                              title={ly.description}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs ${
                                ly.is_yakuman
                                  ? 'bg-amber-500/20 border-amber-300/60 text-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.2)]'
                                  : 'bg-violet-500/20 border-violet-300/50 text-violet-100'
                              }`}
                            >
                              <span className="font-black">{ly.name}</span>
                              {ly.han_label && (
                                <span
                                  className={`text-[10px] font-mono px-1.5 py-0.2 rounded ${
                                    ly.is_yakuman
                                      ? 'bg-amber-400/25 text-amber-200 font-bold'
                                      : 'bg-violet-400/25 text-violet-200'
                                  }`}
                                >
                                  {ly.han_label}
                                </span>
                              )}
                              {ly.description && (
                                <span className="text-[10px] text-stone-300/85 hidden sm:inline">
                                  · {ly.description}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Bold Tenhou Han / Fu / Tier / Points Total Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-emerald-950/80 via-[#0e2720] to-amber-950/50 border border-amber-500/40 rounded-xl px-4 py-3">
                      <div className="flex items-center gap-3">
                        {(w.han > 0 || w.yakuman) && (
                          <div className="text-xl font-black text-emerald-200 font-mono tracking-wide">
                            {w.yakuman ? '役满' : `${w.han}番 ${w.fu}符`}
                          </div>
                        )}
                        {w.tier_label && (
                          <span className="px-3 py-0.5 rounded-md bg-amber-500 text-stone-950 font-black text-sm tracking-widest shadow">
                            {w.tier_label}
                          </span>
                        )}
                      </div>

                      <div className="text-right">
                        <div className="text-2xl font-black text-amber-300 font-mono tracking-tight">
                          {w.score_text || `${w.points}点`}
                        </div>
                        {idx === 0 && (w.honba > 0 || w.riichi_sticks > 0) && (
                          <div className="text-[11px] text-stone-300 font-mono mt-0.5">
                            基本 {w.base_points}
                            {w.honba > 0 ? ` + 本场 ${w.honba * 300}` : ''}
                            {w.riichi_sticks > 0 ? ` + 供托 ${w.riichi_sticks * 1000}` : ''}
                            {' = '}
                            <span className="text-emerald-300 font-bold">+{w.points}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-black/30 rounded-xl p-3 border border-white/10 text-sm text-stone-300">
                听牌玩家：
                {roundSummary.tenpai_seats.length > 0
                  ? roundSummary.tenpai_seats.map((s) => players[s]?.name).join('、')
                  : '全员未听牌'}
              </div>
            )}

            {/* Clean Tenhou 4-Seat Score Breakdown (shows each event: +6000 / -1000 / +1000) */}
            <div className="bg-[#081512] rounded-xl p-3.5 border border-white/10 space-y-2">
              <div className="flex items-center justify-between text-xs text-stone-400 px-1">
                <span className="font-semibold text-stone-200">点数结算</span>
                <span className="font-mono">
                  {(roundSummary.honba ?? 0) > 0 ? `${roundSummary.honba}本场` : ''}
                  {(roundSummary.kyotaku_total ?? 0) > 0
                    ? `${(roundSummary.honba ?? 0) > 0 ? ' · ' : ''}供托 ${roundSummary.kyotaku_total}`
                    : ''}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {players.map((p, idx) => {
                  const startScore = roundSummary.start_scores?.[idx] ?? (p.score - (roundSummary.deltas[idx] ?? 0));
                  const riichiPaid = roundSummary.riichi_spent?.[idx] ?? 0;
                  const winDelta = roundSummary.deltas[idx] ?? 0;
                  const kyotakuTotal = roundSummary.kyotaku_total ?? 0;
                  const honba = roundSummary.honba ?? 0;
                  const primaryWinner = roundSummary.kind === 'hora' ? roundSummary.winners[0] : undefined;
                  const isPrimaryWinner = Boolean(primaryWinner && primaryWinner.seat === idx);
                  const kyotakuGain = isPrimaryWinner ? kyotakuTotal : 0;
                  let honbaDelta = roundSummary.honba_deltas?.[idx];
                  if (honbaDelta === undefined) {
                    honbaDelta = 0;
                    if (primaryWinner && honba > 0) {
                      if (primaryWinner.is_tsumo) {
                        honbaDelta = idx === primaryWinner.seat ? honba * 300 : -honba * 100;
                      } else if (idx === primaryWinner.seat) {
                        honbaDelta = honba * 300;
                      } else if (idx === primaryWinner.from_seat) {
                        honbaDelta = -honba * 300;
                      }
                    }
                  }
                  const handDelta = winDelta - kyotakuGain - honbaDelta;
                  const after = roundSummary.scores_after[idx] ?? p.score;
                  const net = roundSummary.net_deltas?.[idx] ?? (after - startScore);
                  const isWinner = roundSummary.winners.some((w) => w.seat === idx);
                  const isLoser = roundSummary.winners.some((w) => !w.is_tsumo && w.from_seat === idx);
                  const hasAnyChange = handDelta !== 0 || honbaDelta !== 0 || riichiPaid > 0 || kyotakuGain > 0;

                  return (
                    <div
                      key={idx}
                      className={`rounded-lg px-3 py-2.5 border flex items-center justify-between gap-2 ${
                        isWinner
                          ? 'bg-emerald-950/55 border-emerald-400/60'
                          : isLoser
                            ? 'bg-red-950/45 border-red-500/50'
                            : net < 0
                              ? 'bg-red-950/20 border-red-500/25'
                              : 'bg-black/30 border-white/10'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-emerald-300">{WIND_ZH[p.wind]}</span>
                          <span className="text-xs font-bold text-stone-100 truncate">{p.name}</span>
                          {isLoser && (
                            <span className="text-[10px] px-1.5 rounded bg-red-500/25 text-red-200 border border-red-400/50 font-bold">
                              放铳
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono font-bold mt-1 flex flex-wrap items-center gap-1.5">
                          {handDelta !== 0 && (
                            <span
                              className={handDelta > 0 ? 'text-emerald-300' : 'text-red-400'}
                              title={roundSummary.kind === 'hora' ? '和牌收支' : '流局收支'}
                            >
                              {handDelta > 0 ? `+${handDelta}` : handDelta}
                            </span>
                          )}
                          {honbaDelta !== 0 && (
                            <span
                              className={honbaDelta > 0 ? 'text-teal-300' : 'text-orange-300'}
                              title={`${honba}本场${honbaDelta > 0 ? '收益' : '支付'}`}
                            >
                              {honbaDelta > 0 ? `+${honbaDelta}` : honbaDelta}
                            </span>
                          )}
                          {riichiPaid > 0 && (
                            <span className="text-amber-300" title="立直棒">
                              -{riichiPaid}
                            </span>
                          )}
                          {kyotakuGain > 0 && (
                            <span className="text-sky-300" title="收取供托">
                              +{kyotakuGain}
                            </span>
                          )}
                          {!hasAnyChange && <span className="text-stone-500 font-normal">±0</span>}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono text-base text-white font-black leading-tight">
                          {after.toLocaleString()}
                        </div>
                        <div className="font-mono text-[10px] text-stone-400 mt-0.5">
                          原 {startScore.toLocaleString()}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Virtual Parlor Shugi (祝仪) Instant Settlement Strip */}
            {roundSummary.shugi_summary && roundSummary.shugi_summary.details.length > 0 && (
              <div className="rounded-xl bg-gradient-to-r from-amber-950/65 via-[#181508]/90 to-emerald-950/50 border border-amber-400/50 px-3.5 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-black text-amber-200 inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    本局祝仪结算（每枚 ¥{roundSummary.shugi_summary.shugi_value} · 纯虚拟）
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {roundSummary.shugi_summary.details.map((d, i) => (
                      <span
                        key={i}
                        className="text-[11px] px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/45 text-amber-100 font-semibold"
                      >
                        {d.name}：{d.tags.join(' + ')}
                        {d.is_tsumo ? '（自摸三家各给）' : '（放铳单付）'}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-xs font-mono">
                  {players.map((p, idx) => {
                    const chips = roundSummary.shugi_summary?.chip_deltas[idx] ?? 0;
                    const yen = roundSummary.shugi_summary?.money_deltas[idx] ?? 0;
                    return (
                      <div
                        key={idx}
                        className={`rounded-lg px-2.5 py-1.5 border flex items-center justify-between gap-1 ${
                          chips > 0
                            ? 'bg-amber-500/20 border-amber-400/50'
                            : chips < 0
                              ? 'bg-red-950/35 border-red-500/30'
                              : 'bg-black/30 border-white/10 opacity-60'
                        }`}
                      >
                        <span className="text-[11px] text-stone-200 truncate font-sans">{p.name}</span>
                        <span
                          className={`font-bold shrink-0 ${
                            chips > 0 ? 'text-amber-300' : chips < 0 ? 'text-orange-300' : 'text-stone-500'
                          }`}
                        >
                          {chips === 0
                            ? '0'
                            : `${chips > 0 ? '+' : ''}${chips}枚 (${yen > 0 ? '+' : '-'}¥${Math.abs(yen)})`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-1">
              {onNextRound && (
                <button
                  type="button"
                  onClick={onNextRound}
                  className="px-6 py-2 rounded-lg font-bold text-sm bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg cursor-pointer"
                >
                  继续下一局
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
