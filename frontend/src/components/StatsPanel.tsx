import React, { useEffect, useState } from 'react';
import { Award, BarChart3, History, Sparkles, Target, TrendingUp } from 'lucide-react';
import { api } from '../api';
import type { CareerStats } from '../types';

interface StatsPanelProps {
  onOpenReview: (replayId: string) => void;
  onOpenTraining: () => void;
}

export const StatsPanel: React.FC<StatsPanelProps> = ({ onOpenReview, onOpenTraining }) => {
  const [stats, setStats] = useState<CareerStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .getCareerStats()
      .then(setStats)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex-1 tenhou-felt flex items-center justify-center text-stone-300 text-sm">
        正在汇总历史牌谱生涯数据…
      </div>
    );
  }

  if (!stats) return null;

  const rankColors = ['bg-amber-400', 'bg-emerald-400', 'bg-sky-400', 'bg-red-400'];

  const combatMetrics = [
    { label: '和牌率', value: `${stats.win_rate}%`, ref: '凤凰均值 ~22.5%', good: stats.win_rate >= 22 },
    { label: '放铳率', value: `${stats.deal_in_rate}%`, ref: '凤凰均值 ~12.5%', good: stats.deal_in_rate <= 13 },
    { label: '立直率', value: `${stats.riichi_rate}%`, ref: '参考 18% ~ 22%', good: stats.riichi_rate >= 16 },
    { label: '立直和了率', value: `${stats.riichi_win_rate}%`, ref: '参考 ~50%', good: stats.riichi_win_rate >= 48 },
    { label: '副露率', value: `${stats.call_rate}%`, ref: '参考 25% ~ 35%', good: true },
    { label: '自摸占比', value: `${stats.tsumo_share}%`, ref: '参考 ~45%', good: true },
    { label: '平均和牌打点', value: `${stats.avg_win_points.toLocaleString()}`, ref: '参考 ~6,500', good: stats.avg_win_points >= 6200 },
    { label: '平均放铳失点', value: `${stats.avg_deal_in_points.toLocaleString()}`, ref: '越低越好', good: stats.avg_deal_in_points <= 5800 },
    { label: '流局听牌率', value: `${stats.draw_tenpai_rate}%`, ref: '参考 ~50%', good: stats.draw_tenpai_rate >= 45 },
  ];

  return (
    <div className="flex-1 overflow-y-auto tenhou-felt">
      <div className="max-w-[1040px] mx-auto px-6 py-7 space-y-5">
        {/* Top KPI Banner */}
        <div className="bg-[#091c17]/92 border border-emerald-700/60 rounded-2xl p-5 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-emerald-400" />
              <h2 className="text-base font-bold text-white">个人生涯数据与风格画像</h2>
            </div>
            <button
              type="button"
              onClick={onOpenTraining}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
            >
              <Target className="w-3.5 h-3.5" />
              去特训道场针对性刷题
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-black/35 border border-white/10 rounded-xl p-3 text-center">
              <div className="text-[11px] text-stone-400">总对局数</div>
              <div className="text-2xl font-black font-mono text-white mt-0.5">{stats.total_matches}</div>
            </div>
            <div className="bg-black/35 border border-white/10 rounded-xl p-3 text-center">
              <div className="text-[11px] text-stone-400">总统计局数</div>
              <div className="text-2xl font-black font-mono text-stone-200 mt-0.5">{stats.total_kyokus}</div>
            </div>
            <div className="bg-black/35 border border-amber-500/30 rounded-xl p-3 text-center">
              <div className="text-[11px] text-amber-300">平均顺位</div>
              <div className="text-2xl font-black font-mono text-amber-300 mt-0.5">
                {stats.total_matches > 0 ? stats.avg_rank.toFixed(2) : '—'}
              </div>
            </div>
            <div className="bg-black/35 border border-emerald-500/30 rounded-xl p-3 text-center">
              <div className="text-[11px] text-emerald-300">一位率</div>
              <div className="text-2xl font-black font-mono text-emerald-300 mt-0.5">{stats.top_rate}%</div>
            </div>
            <div className="bg-black/35 border border-sky-500/30 rounded-xl p-3 text-center">
              <div className="text-[11px] text-sky-300">避四率</div>
              <div className="text-2xl font-black font-mono text-sky-300 mt-0.5">{stats.last_avoid_rate}%</div>
            </div>
          </div>

          {/* Rank Distribution Bar */}
          <div className="mt-4 space-y-2">
            <div className="text-xs text-stone-400">顺位分布</div>
            <div className="h-4 w-full bg-black/40 rounded-full overflow-hidden flex border border-white/10">
              {stats.rank_rates.map((r, i) =>
                r > 0 ? (
                  <div
                    key={i}
                    className={`${rankColors[i]} h-full transition-all`}
                    style={{ width: `${r}%` }}
                    title={`${i + 1}位：${stats.rank_counts[i]}次 (${r}%)`}
                  />
                ) : null,
              )}
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs text-center">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="text-stone-300 font-mono">
                  <span className="font-sans text-stone-400">{i + 1}位：</span>
                  <b>{stats.rank_counts[i]}</b> ({stats.rank_rates[i]}%)
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Combat Metrics + Coach Diagnosis */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              核心攻防指标（对照天凤凤凰桌基准）
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {combatMetrics.map((m) => (
                <div key={m.label} className="bg-black/30 border border-white/10 rounded-xl p-3">
                  <div className="text-[11px] text-stone-400">{m.label}</div>
                  <div className={`text-lg font-black font-mono mt-0.5 ${m.good ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {m.value}
                  </div>
                  <div className="text-[10px] text-stone-500 mt-0.5">{m.ref}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#0d1d19]/92 border border-emerald-700/50 rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-200">
              <Sparkles className="w-4 h-4 text-amber-400" />
              AI 风格诊断与涨分建议
            </div>
            <ul className="space-y-2.5 text-xs text-stone-200 leading-relaxed">
              {stats.advice.map((tip, i) => (
                <li key={i} className="bg-black/30 border border-white/10 rounded-xl p-3">
                  {tip}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Recent Matches */}
        <div className="bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Award className="w-4 h-4 text-amber-400" />
            近期对局记录（点击直接进入 AI 复盘与原地接管）
          </div>
          {stats.recent_matches.length === 0 ? (
            <div className="text-xs text-stone-400 py-6 text-center">
              暂无已保存的人类对局牌谱。打完一局（或在对局中点击「复盘」保存）后这里会自动汇总你的战绩！
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {stats.recent_matches.map((m) => (
                <button
                  key={m.replay_id}
                  type="button"
                  onClick={() => onOpenReview(m.replay_id)}
                  className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-black/30 hover:bg-white/5 border border-white/10 text-xs text-left cursor-pointer"
                >
                  <div>
                    <div className="font-semibold text-stone-100">
                      {m.mode === '4p-red-half' ? '半庄战' : m.mode === '4p-red-single' ? '一局战' : '东风战'} · {m.kyoku_count} 局
                    </div>
                    <div className="text-[11px] text-stone-400 mt-0.5">{m.created_at}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        m.rank === 1
                          ? 'bg-amber-500/25 text-amber-300'
                          : m.rank === 4
                            ? 'bg-red-500/25 text-red-300'
                            : 'bg-white/10 text-stone-200'
                      }`}
                    >
                      第 {m.rank} 位
                    </span>
                    <span className="font-mono font-bold text-stone-200">{m.score.toLocaleString()}</span>
                    <History className="w-3.5 h-3.5 text-emerald-400" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
