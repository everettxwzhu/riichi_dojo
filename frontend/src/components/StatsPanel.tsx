import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  Flame,
  History,
  Link2,
  RefreshCw,
  Shield,
  Sparkles,
  Swords,
  Target,
  Trash2,
  TrendingUp,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../api';
import type { CareerStats, LinkedAccountSummary, RankCatalogItem } from '../types';
import { AccountSyncModal } from './AccountSyncModal';

interface StatsPanelProps {
  onOpenReview: (replayId: string) => void;
  onOpenTraining: () => void;
}

type ScopeKey = 'all' | 'majsoul' | 'tenhou' | 'local';

const SOURCE_BADGE: Record<string, { label: string; cls: string }> = {
  local: { label: '本地雀道', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40' },
  majsoul: { label: '雀魂', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40' },
  tenhou: { label: '天凤', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/40' },
};

const GAP_STATUS_STYLE = {
  pass: { label: '达标', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/45' },
  close: { label: '接近', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/45' },
  gap: { label: '待提升', cls: 'bg-red-500/20 text-red-300 border-red-400/45' },
  nodata: { label: '待采样', cls: 'bg-white/10 text-stone-400 border-white/15' },
};

function fmtMetric(val: number | null | undefined, suffix = '%', digits = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  if (val === 0 && suffix === '巡') return '—';
  if (suffix === '点') return val === 0 ? '—' : `${Math.round(val).toLocaleString()}`;
  return `${val.toFixed(digits)}${suffix}`;
}

export const StatsPanel: React.FC<StatsPanelProps> = ({ onOpenReview, onOpenTraining }) => {
  const [stats, setStats] = useState<CareerStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<ScopeKey>('all');
  const [showBindModal, setShowBindModal] = useState(false);
  const [bindInitialTab, setBindInitialTab] = useState<'majsoul' | 'tenhou' | 'manual'>('majsoul');
  const [bindTenhouName, setBindTenhouName] = useState('');
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState('');
  const [onlyLinkedMatches, setOnlyLinkedMatches] = useState(false);
  const [importingUrl, setImportingUrl] = useState<string | null>(null);
  const [quickTenhouUrl, setQuickTenhouUrl] = useState('');

  const openBindModal = (tab: 'majsoul' | 'tenhou' | 'manual' = 'majsoul', tenhouName = '') => {
    setBindInitialTab(tab);
    setBindTenhouName(tenhouName);
    setShowBindModal(true);
  };

  const handleImportTenhouToReview = async (url: string, playerName?: string) => {
    if (!url.trim()) return;
    setImportingUrl(url);
    setSyncNotice('');
    try {
      const res = await api.importTenhouReplay(url.trim(), playerName);
      setQuickTenhouUrl('');
      onOpenReview(res.replay_id);
    } catch (ex) {
      setSyncNotice(`导入天凤牌谱失败：${ex instanceof Error ? ex.message : String(ex)}`);
    } finally {
      setImportingUrl(null);
    }
  };

  // Goal editor state
  const [goalPlatform, setGoalPlatform] = useState<'tenhou' | 'majsoul'>('majsoul');
  const [goalCurId, setGoalCurId] = useState('ms_adept_3');
  const [goalTgtId, setGoalTgtId] = useState('ms_expert_1');
  const [goalPt, setGoalPt] = useState('500');
  const [savingGoal, setSavingGoal] = useState(false);

  const loadStats = useCallback(
    async (sc: ScopeKey = scope) => {
      setLoading(true);
      try {
        const res = await api.getCareerStats({ scope: sc, include_local: sc === 'all' || sc === 'local' });
        setStats(res);
        setGoalPlatform(res.goal.platform);
        setGoalCurId(res.goal.current_rank_id);
        setGoalTgtId(res.goal.target_rank_id);
        setGoalPt(String(res.goal.current_pt));
      } finally {
        setLoading(false);
      }
    },
    [scope],
  );

  useEffect(() => {
    loadStats(scope);
  }, [scope]);

  const handlePlatformSwitch = (plat: 'tenhou' | 'majsoul') => {
    setGoalPlatform(plat);
    if (!stats) return;
    const list = stats.rank_catalogs[plat];
    const defCur = plat === 'tenhou' ? list.find((r) => r.id === 'tenhou_1dan') || list[0] : list.find((r) => r.id === 'ms_adept_3') || list[0];
    const defTgt = list.find((r) => r.order > defCur.order) || list[list.length - 1];
    setGoalCurId(defCur.id);
    setGoalTgtId(defTgt.id);
    setGoalPt(String(defCur.init_pt));
  };

  const handleCurRankChange = (rid: string) => {
    setGoalCurId(rid);
    if (!stats) return;
    const list = stats.rank_catalogs[goalPlatform];
    const cur = list.find((r) => r.id === rid);
    if (cur) {
      setGoalPt(String(cur.init_pt));
      const curTgt = list.find((r) => r.id === goalTgtId);
      if (!curTgt || curTgt.order <= cur.order) {
        const nxt = list.find((r) => r.order > cur.order) || list[list.length - 1];
        setGoalTgtId(nxt.id);
      }
    }
  };

  const handleSaveGoal = async () => {
    setSavingGoal(true);
    try {
      await api.updateCareerGoal({
        platform: goalPlatform,
        current_rank_id: goalCurId,
        target_rank_id: goalTgtId,
        current_pt: Math.max(0, Number(goalPt) || 0),
      });
      await loadStats(scope);
      setSyncNotice('已更新升段目标并重新测算差距与预计场次。');
    } finally {
      setSavingGoal(false);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setSyncNotice('');
    try {
      const res = await api.syncAllAccounts();
      const okCount = res.updated.length;
      const errCount = res.errors.length;
      setSyncNotice(
        errCount > 0
          ? `已刷新 ${okCount} 个账号，${errCount} 个失败（${res.errors[0].label}: ${res.errors[0].error}）`
          : okCount > 0
            ? `已成功刷新全部 ${okCount} 个外部账号战绩！`
            : '暂无可自动刷新的外部账号，请先点击「绑定外部账号」。',
      );
      await loadStats(scope);
    } finally {
      setSyncingAll(false);
    }
  };

  const handleToggleAccount = async (acc: LinkedAccountSummary) => {
    if (acc.platform === 'local') return;
    await api.patchAccount(acc.id, { enabled: !acc.enabled });
    await loadStats(scope);
  };

  const handleSyncOne = async (acc: LinkedAccountSummary) => {
    setSyncingId(acc.id);
    setSyncNotice('');
    try {
      await api.syncAccount(acc.id);
      setSyncNotice(`已刷新账号「${acc.label}」最新真实战绩！`);
      await loadStats(scope);
    } catch (ex) {
      setSyncNotice(`刷新失败：${ex instanceof Error ? ex.message : String(ex)}`);
    } finally {
      setSyncingId(null);
    }
  };

  const handleDeleteAccount = async (acc: LinkedAccountSummary) => {
    await api.deleteAccount(acc.id);
    setSyncNotice(`已解绑账号「${acc.label}」。`);
    await loadStats(scope);
  };

  if (loading && !stats) {
    return (
      <div className="flex-1 tenhou-felt flex items-center justify-center text-stone-300 text-sm">
        正在汇总多平台生涯数据与段位目标体检…
      </div>
    );
  }

  if (!stats) return null;

  const rankColors = ['bg-amber-400', 'bg-emerald-400', 'bg-sky-400', 'bg-red-400'];
  const externalAccounts = stats.accounts.filter((a) => a.platform !== 'local');
  const majsoulCount = externalAccounts.filter((a) => a.platform === 'majsoul').length;
  const tenhouCount = externalAccounts.filter((a) => a.platform === 'tenhou').length;
  const catalogList: RankCatalogItem[] = stats.rank_catalogs[goalPlatform] || [];
  const curRankObj = catalogList.find((r) => r.id === goalCurId) || catalogList[0];
  const validTargets = catalogList.filter((r) => !curRankObj || r.order > curRankObj.order);
  const gr = stats.goal_report;

  // Build SVG Rank Trend coordinates
  const trend = stats.rank_trend || [];
  const svgW = 540;
  const svgH = 126;
  const padX = 28;
  const padY = 18;
  const rankY = (r: number) => padY + ((r - 1) / 3) * (svgH - padY * 2);
  const trendPoints = trend.map((pt, idx) => {
    const x = trend.length <= 1 ? svgW / 2 : padX + (idx / (trend.length - 1)) * (svgW - padX * 2);
    return { ...pt, x, y: rankY(pt.rank) };
  });
  const polylineStr = trendPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return (
    <div className="flex-1 overflow-y-auto tenhou-felt">
      <div className="max-w-[1140px] mx-auto px-5 py-6 space-y-5">
        {/* ==================== 1. TOP BAR: MULTI-PLATFORM SOURCES & SYNC ==================== */}
        <div className="bg-[#091c17]/94 border border-emerald-700/60 rounded-2xl p-5 shadow-2xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-emerald-400" />
              <h2 className="text-base font-bold text-white">生涯数据分析 · 段位升段引擎</h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 border border-amber-400/40 text-amber-200">
                {stats.playstyle.archetype}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openBindModal('majsoul')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-stone-950 shadow cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                绑定雀魂 / 天凤账号（支持多号）
              </button>
              {externalAccounts.some((a) => a.source_type === 'amae_koromo' || a.source_type === 'nodocchi') && (
                <button
                  type="button"
                  disabled={syncingAll}
                  onClick={handleSyncAll}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 disabled:opacity-50 text-stone-100 border border-white/15 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
                  {syncingAll ? '同步中…' : '刷新全部外部号'}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenTraining}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Target className="w-3.5 h-3.5" />
                特训道场
              </button>
            </div>
          </div>

          {syncNotice && (
            <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-xl px-3.5 py-2 text-xs text-emerald-200 flex items-center justify-between">
              <span>{syncNotice}</span>
              <button type="button" onClick={() => setSyncNotice('')} className="text-stone-400 hover:text-white ml-2 cursor-pointer">
                ✕
              </button>
            </div>
          )}

          {/* Scope switcher + active source pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-stone-400 mr-1">数据范围：</span>
              {(
                [
                  ['all', `全部合并（${stats.active_sources.length} 源）`],
                  ['majsoul', `仅雀魂（${majsoulCount} 号）`],
                  ['tenhou', `仅天凤（${tenhouCount} 号）`],
                  ['local', '仅本地雀道'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setScope(k)}
                  className={`px-3 py-1 rounded-lg border font-semibold cursor-pointer transition-colors ${
                    scope === k
                      ? 'bg-emerald-600 border-emerald-400 text-white'
                      : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="text-[11px] text-stone-400">
              当前纳入：<span className="text-stone-200">{stats.active_sources.join(' + ') || '暂无有效样本'}</span>
            </div>
          </div>

          {/* Core Macro KPIs (6 cards) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="bg-black/35 border border-white/10 rounded-xl p-3 text-center">
              <div className="text-[11px] text-stone-400">统计对局数</div>
              <div className="text-2xl font-black font-mono text-white mt-0.5">{stats.total_matches.toLocaleString()}</div>
              <div className="text-[10px] text-stone-500 mt-0.5">总 {stats.total_kyokus.toLocaleString()} 局细项</div>
            </div>
            <div className="bg-black/35 border border-amber-500/30 rounded-xl p-3 text-center">
              <div className="text-[11px] text-amber-300">平均顺位</div>
              <div className="text-2xl font-black font-mono text-amber-300 mt-0.5">
                {stats.total_matches > 0 ? stats.avg_rank.toFixed(2) : '—'}
              </div>
              <div className="text-[10px] text-stone-400 mt-0.5">目标 {gr.gap_checks[0]?.target}</div>
            </div>
            <div className="bg-black/35 border border-emerald-500/30 rounded-xl p-3 text-center">
              <div className="text-[11px] text-emerald-300">一位率 / 连对率</div>
              <div className="text-xl font-black font-mono text-emerald-300 mt-0.5">
                {stats.top_rate}% <span className="text-xs text-stone-400">/ {stats.top2_rate}%</span>
              </div>
              <div className="text-[10px] text-stone-500 mt-0.5">1+2 位合计</div>
            </div>
            <div className="bg-black/35 border border-sky-500/30 rounded-xl p-3 text-center">
              <div className="text-[11px] text-sky-300">避四率 / 吃四率</div>
              <div className="text-xl font-black font-mono text-sky-300 mt-0.5">
                {stats.last_avoid_rate}% <span className="text-xs text-red-300">/ {stats.last_rate}%</span>
              </div>
              <div className="text-[10px] text-stone-500 mt-0.5">被飞率 {stats.bust_rate}%</div>
            </div>
            <div className="bg-black/35 border border-emerald-500/25 rounded-xl p-3 text-center">
              <div className="text-[11px] text-stone-300">和铳差（和-铳）</div>
              <div
                className={`text-2xl font-black font-mono mt-0.5 ${
                  stats.win_minus_dealin >= 8 ? 'text-emerald-300' : stats.win_minus_dealin >= 5 ? 'text-amber-300' : 'text-red-300'
                }`}
              >
                {stats.total_kyokus > 0 ? `${stats.win_minus_dealin >= 0 ? '+' : ''}${stats.win_minus_dealin}%` : '—'}
              </div>
              <div className="text-[10px] text-stone-500 mt-0.5">
                和 {stats.win_rate}% · 铳 {stats.deal_in_rate}%
              </div>
            </div>
            <div className="bg-black/35 border border-purple-500/30 rounded-xl p-3 text-center">
              <div className="text-[11px] text-purple-300">净打点效率</div>
              <div
                className={`text-2xl font-black font-mono mt-0.5 ${
                  stats.net_point_efficiency >= 600 ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {stats.total_kyokus > 0 && stats.avg_win_points > 0
                  ? `${stats.net_point_efficiency >= 0 ? '+' : ''}${stats.net_point_efficiency}`
                  : '—'}
              </div>
              <div className="text-[10px] text-stone-500 mt-0.5">打点效率 - 铳点损失</div>
            </div>
          </div>

          {/* Rank Distribution + Recent 20-Game Trend */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
            <div className="bg-black/25 border border-white/10 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-300">顺位分布与各顺位平均得分</span>
                <span className="text-[11px] text-stone-500">总计 {stats.total_matches} 战</span>
              </div>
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
                  <div key={i} className="bg-black/30 rounded-lg py-1.5 px-1 border border-white/5">
                    <div className="text-[10px] text-stone-400">{i + 1}位</div>
                    <div className="font-mono font-bold text-stone-100">
                      {stats.rank_counts[i]} <span className="text-[10px] text-stone-400">({stats.rank_rates[i]}%)</span>
                    </div>
                    {stats.rank_avg_scores[i] !== 0 && (
                      <div className="text-[10px] font-mono text-amber-200/80 mt-0.5">
                        均 {stats.rank_avg_scores[i].toLocaleString()}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* SVG Recent 20-game Rank Trend */}
            <div className="bg-black/25 border border-white/10 rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-300">近期顺位走势（最多近 20 战）</span>
                <span className="text-[10px] text-stone-500">上为 1 位 · 下为 4 位</span>
              </div>
              {trendPoints.length === 0 ? (
                <div className="h-[118px] flex items-center justify-center text-xs text-stone-500">
                  暂无对局走势数据，开打或同步外部账号后自动绘制。
                </div>
              ) : (
                <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-[118px]">
                  {[1, 2, 3, 4].map((r) => (
                    <g key={r}>
                      <line
                        x1={padX}
                        x2={svgW - 10}
                        y1={rankY(r)}
                        y2={rankY(r)}
                        stroke="rgba(255,255,255,0.09)"
                        strokeDasharray={r === 2 || r === 3 ? '3 3' : undefined}
                      />
                      <text x={8} y={rankY(r) + 4} fontSize="10" fill="#a8a29e" fontFamily="monospace">
                        {r}位
                      </text>
                    </g>
                  ))}
                  {trendPoints.length >= 2 && (
                    <polyline
                      fill="none"
                      stroke="#34d399"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={polylineStr}
                    />
                  )}
                  {trendPoints.map((p, idx) => {
                    const fill =
                      p.rank === 1 ? '#fbbf24' : p.rank === 4 ? '#f87171' : p.source === 'tenhou' ? '#38bdf8' : '#34d399';
                    return (
                      <circle key={idx} cx={p.x} cy={p.y} r="4.2" fill={fill} stroke="#091c17" strokeWidth="1.5">
                        <title>{`${p.label} (${p.room}) · 第${p.rank}位 · ${p.score.toLocaleString()}点 · ${p.time}`}</title>
                      </circle>
                    );
                  })}
                </svg>
              )}
            </div>
          </div>
        </div>

        {/* ==================== 2. RANK PROMOTION GOAL ENGINE ==================== */}
        <div className="bg-[#0c221b]/95 border border-amber-500/45 rounded-2xl p-5 shadow-2xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <Flame className="w-5 h-5 text-amber-400" />
              <div>
                <h3 className="text-sm font-bold text-amber-200">
                  段位升段目标规划：{gr.platform_label} {gr.current_rank.name} → {gr.target_rank.name}
                </h3>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  对应主战场：{gr.current_rank.room}（半庄顺位 PT 约 {gr.hanchan_pt_vector.map((v) => (v > 0 ? `+${v}` : `${v}`)).join(' / ')}）
                  {gr.target_rank.min_rate > 0 ? ` · 进桌门槛 R≥${gr.target_rank.min_rate}` : ''}
                </p>
              </div>
            </div>

            {/* Goal Quick Configurator */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex rounded-lg overflow-hidden border border-white/15">
                {(
                  [
                    ['majsoul', '雀魂'],
                    ['tenhou', '天凤'],
                  ] as const
                ).map(([p, lbl]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handlePlatformSwitch(p)}
                    className={`px-2.5 py-1 font-bold cursor-pointer ${
                      goalPlatform === p ? 'bg-amber-500 text-stone-950' : 'bg-black/40 text-stone-300'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <select
                value={goalCurId}
                onChange={(e) => handleCurRankChange(e.target.value)}
                className="bg-[#182521] border border-white/15 rounded-lg px-2 py-1 text-xs text-stone-100"
              >
                {catalogList.slice(0, -1).map((r) => (
                  <option key={r.id} value={r.id}>
                    当前：{r.name}
                  </option>
                ))}
              </select>

              <span className="text-stone-400">→</span>

              <select
                value={goalTgtId}
                onChange={(e) => setGoalTgtId(e.target.value)}
                className="bg-[#182521] border border-white/15 rounded-lg px-2 py-1 text-xs text-stone-100"
              >
                {validTargets.map((r) => (
                  <option key={r.id} value={r.id}>
                    目标：{r.name}
                  </option>
                ))}
              </select>

              <input
                type="number"
                min={0}
                value={goalPt}
                onChange={(e) => setGoalPt(e.target.value)}
                className="w-20 bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-xs font-mono text-white"
                title="当前 PT"
                placeholder="当前PT"
              />

              <button
                type="button"
                disabled={savingGoal}
                onClick={handleSaveGoal}
                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                {savingGoal ? '测算中…' : '应用目标'}
              </button>
            </div>
          </div>

          {/* Progress Bar + 3 Promotion Forecasts */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-1 bg-black/35 border border-white/10 rounded-xl p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs">
                <span className="text-stone-400">当前 PT 进度</span>
                <span className="font-mono font-bold text-amber-300">
                  {gr.current_pt} / {gr.promo_pt}
                </span>
              </div>
              <div className="h-2.5 bg-white/10 rounded-full overflow-hidden my-2">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-emerald-400 rounded-full transition-all"
                  style={{ width: `${gr.progress_pct}%` }}
                />
              </div>
              <div className="text-[11px] text-stone-400">
                距升至 <b className="text-stone-200">{gr.target_rank.name}</b> 还差 <b className="text-amber-300">{gr.remaining_pt} pt</b>
              </div>
            </div>

            <div className="bg-black/35 border border-white/10 rounded-xl p-3.5">
              <div className="text-[11px] text-stone-400">当前数据每半庄期望 PT</div>
              <div
                className={`text-xl font-black font-mono mt-1 ${
                  gr.ev_pt_per_game === null
                    ? 'text-stone-400'
                    : gr.ev_pt_per_game > 0
                      ? 'text-emerald-300'
                      : 'text-red-300'
                }`}
              >
                {gr.ev_pt_per_game === null
                  ? '暂无样本'
                  : `${gr.ev_pt_per_game > 0 ? '+' : ''}${gr.ev_pt_per_game} pt / 战`}
              </div>
              <div className="text-[10px] text-stone-500 mt-1">
                按当前 1~4 位率代入 {gr.current_rank.room} 规则精确测算
              </div>
            </div>

            <div className="bg-black/35 border border-white/10 rounded-xl p-3.5">
              <div className="text-[11px] text-stone-400">预计升段所需半庄</div>
              <div className="text-xl font-black font-mono text-amber-200 mt-1">
                {gr.estimated_games_to_promote !== null
                  ? `约 ${gr.estimated_games_to_promote} 场`
                  : gr.ev_pt_per_game !== null && gr.ev_pt_per_game <= 0
                    ? '当前期望为负'
                    : '—'}
              </div>
              <div className="text-[10px] text-stone-500 mt-1">
                {gr.ev_pt_per_game !== null && gr.ev_pt_per_game <= 0
                  ? '优先修复下方标红短板使期望转正'
                  : `已有 ${gr.passed_count}/${gr.evaluated_count} 项核心指标达标`}
              </div>
            </div>

            <div className="bg-black/35 border border-emerald-500/30 rounded-xl p-3.5">
              <div className="text-[11px] text-emerald-300">安定段位估算</div>
              <div className="text-base font-black text-white mt-1.5">{gr.stable_rank_estimate}</div>
              <div className="text-[10px] text-stone-500 mt-1">期望 PT 归零对应的长期稳态段位</div>
            </div>
          </div>

          {/* 10-Metric Promotion Gap Checklist + Prescription */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-5 gap-2">
              {gr.gap_checks.map((c) => {
                const st = GAP_STATUS_STYLE[c.status];
                return (
                  <div
                    key={c.key}
                    className={`rounded-xl p-2.5 border text-xs flex flex-col justify-between ${
                      c.status === 'gap'
                        ? 'bg-red-950/30 border-red-500/35'
                        : c.status === 'pass'
                          ? 'bg-emerald-950/25 border-emerald-500/25'
                          : 'bg-black/30 border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] text-stone-300 font-semibold truncate">{c.label}</span>
                      <span className={`text-[9px] px-1.5 py-0.5 rounded border font-bold shrink-0 ${st.cls}`}>{st.label}</span>
                    </div>
                    <div className="text-base font-black font-mono text-white my-1">{c.current}</div>
                    <div className="text-[10px] text-stone-400">目标 {c.target}</div>
                    <div className="text-[10px] text-stone-500 truncate mt-0.5" title={c.delta_text}>
                      {c.delta_text}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Action Plan */}
            <div className="bg-black/30 border border-white/10 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                <Sparkles className="w-4 h-4 text-amber-400" />
                定制升段处方（{stats.playstyle.tags.slice(0, 3).join(' · ') || '攻防均衡'}）
              </div>
              <div className="space-y-2">
                {gr.action_plan.map((item, idx) => (
                  <div key={idx} className="bg-black/35 border border-white/10 rounded-lg p-2.5 text-[11px] space-y-1">
                    <div className="font-bold text-stone-100 flex items-center gap-1">
                      {idx === 0 ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      )}
                      <span>{item.title}</span>
                    </div>
                    <p className="text-stone-300 leading-relaxed">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* ==================== 3. FOUR-DIMENSION DEEP COMBAT ANALYTICS ==================== */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card A: Attack */}
          <div className="bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
              <Swords className="w-4 h-4" />
              进攻与打点效率
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              {[
                ['和牌率', fmtMetric(stats.win_rate)],
                ['自摸占比', fmtMetric(stats.tsumo_share)],
                ['默听占比', fmtMetric(stats.dama_win_share)],
                ['和了巡目', stats.avg_win_turn > 0 ? `${stats.avg_win_turn}巡` : '—'],
                ['平均打点', fmtMetric(stats.avg_win_points, '点')],
                ['打点效率', fmtMetric(stats.win_efficiency, '点')],
                ['满贯+率', stats.mangan_plus_rate > 0 ? fmtMetric(stats.mangan_plus_rate) : '—'],
                ['一发/里宝', stats.ippatsu_rate > 0 || stats.uradora_rate > 0 ? `${stats.ippatsu_rate}/${stats.uradora_rate}%` : '—'],
              ].map(([lbl, val]) => (
                <div key={lbl} className="bg-black/30 border border-white/5 rounded-lg p-2">
                  <div className="text-[10px] text-stone-400">{lbl}</div>
                  <div className="text-sm font-bold font-mono text-stone-100 mt-0.5">{val}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Card B: Defense */}
          <div className="bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-sky-300">
              <Shield className="w-4 h-4" />
              防守与失点解剖
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              {[
                ['放铳率', fmtMetric(stats.deal_in_rate)],
                ['平均铳点', fmtMetric(stats.avg_deal_in_points, '点')],
                ['铳点损失', fmtMetric(stats.dealin_loss_ev, '点')],
                ['被炸率', stats.be_tsumo_mangan_rate > 0 ? fmtMetric(stats.be_tsumo_mangan_rate) : '—'],
                ['铳至立直', stats.deal_in_to_riichi_share > 0 ? fmtMetric(stats.deal_in_to_riichi_share) : '—'],
                ['铳至副露', stats.deal_in_to_call_share > 0 ? fmtMetric(stats.deal_in_to_call_share) : '—'],
                ['立直时铳', stats.deal_in_while_riichi_rate > 0 ? fmtMetric(stats.deal_in_while_riichi_rate) : '—'],
                ['副露时铳', stats.deal_in_while_open_rate > 0 ? fmtMetric(stats.deal_in_while_open_rate) : '—'],
              ].map(([lbl, val]) => (
                <div key={lbl} className="bg-black/30 border border-white/5 rounded-lg p-2">
                  <div className="text-[10px] text-stone-400">{lbl}</div>
                  <div className="text-sm font-bold font-mono text-stone-100 mt-0.5">{val}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Card C: Riichi Quality */}
          <div className="bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <TrendingUp className="w-4 h-4" />
              立直质量与先制压制
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              {[
                ['立直率', fmtMetric(stats.riichi_rate)],
                ['立直和率', fmtMetric(stats.riichi_win_rate)],
                ['立直铳率', stats.riichi_deal_in_rate > 0 ? fmtMetric(stats.riichi_deal_in_rate) : '—'],
                ['立直收支', stats.riichi_net_ev !== 0 ? `${stats.riichi_net_ev > 0 ? '+' : ''}${stats.riichi_net_ev}` : '—'],
                ['先制率', stats.first_riichi_rate > 0 ? fmtMetric(stats.first_riichi_rate) : '—'],
                ['追立率', stats.chase_riichi_rate > 0 ? fmtMetric(stats.chase_riichi_rate) : '—'],
                ['立直巡目', stats.avg_riichi_turn > 0 ? `${stats.avg_riichi_turn}巡` : '—'],
                ['立直好型', stats.riichi_good_shape_rate > 0 ? fmtMetric(stats.riichi_good_shape_rate) : '—'],
              ].map(([lbl, val]) => (
                <div key={lbl} className="bg-black/30 border border-white/5 rounded-lg p-2">
                  <div className="text-[10px] text-stone-400">{lbl}</div>
                  <div className="text-sm font-bold font-mono text-stone-100 mt-0.5">{val}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Card D: Calls & Draw */}
          <div className="bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-purple-300">
              <Award className="w-4 h-4" />
              副露效率与流局掌控
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              {[
                ['副露率', fmtMetric(stats.call_rate)],
                ['副露和率', stats.call_win_rate > 0 ? fmtMetric(stats.call_win_rate) : '—'],
                ['副露铳率', stats.call_deal_in_rate > 0 ? fmtMetric(stats.call_deal_in_rate) : '—'],
                ['流局率', stats.draw_rate > 0 ? fmtMetric(stats.draw_rate) : '—'],
                ['流局听牌', fmtMetric(stats.draw_tenpai_rate)],
                ['局收支', stats.avg_kyoku_delta !== 0 ? `${stats.avg_kyoku_delta > 0 ? '+' : ''}${stats.avg_kyoku_delta}` : '—'],
                ['被飞率', fmtMetric(stats.bust_rate)],
                ['风格定位', stats.playstyle.archetype.slice(0, 5)],
              ].map(([lbl, val]) => (
                <div key={lbl} className="bg-black/30 border border-white/5 rounded-lg p-2">
                  <div className="text-[10px] text-stone-400">{lbl}</div>
                  <div className="text-sm font-bold font-mono text-stone-100 mt-0.5 truncate" title={String(val)}>
                    {val}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ==================== 4. MULTI-ACCOUNT COMPARISON & MANAGEMENT ==================== */}
        <div className="bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <CloudDownload className="w-4 h-4 text-amber-400" />
                已关联数据源与多号横向对比（同平台可绑多个号，按局数/场数自动加权融合）
              </h3>
              <p className="text-[11px] text-stone-400 mt-0.5">
                勾选框控制每个账号是否参与上方合并统计；雀魂牌谱屋自动覆盖金/玉/王座，天凤 Nodocchi 自动覆盖一般~凤凰桌。
              </p>
            </div>
            <button
              type="button"
              onClick={() => openBindModal('majsoul')}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer"
            >
              + 添加雀魂 / 天凤账号
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-stone-400 text-[11px]">
                  <th className="py-2 px-2">纳入</th>
                  <th className="py-2 px-2">平台 / 账号</th>
                  <th className="py-2 px-2">段位 / R值</th>
                  <th className="py-2 px-2 text-right">场数</th>
                  <th className="py-2 px-2 text-right">均顺</th>
                  <th className="py-2 px-2 text-right">避四</th>
                  <th className="py-2 px-2 text-right">和牌 / 放铳</th>
                  <th className="py-2 px-2 text-right">立直 / 副露</th>
                  <th className="py-2 px-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {stats.accounts.map((acc) => {
                  const badge = SOURCE_BADGE[acc.platform] || SOURCE_BADGE.local;
                  return (
                    <tr key={acc.id} className={`${acc.enabled ? 'text-stone-100' : 'text-stone-500 opacity-60'}`}>
                      <td className="py-2.5 px-2">
                        {acc.platform === 'local' ? (
                          <span className="text-[10px] text-emerald-400 font-bold">内置</span>
                        ) : (
                          <input
                            type="checkbox"
                            checked={acc.enabled}
                            onChange={() => handleToggleAccount(acc)}
                            className="accent-emerald-500 cursor-pointer"
                          />
                        )}
                      </td>
                      <td className="py-2.5 px-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${badge.cls}`}>{badge.label}</span>
                          <span className="font-bold">{acc.label}</span>
                          {acc.source_type === 'manual' && (
                            <span className="text-[10px] px-1 rounded bg-white/10 text-stone-300">手动</span>
                          )}
                          {acc.source_type === 'majsoul_client' && (
                            <span className="text-[10px] px-1 rounded bg-emerald-500/20 text-emerald-300">网页全房</span>
                          )}
                          {acc.source_type === 'screenshot_ocr' && (
                            <span className="text-[10px] px-1 rounded bg-purple-500/20 text-purple-200">截图识别</span>
                          )}
                          {acc.profile_url && (
                            <a
                              href={acc.profile_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-400/30"
                              title="打开 Nodocchi 官方战绩页"
                            >
                              Nodocchi
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                        <div className="text-[10px] text-stone-500 mt-0.5 flex items-center gap-2">
                          <span>同步：{acc.last_synced_at || '—'}</span>
                          {acc.platform === 'tenhou' && (
                            <button
                              type="button"
                              onClick={() => openBindModal('tenhou', acc.nickname || acc.external_id)}
                              className="text-sky-400 hover:text-sky-300 underline cursor-pointer"
                            >
                              {acc.parsed_mjlog_count && acc.parsed_mjlog_count > 0
                                ? `已解析 ${acc.parsed_mjlog_count} 份 .mjlog（继续同步）`
                                : '导入 .mjlog 补齐官链与局内数据'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-amber-200 font-semibold">{acc.level_label || '—'}</td>
                      <td className="py-2.5 px-2 text-right font-mono">
                        {acc.total_matches.toLocaleString()}
                        {acc.total_kyokus > 0 && <div className="text-[10px] text-stone-500">{acc.total_kyokus}局</div>}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold">
                        {acc.total_matches > 0 ? acc.avg_rank.toFixed(2) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">
                        {acc.total_matches > 0 ? `${acc.last_avoid_rate}%` : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">
                        {acc.win_rate !== null ? `${acc.win_rate}% / ${acc.deal_in_rate}%` : <span className="text-stone-500">仅顺位</span>}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">
                        {acc.riichi_rate !== null ? `${acc.riichi_rate}% / ${acc.call_rate}%` : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        {acc.platform !== 'local' && (
                          <div className="inline-flex items-center gap-1.5">
                            {(acc.source_type === 'amae_koromo' || acc.source_type === 'nodocchi') && (
                              <button
                                type="button"
                                disabled={syncingId === acc.id}
                                onClick={() => handleSyncOne(acc)}
                                className="p-1 rounded bg-white/10 hover:bg-white/15 text-emerald-300 cursor-pointer"
                                title="同步最新战绩"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${syncingId === acc.id ? 'animate-spin' : ''}`} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteAccount(acc)}
                              className="p-1 rounded bg-white/5 hover:bg-red-500/20 text-stone-400 hover:text-red-300 cursor-pointer"
                              title="解绑账号"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* ==================== 5. UNIFIED RECENT MATCHES ==================== */}
        <div className="bg-[#0d1d19]/92 border border-white/10 rounded-2xl p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Award className="w-4 h-4 text-amber-400" />
              跨平台近期对局流（本地牌谱点开即 AI 复盘 · 天凤牌谱直达官链 & 一键导入 Mortal）
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setOnlyLinkedMatches(false)}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                  !onlyLinkedMatches ? 'bg-emerald-600 border-emerald-400 text-white font-bold' : 'bg-black/30 border-white/10 text-stone-300'
                }`}
              >
                全部（{stats.recent_matches.length}）
              </button>
              <button
                type="button"
                onClick={() => setOnlyLinkedMatches(true)}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                  onlyLinkedMatches ? 'bg-sky-600 border-sky-400 text-white font-bold' : 'bg-black/30 border-white/10 text-stone-300'
                }`}
              >
                仅看有牌谱/官链（{stats.recent_matches.filter((m) => Boolean(m.replay_id || m.external_url)).length}）
              </button>
            </div>
          </div>

          {/* Quick 1-click Tenhou replay URL -> Mortal AI Review bar */}
          <div className="flex flex-wrap items-center gap-2 bg-black/25 border border-white/10 rounded-xl px-3 py-2 text-xs">
            <span className="text-sky-300 font-semibold shrink-0">天凤牌谱直导 AI 复盘：</span>
            <input
              type="text"
              value={quickTenhouUrl}
              onChange={(e) => setQuickTenhouUrl(e.target.value)}
              placeholder="粘贴任意天凤牌谱链接或 ID（如 https://tenhou.net/0/?log=...），自动下载 .mjlog 并用 Mortal 复盘"
              className="flex-1 min-w-[220px] bg-black/40 border border-white/15 rounded-lg px-2.5 py-1 text-xs text-white font-mono"
            />
            <button
              type="button"
              disabled={!quickTenhouUrl.trim() || importingUrl !== null}
              onClick={() => handleImportTenhouToReview(quickTenhouUrl, stats.accounts.find((a) => a.platform === 'tenhou')?.nickname)}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold cursor-pointer shrink-0"
            >
              {importingUrl === quickTenhouUrl ? '下载解析中…' : '导入并复盘'}
            </button>
          </div>

          {(() => {
            const visibleMatches = (
              onlyLinkedMatches
                ? stats.recent_matches.filter((m) => Boolean(m.replay_id || m.external_url))
                : stats.recent_matches
            ).slice(0, 24);
            if (visibleMatches.length === 0) {
              return (
                <div className="text-xs text-stone-400 py-6 text-center">
                  {onlyLinkedMatches
                    ? '暂无带公开牌谱链接的对局（天凤官方仅向 Nodocchi 公开凤凰桌和役满局；点上方账号行的「导入 .mjlog」可一键补齐你的上级/特上桌官链）。'
                    : '暂无对局记录。你可以在本地开打，或点击右上角「绑定雀魂 / 天凤账号」拉取真实战绩！'}
                </div>
              );
            }
            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {visibleMatches.map((m, idx) => {
                  const badge = SOURCE_BADGE[m.source] || SOURCE_BADGE.local;
                  const isLocal = m.source === 'local' && Boolean(m.replay_id);
                  const isTenhouWithUrl = m.source === 'tenhou' && Boolean(m.external_url);
                  const isTenhouNoUrl = m.source === 'tenhou' && !m.external_url;
                  return (
                    <div
                      key={`${m.match_id}_${idx}`}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/10 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-semibold text-stone-100 truncate">
                          <span className={`px-1.5 py-0.2 rounded text-[10px] border shrink-0 ${badge.cls}`}>{badge.label}</span>
                          <span className="truncate">{m.account_label}</span>
                          <span className="text-stone-400 shrink-0">· {m.room_label}</span>
                        </div>
                        <div className="text-[11px] text-stone-400 mt-0.5">{m.created_at}</div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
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

                        {isLocal && m.replay_id && (
                          <button
                            type="button"
                            onClick={() => onOpenReview(m.replay_id!)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-500 text-[10px] font-bold text-white cursor-pointer"
                          >
                            <History className="w-3 h-3" />
                            AI 复盘
                          </button>
                        )}

                        {isTenhouWithUrl && m.external_url && (
                          <div className="inline-flex items-center gap-1">
                            <a
                              href={m.external_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-sky-600/80 hover:bg-sky-500 text-[10px] font-bold text-white"
                              title="在新标签页打开天凤官方牌谱回放"
                            >
                              官链
                              <ExternalLink className="w-3 h-3" />
                            </a>
                            <button
                              type="button"
                              disabled={importingUrl !== null}
                              onClick={() => handleImportTenhouToReview(m.external_url!, m.account_label)}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-500 disabled:opacity-40 text-[10px] font-bold text-white cursor-pointer"
                              title="自动下载官方 .mjlog 并用 Mortal 复盘"
                            >
                              {importingUrl === m.external_url ? '导入中…' : 'Mortal 复盘'}
                            </button>
                          </div>
                        )}

                        {isTenhouNoUrl && (
                          <button
                            type="button"
                            onClick={() => openBindModal('tenhou', m.account_label)}
                            className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-sky-500/20 border border-white/10 text-[10px] text-stone-400 hover:text-sky-300 cursor-pointer"
                            title="天凤官方不向 Nodocchi 公开非凤凰桌常规牌谱，点击可通过网页脚本或粘贴补齐官链"
                          >
                            补齐官链
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      </div>

      {showBindModal && (
        <AccountSyncModal
          initialTab={bindInitialTab}
          defaultTenhouName={bindTenhouName}
          onClose={() => setShowBindModal(false)}
          onChanged={() => loadStats(scope)}
        />
      )}
    </div>
  );
};
