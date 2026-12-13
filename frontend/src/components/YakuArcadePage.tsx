import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Crown,
  Dices,
  Flame,
  Gauge,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { api } from '../api';
import type { ArcadeCatalogResponse, ArcadeScenarioItem } from '../types';
import { TileSvg } from './TileSvg';

interface YakuArcadePageProps {
  onStartScenario: (
    scenarioId: string,
    difficulty: 'easy' | 'normal' | 'hard',
    aiDelayMs: number,
  ) => Promise<void> | void;
}

type TierFilter = 'all' | 'double_yakuman' | 'yakuman' | 'high_yaku' | 'uncollected';

const SPEED_OPTIONS: { label: string; ms: number }[] = [
  { label: '极速', ms: 260 },
  { label: '适中', ms: 500 },
  { label: '慢速', ms: 780 },
];

export const YakuArcadePage: React.FC<YakuArcadePageProps> = ({ onStartScenario }) => {
  const [catalog, setCatalog] = useState<ArcadeCatalogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [difficulty, setDifficulty] = useState<'easy' | 'normal' | 'hard'>('easy');
  const [aiDelayMs, setAiDelayMs] = useState<number>(500);
  const [filter, setFilter] = useState<TierFilter>('all');
  const [startingId, setStartingId] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getArcadeScenarios();
      setCatalog(res);
    } catch (e) {
      setError(`加载役满体验馆失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const handleLaunch = async (scenarioId: string) => {
    setStartingId(scenarioId);
    try {
      await onStartScenario(scenarioId, difficulty, aiDelayMs);
    } finally {
      setStartingId(null);
    }
  };

  const groupedTiers = useMemo(() => {
    if (!catalog) return [];
    const list = catalog.scenarios.filter((s) => {
      if (filter === 'all') return true;
      if (filter === 'uncollected') return !s.unlocked;
      return s.tier === filter;
    });
    return catalog.tiers
      .map((tier) => ({
        tier,
        items: list.filter((s) => s.tier === tier.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [catalog, filter]);

  const pct =
    catalog && catalog.total_count > 0
      ? Math.round((catalog.unlocked_count / catalog.total_count) * 100)
      : 0;

  return (
    <div className="flex-1 overflow-y-auto tenhou-felt">
      <div className="max-w-[1160px] mx-auto px-6 py-7 space-y-6">
        {/* === HERO BANNER === */}
        <div className="relative overflow-hidden rounded-2xl border border-amber-400/45 bg-gradient-to-br from-[#191206]/95 via-[#0f1d17]/95 to-[#091814]/95 px-6 py-5 shadow-2xl">
          <div
            className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full opacity-25 blur-3xl"
            style={{ background: 'radial-gradient(circle, #fbbf24 0%, transparent 70%)' }}
          />
          <div className="relative flex flex-wrap items-center justify-between gap-5">
            <div className="space-y-1.5 max-w-[660px]">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-500/20 text-amber-200 border border-amber-400/45">
                  <Crown className="w-3.5 h-3.5 text-amber-300" />
                  雀魂双倍役满规则
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-200 border border-emerald-400/35">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  纯娱乐独立沙盒 · 不计入生涯战绩与牌谱
                </span>
              </div>
              <h1 className="text-2xl font-black tracking-wide text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-100 to-amber-300">
                役满 & 名役体验馆
              </h1>
              <p className="text-xs text-stone-300 leading-relaxed">
                想亲手听满国士无双十三面、纯正九莲宝灯九面听、一人连开四杠子，或体验一次 33 万分之一的天和？
                这里为你特调 16 套真实牌山剧本，一局定胜负，原汁原味上桌做牌、鸣牌、立直、胡出满屏黑金役满特效，顺便点亮你的专属役满图鉴！
              </p>
            </div>

            {/* Right: Collection Progress + Mystery Box Hero CTA */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {catalog && (
                <div className="bg-black/40 border border-amber-400/30 rounded-xl px-4 py-3 min-w-[180px]">
                  <div className="flex items-center justify-between text-[11px] text-amber-200/80 mb-1">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Trophy className="w-3.5 h-3.5 text-amber-400" />
                      图鉴点亮进度
                    </span>
                    <span className="font-mono font-bold text-amber-300">
                      {catalog.unlocked_count} / {catalog.total_count}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-stone-800 overflow-hidden mb-1.5">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-500 via-yellow-300 to-amber-400 transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-stone-400">
                    <span>
                      役满 {catalog.yakuman_unlocked_count}/{catalog.yakuman_total_count}
                    </span>
                    <span>已体验 {catalog.total_arcade_games} 局</span>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={startingId !== null}
                onClick={() => handleLaunch('random_yakuman')}
                className="group relative inline-flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-xl font-black text-sm text-stone-950 bg-gradient-to-br from-amber-300 via-yellow-300 to-amber-500 hover:from-amber-200 hover:to-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.35)] border border-amber-100/80 cursor-pointer transition-all disabled:opacity-60"
              >
                {startingId === 'random_yakuman' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Dices className="w-5 h-5 transition-transform group-hover:rotate-12" />
                )}
                <div className="text-left leading-tight">
                  <div>随机役满盲盒</div>
                  <div className="text-[10px] font-bold text-amber-950/80">隐藏目标 · 摸牌猜役满</div>
                </div>
              </button>
            </div>
          </div>
        </div>

        {/* === DIFFICULTY + SPEED + FILTER BAR === */}
        <div className="bg-[#091c17]/90 border border-[#245c4e]/70 rounded-2xl p-4 shadow-xl space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-stone-200">
              <Flame className="w-4 h-4 text-amber-400" />
              选择体验难度
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Gauge className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-stone-400">AI 节奏：</span>
              <div className="inline-flex rounded-lg bg-black/40 p-0.5 border border-white/10">
                {SPEED_OPTIONS.map((opt) => (
                  <button
                    key={opt.ms}
                    type="button"
                    onClick={() => setAiDelayMs(opt.ms)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                      aiDelayMs === opt.ms
                        ? 'bg-emerald-600 text-white'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {(
              catalog?.difficulties || [
                {
                  id: 'easy' as const,
                  label: '轻松圆梦',
                  subtitle: '摸切沙包对手 · 极佳配牌与顺畅进张，体验爽胡快感',
                  badge: '休闲推荐',
                },
                {
                  id: 'normal' as const,
                  label: '实战微调',
                  subtitle: '攻守均衡 AI 对手 · 天胡雏形起手，真实攻防博弈',
                  badge: '进阶挑战',
                },
                {
                  id: 'hard' as const,
                  label: '挑战 Mortal',
                  subtitle: '强力 AI 全员在线 · 在顶尖压力下亲手搏出役满',
                  badge: '硬核圆梦',
                },
              ]
            ).map((d) => {
              const active = difficulty === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDifficulty(d.id)}
                  className={`text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer ${
                    active
                      ? d.id === 'easy'
                        ? 'bg-emerald-950/80 border-emerald-400/75 ring-1 ring-emerald-400/40'
                        : d.id === 'normal'
                          ? 'bg-amber-950/65 border-amber-400/75 ring-1 ring-amber-400/40'
                          : 'bg-red-950/65 border-red-400/75 ring-1 ring-red-400/40'
                      : 'bg-black/25 border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs text-stone-100">{d.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                        active
                          ? 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                          : 'bg-white/5 text-stone-400'
                      }`}
                    >
                      {d.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-400 mt-1 leading-snug">{d.subtitle}</p>
                </button>
              );
            })}
          </div>

          {/* Tier Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
            {(
              [
                ['all', `全部剧本 (${catalog?.total_count ?? 16})`],
                ['double_yakuman', '双倍役满 & 奇迹'],
                ['yakuman', '经典役满殿堂'],
                ['high_yaku', '绝美高番名役'],
                [
                  'uncollected',
                  `未点亮 (${catalog ? catalog.total_count - catalog.unlocked_count : 0})`,
                ],
              ] as [TierFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                  filter === key
                    ? 'bg-amber-500/25 text-amber-200 border border-amber-400/55'
                    : 'bg-black/30 text-stone-400 border border-white/10 hover:text-stone-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* === ERROR / LOADING === */}
        {error && (
          <div className="rounded-xl bg-red-950/75 border border-red-500/50 px-4 py-3 text-xs text-red-200">
            {error}
          </div>
        )}

        {loading && !catalog && (
          <div className="py-16 flex items-center justify-center gap-2 text-stone-300 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
            正在载入役满剧本库…
          </div>
        )}

        {/* === SCENARIO TIER SECTIONS === */}
        {!loading && catalog && groupedTiers.length === 0 && (
          <div className="py-14 text-center bg-[#091c17]/80 border border-emerald-800/50 rounded-2xl text-stone-300 text-sm space-y-2">
            <Trophy className="w-9 h-9 text-amber-400 mx-auto" />
            <div className="font-bold text-amber-200">太强了！所有剧本图鉴已全部点亮！</div>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
            >
              查看全部剧本
            </button>
          </div>
        )}

        {groupedTiers.map(({ tier, items }) => (
          <section key={tier.id} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                {tier.id === 'double_yakuman' ? (
                  <Crown className="w-5 h-5 text-amber-300" />
                ) : tier.id === 'yakuman' ? (
                  <Sparkles className="w-5 h-5 text-red-400" />
                ) : (
                  <Award className="w-5 h-5 text-emerald-400" />
                )}
                <h2 className="text-base font-black text-stone-100">{tier.label}</h2>
              </div>
              <span className="text-xs text-stone-400">{tier.subtitle}</span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {items.map((sc) => (
                <ScenarioCard
                  key={sc.id}
                  scenario={sc}
                  starting={startingId === sc.id}
                  disabled={startingId !== null}
                  onStart={() => handleLaunch(sc.id)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};

const ScenarioCard: React.FC<{
  scenario: ArcadeScenarioItem;
  starting: boolean;
  disabled: boolean;
  onStart: () => void;
}> = ({ scenario, starting, disabled, onStart }) => {
  const isDouble = scenario.tier === 'double_yakuman';
  const isYakuman = scenario.tier === 'yakuman';

  const borderTone = scenario.unlocked
    ? 'border-amber-400/55 bg-gradient-to-br from-[#17160b]/92 via-[#0c1d17]/94 to-[#081713]/94'
    : isDouble
      ? 'border-amber-500/35 bg-[#0b1b16]/90 hover:border-amber-400/60'
      : isYakuman
        ? 'border-rose-500/30 bg-[#0b1b16]/90 hover:border-rose-400/55'
        : 'border-emerald-500/30 bg-[#0b1b16]/90 hover:border-emerald-400/55';

  const badgeTone = isDouble
    ? 'bg-gradient-to-r from-amber-500/30 to-yellow-500/25 text-amber-200 border-amber-400/55'
    : isYakuman
      ? 'bg-rose-500/20 text-rose-200 border-rose-400/45'
      : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/45';

  return (
    <div
      className={`rounded-2xl border p-4 shadow-xl transition-all flex flex-col justify-between gap-3 ${borderTone}`}
    >
      <div className="space-y-2.5">
        {/* Top Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-black text-stone-100">{scenario.title}</h3>
              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${badgeTone}`}>
                {scenario.han_badge}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-stone-400 border border-white/10">
                {scenario.allows_open ? '可副露' : '门前清限定'}
              </span>
            </div>
            <p className="text-xs text-stone-400 mt-0.5">{scenario.subtitle}</p>
          </div>

          {/* Unlock Status Badge */}
          {scenario.unlocked ? (
            <div className="shrink-0 flex flex-col items-end gap-0.5">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400/20 text-amber-200 border border-amber-300/50">
                <CheckCircle2 className="w-3 h-3 text-amber-300" />
                {scenario.perfect ? '完美点亮' : '已点亮'}
              </span>
              <span className="text-[10px] font-mono text-amber-300/80">
                {scenario.best_points.toLocaleString()}点 · 胡×{scenario.arcade_wins + scenario.ranked_wins}
              </span>
              {scenario.ranked_wins > 0 && (
                <span className="text-[9px] px-1.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  实战达成 ×{scenario.ranked_wins}
                </span>
              )}
            </div>
          ) : (
            <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-black/35 text-stone-500 border border-white/10">
              <Lock className="w-2.5 h-2.5" />
              未点亮
            </span>
          )}
        </div>

        {/* Visual 14-Tile Iconic Hand Preview */}
        <div className="bg-black/35 border border-white/10 rounded-xl px-2.5 py-2 flex items-center gap-[2px] overflow-x-auto">
          {scenario.preview_tiles.map((pai, idx) => (
            <div key={idx} className={idx === 13 ? 'ml-1.5 shrink-0' : 'shrink-0'}>
              <TileSvg pai={pai} size="xs" />
            </div>
          ))}
        </div>

        {/* Play Guide */}
        <p className="text-[11px] text-emerald-100/80 leading-relaxed bg-emerald-950/35 border border-emerald-500/20 rounded-lg px-2.5 py-1.5">
          💡 {scenario.tips}
        </p>
      </div>

      {/* Footer CTA */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="text-xs">
          <span className="text-stone-400">参考得点：</span>
          <span className="font-mono font-bold text-amber-300">{scenario.points_hint}</span>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onStart}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-bold text-xs cursor-pointer transition-all shadow-lg disabled:opacity-55 ${
            isDouble
              ? 'bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-stone-950'
              : isYakuman
                ? 'bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
          }`}
        >
          {starting ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              发牌中…
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              立即开局体验
            </>
          )}
        </button>
      </div>
    </div>
  );
};
