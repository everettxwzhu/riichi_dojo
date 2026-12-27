import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api, WIND_ZH } from '../api';
import type { MistakeAnswerGrade, MistakeCard, MistakeDeckResponse, RdmpPacket } from '../types';
import { MeldStrip } from './MeldStrip';
import { TileSvg } from './TileSvg';

interface MistakeDeckTabProps {
  onOpenLlm: (pkt: RdmpPacket) => void;
  onStatsChange?: (dueCount: number, totalCount: number) => void;
}

const SEAT_REL = ['自家', '下家', '对家', '上家'];
const CATEGORY_KEYS = ['all', 'defense', 'call', 'riichi', 'all_last', 'efficiency'] as const;
const CATEGORY_LABEL: Record<string, string> = {
  all: '全部错题',
  defense: '对立直防守',
  call: '副露判断',
  riichi: '立直判断',
  all_last: '终局顺位',
  efficiency: '牌效打点',
};

const SEVERITY_STYLE = {
  good: { label: '已掌握这一手！', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50' },
  inaccuracy: { label: '微差可接受', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/50' },
  mistake: { label: '仍是疑问手', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/50' },
  blunder: { label: '仍踩恶手坑', cls: 'bg-red-500/25 text-red-300 border-red-400/50' },
};

export const MistakeDeckTab: React.FC<MistakeDeckTabProps> = ({ onOpenLlm, onStatsChange }) => {
  const [deck, setDeck] = useState<MistakeDeckResponse | null>(null);
  const [category, setCategory] = useState<string>('all');
  const [onlyDue, setOnlyDue] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [grade, setGrade] = useState<MistakeAnswerGrade | null>(null);

  const loadDeck = useCallback(
    async (cat = category, dueFlag = onlyDue, keepSelected = false) => {
      setLoading(true);
      try {
        const res = await api.getMistakes({
          category: cat,
          only_due: dueFlag,
          include_mastered: !dueFlag,
        });
        setDeck(res);
        onStatsChange?.(res.stats.due, res.stats.total);
        if (!keepSelected) {
          setGrade(null);
          setActiveCardId(res.cards[0]?.card_id || null);
        } else if (activeCardId && !res.cards.some((c) => c.card_id === activeCardId)) {
          setActiveCardId(res.cards[0]?.card_id || null);
        }
      } finally {
        setLoading(false);
      }
    },
    [category, onlyDue, activeCardId, onStatsChange],
  );

  useEffect(() => {
    loadDeck(category, onlyDue, false);
  }, [category, onlyDue]);

  const cards = deck?.cards || [];
  const activeCard: MistakeCard | null =
    cards.find((c) => c.card_id === activeCardId) || cards[0] || null;

  const actorPlayer = activeCard
    ? activeCard.snapshot.players.find((p) => p.seat === activeCard.snapshot.actor_seat) ||
      activeCard.snapshot.players[0]
    : null;

  const isCallCard = Boolean(
    activeCard &&
      (activeCard.snapshot.call_context ||
        activeCard.options.some((o) => ['chi', 'pon', 'daiminkan', 'none'].includes(o.type))),
  );

  const handleAnswer = async (actionKey: string) => {
    if (!activeCard || grade) return;
    const res = await api.answerMistake(activeCard.card_id, actionKey);
    setGrade(res);
    // Refresh counters in background while keeping current card open for review
    const updated = await api.getMistakes({
      category,
      only_due: onlyDue,
      include_mastered: !onlyDue,
    });
    setDeck(updated);
    onStatsChange?.(updated.stats.due, updated.stats.total);
  };

  const handleNextCard = () => {
    if (!cards.length) {
      setGrade(null);
      setActiveCardId(null);
      return;
    }
    const idx = cards.findIndex((c) => c.card_id === activeCard?.card_id);
    const nxt = cards[(idx + 1) % cards.length];
    setGrade(null);
    setActiveCardId(nxt?.card_id || null);
  };

  const handleDelete = async (cid: string) => {
    await api.deleteMistake(cid);
    setGrade(null);
    await loadDeck(category, onlyDue, false);
  };

  const handleReset = async (cid: string) => {
    await api.resetMistake(cid);
    setGrade(null);
    await loadDeck(category, onlyDue, true);
  };

  return (
    <div className="space-y-4">
      {/* Top Stats & Category Filter Bar */}
      <div className="bg-[#0d1c18]/90 border border-white/10 rounded-xl p-3.5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-bold text-sm text-white">
              <BookOpen className="w-4 h-4 text-amber-400" />
              个人恶手错题本（间隔重复）
            </span>
            {deck && (
              <div className="flex items-center gap-2 text-[11px]">
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 font-bold">
                  待复习 {deck.stats.due}
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 font-bold">
                  已掌握 {deck.stats.mastered}
                </span>
                <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-stone-300">
                  共 {deck.stats.total} 题
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 text-stone-300 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyDue}
                onChange={(e) => setOnlyDue(e.target.checked)}
                className="accent-amber-500 cursor-pointer"
              />
              仅看待复习
            </label>
            <button
              type="button"
              onClick={() => loadDeck(category, onlyDue, false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap gap-1.5">
          {CATEGORY_KEYS.map((cat) => {
            const cnt =
              cat === 'all' ? deck?.stats.total || 0 : deck?.stats.by_category[cat]?.total || 0;
            const dueCnt =
              cat === 'all' ? deck?.stats.due || 0 : deck?.stats.by_category[cat]?.due || 0;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                  category === cat
                    ? 'bg-emerald-600 border-emerald-400 text-white font-bold'
                    : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                }`}
              >
                {CATEGORY_LABEL[cat]} ({cnt}
                {dueCnt > 0 ? ` · 待${dueCnt}` : ''})
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty State */}
      {!activeCard ? (
        <div className="bg-[#0b231b]/90 border border-emerald-800/50 rounded-2xl p-10 text-center space-y-2.5">
          <BookOpen className="w-8 h-8 text-emerald-400/50 mx-auto" />
          <div className="text-sm font-bold text-stone-200">
            {onlyDue ? '当前分类下没有到期待复习的错题！' : '错题本还是空的'}
          </div>
          <p className="text-xs text-stone-400 max-w-md mx-auto leading-relaxed">
            错题本仅支持手动收录：在「牌谱复盘」查看任意手决策时点击「收入错题本」，或在「实战何切」作答后点击「收入错题本」，即可收藏到这里进行间隔重复复习。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 4 cols: Mistake Queue */}
          <div className="lg:col-span-4 bg-[#0b1d17]/95 border border-white/10 rounded-2xl p-3 space-y-2 max-h-[680px] overflow-y-auto">
            <div className="text-[11px] font-bold text-stone-400 px-1">
              错题列表（共 {cards.length} 题 · 点击切换）
            </div>
            {cards.map((c) => {
              const selected = c.card_id === activeCard.card_id;
              return (
                <button
                  key={c.card_id}
                  type="button"
                  onClick={() => {
                    setActiveCardId(c.card_id);
                    setGrade(null);
                  }}
                  className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1 ${
                    selected
                      ? 'bg-emerald-900/45 border-emerald-400/70'
                      : 'bg-black/25 border-white/5 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="font-bold text-stone-100 truncate">{c.source_label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded border text-[10px] shrink-0 ${
                        c.mastered
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : c.severity === 'blunder'
                            ? 'bg-red-500/25 text-red-300 border-red-500/50'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      }`}
                    >
                      {c.mastered ? '已掌握' : c.severity === 'blunder' ? '恶手' : '疑问手'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-stone-400">
                    <span>
                      {CATEGORY_LABEL[c.category] || c.category} · 失误 Δ{c.ev_diff}
                    </span>
                    <span className="font-mono">
                      熟练度 {c.box}/4
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right 8 cols: Interactive Re-test Arena */}
          <div className="lg:col-span-8 bg-[#0b231b]/95 border border-emerald-700/60 rounded-2xl p-5 space-y-4 shadow-2xl">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/45 text-amber-200 font-bold">
                  {CATEGORY_LABEL[activeCard.category] || activeCard.category}
                </span>
                <span className="px-2.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/40 font-bold text-stone-100">
                  {activeCard.snapshot.kyoku_label} 第 {activeCard.snapshot.turn_in_kyoku} 巡
                </span>
                <span className="text-stone-400">
                  余 {activeCard.snapshot.remaining_tiles} 枚 · 场供 {activeCard.snapshot.riichi_sticks * 1000}
                </span>
              </div>

              <div className="flex items-center gap-1.5 text-xs">
                {activeCard.mastered && (
                  <button
                    type="button"
                    onClick={() => handleReset(activeCard.card_id)}
                    title="重置为待复习"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    重练
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(activeCard.card_id)}
                  title="移出错题本"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 hover:bg-red-950/70 border border-white/10 text-stone-400 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  移除
                </button>
              </div>
            </div>

            {/* Dora bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-stone-400">
                来源：{activeCard.source_label} · 判卷引擎：{activeCard.engine_name}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-stone-400">宝牌指示：</span>
                {activeCard.snapshot.dora_indicators.map((ind, i) => (
                  <TileSvg key={i} pai={ind} size="xs" />
                ))}
              </div>
            </div>

            {/* 4-seat Context */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {[0, 1, 2, 3].map((rel) => {
                const seat = (activeCard.snapshot.actor_seat + rel) % 4;
                const p = activeCard.snapshot.players.find((x) => x.seat === seat);
                if (!p) return null;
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
                          <span className="text-[10px] px-1 rounded bg-amber-500/20 text-amber-300 border border-amber-400/40">
                            庄
                          </span>
                        )}
                        {p.is_riichi && (
                          <span className="text-[10px] px-1 rounded bg-red-500/30 text-red-200 border border-red-400/60 font-bold">
                            立直中
                          </span>
                        )}
                      </div>
                      <span className="font-mono font-bold text-amber-200">
                        {p.score.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-0.5 min-h-[24px]">
                      {p.discards.length > 0 ? (
                        p.discards.map((d, di) => (
                          <div
                            key={di}
                            className={`${d.is_riichi ? 'ring-1 ring-red-400 rounded' : ''} ${d.tsumogiri ? 'opacity-75' : ''}`}
                          >
                            <TileSvg pai={d.pai} size="xs" />
                          </div>
                        ))
                      ) : (
                        <span className="text-[11px] text-stone-500">暂无弃牌</span>
                      )}
                    </div>
                    {p.melds.length > 0 && (
                      <div className="flex items-end gap-2 pt-0.5">
                        <span className="text-[10px] text-stone-400">副露：</span>
                        <MeldStrip
                          melds={p.melds}
                          ownerSeat={p.seat}
                          tileSize="xs"
                          playerNames={activeCard.snapshot.players.map((pl) => pl.name)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Call Trigger Banner (if this mistake was a Chi/Pon/Kan vs Pass decision!) */}
            {activeCard.snapshot.call_context && (
              <div className="bg-amber-950/45 border border-amber-400/55 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-amber-100">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    <b>{activeCard.snapshot.call_context.rel_label}</b> 刚刚打出{' '}
                    <b className="text-amber-200">{activeCard.snapshot.call_context.pai_zh}</b> — 请重新决定是否鸣牌：
                  </span>
                </div>
                <TileSvg pai={activeCard.snapshot.call_context.pai} size="md" highlight="riichi" />
              </div>
            )}

            {/* Player Hand & Action Choices */}
            {actorPlayer && (
              <div className="bg-black/30 border border-white/10 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-stone-300 font-semibold">
                    {isCallCard
                      ? '你的手牌（点击右侧鸣牌 / 过按钮重新作答）：'
                      : '你的手牌（点击下方手牌或立直按钮重新作答）：'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeCard.options
                      .filter((o) => o.type !== 'dahai')
                      .map((o) => {
                        const isBest = grade?.best_action_key === o.action_key;
                        return (
                          <button
                            key={o.action_key}
                            type="button"
                            disabled={Boolean(grade)}
                            onClick={() => handleAnswer(o.action_key)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-60 ${
                              isBest
                                ? 'bg-emerald-500 text-stone-950 ring-2 ring-emerald-200'
                                : o.type === 'none'
                                  ? 'bg-stone-700 hover:bg-stone-600 text-stone-100'
                                  : 'bg-amber-500 hover:bg-amber-400 text-stone-950'
                            }`}
                          >
                            {o.label}
                          </button>
                        );
                      })}
                  </div>
                </div>

                <div className="flex flex-wrap items-end justify-center gap-1 pt-2">
                  {actorPlayer.hand.map((t) => {
                    const key = `dahai:${t.pai}`;
                    const isBest = grade?.best_action_key === key;
                    const isMine = grade?.actual_action_key === key;
                    const clickable = !isCallCard && !grade;
                    return (
                      <button
                        key={t.tid}
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && handleAnswer(key)}
                        className={`transition-transform rounded-md ${
                          clickable ? 'hover:-translate-y-2.5 cursor-pointer' : 'cursor-default'
                        } ${isBest ? 'ring-2 ring-emerald-400 -translate-y-2' : isMine ? 'ring-2 ring-amber-400' : ''}`}
                      >
                        <TileSvg pai={t.pai} size="lg" />
                      </button>
                    );
                  })}
                  {actorPlayer.drawn_tile && (
                    <button
                      type="button"
                      disabled={isCallCard || Boolean(grade)}
                      onClick={() => !isCallCard && !grade && handleAnswer(`dahai:${actorPlayer.drawn_tile!.pai}`)}
                      className={`ml-3 transition-transform rounded-md ${
                        !isCallCard && !grade ? 'hover:-translate-y-2.5 cursor-pointer' : 'cursor-default'
                      } ${
                        grade?.best_action_key === `dahai:${actorPlayer.drawn_tile.pai}`
                          ? 'ring-2 ring-emerald-400 -translate-y-2'
                          : grade?.actual_action_key === `dahai:${actorPlayer.drawn_tile.pai}`
                            ? 'ring-2 ring-amber-400'
                            : ''
                      }`}
                    >
                      <TileSvg pai={actorPlayer.drawn_tile.pai} size="lg" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Answer Feedback */}
            {grade && (
              <div className="bg-[#11201c] border border-emerald-500/45 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`px-2.5 py-1 rounded-lg font-bold border ${SEVERITY_STYLE[grade.severity].cls}`}>
                      {SEVERITY_STYLE[grade.severity].label}
                    </span>
                    <span className="text-stone-200">
                      本次选 <b>{grade.actual_label}</b> · 原错选{' '}
                      <span className="text-red-300 line-through">{grade.original_mistake_label}</span> · AI 首选{' '}
                      <b className="text-emerald-300">{grade.best_label}</b>
                    </span>
                    {grade.mastered && (
                      <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已标记掌握！
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenLlm(grade.rdmp)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-stone-950 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      AI 教练直连解读
                    </button>
                    <button
                      type="button"
                      onClick={handleNextCard}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      下一错题
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {grade.candidates.map((c, idx) => (
                    <div
                      key={idx}
                      className={`rounded-lg px-3 py-2 border text-xs ${
                        idx === 0 ? 'bg-emerald-950/50 border-emerald-400/50' : 'bg-black/25 border-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-bold text-stone-100">
                          #{idx + 1} {c.label}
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
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
