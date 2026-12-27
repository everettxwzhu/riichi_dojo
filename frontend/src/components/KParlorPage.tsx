import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Coins,
  Loader2,
  Play,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { api } from '../api';
import {
  CODENAME_STYLE_OPTIONS,
  type EngineInfo,
  type KRulesConfig,
  type KSessionOverviewResponse,
  type KSessionRecord,
} from '../types';

interface KParlorPageProps {
  engines: EngineInfo[];
  onStartSession: (rules: KRulesConfig) => Promise<void> | void;
  onContinueSession: (sessionId: string) => Promise<void> | void;
}

const DEFAULT_RULES: KRulesConfig = {
  preset_id: 'k10_z2',
  rate_per_1000: 10,
  shugi_value: 20,
  shugi_open_aka: false,
  shugi_yakuman: true,
  uma: [30, 10, -10, -30],
  start_score: 25000,
  return_score: 30000,
  rounding: '5_down_6_up',
  tobi_bonus_pt: 10,
  table_fee_per_hanchan: 40,
  top_fee: 20,
  total_hanchans: 4,
  mode: '4p-red-half',
  rule_preset: 'majsoul',
  seat_engines: ['human', 'balanced', 'efficiency', 'balanced'],
  first_dealer_mode: 'random',
  random_first_dealer: true,
  codename_style: 'random',
  opponent_tier: 'parlor',
  ai_delay_ms: 680,
};

function fmtYen(n: number, withPlus = true): string {
  const abs = Math.abs(Math.round(n)).toLocaleString();
  if (n > 0) return `${withPlus ? '+' : ''}¥${abs}`;
  if (n < 0) return `-¥${abs}`;
  return '¥0';
}

const SessionChartSvg: React.FC<{ session: KSessionRecord }> = ({ session }) => {
  const hanchans = session.hanchans || [];
  if (hanchans.length === 0) return null;

  const netPts: number[] = [0];
  const grossPts: number[] = [0];
  let curNet = 0;
  let curGross = 0;
  for (const h of hanchans) {
    curNet += h.human_net_money;
    curGross += h.human_score_money + h.human_shugi_money;
    netPts.push(curNet);
    grossPts.push(curGross);
  }

  const allVals = [...netPts, ...grossPts, 0];
  const maxAbs = Math.max(100, ...allVals.map((v) => Math.abs(v)));
  const W = 440;
  const H = 132;
  const padX = 28;
  const padY = 18;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;
  const zeroY = padY + innerH / 2;

  const toX = (i: number) => padX + (innerW * i) / Math.max(1, netPts.length - 1);
  const toY = (v: number) => zeroY - (v / maxAbs) * (innerH / 2);

  const netPath = netPts.map((v, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`).join(' ');
  const grossPath = grossPts
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`)
    .join(' ');
  const finalNet = netPts[netPts.length - 1];

  return (
    <div className="bg-black/35 border border-white/10 rounded-xl p-3">
      <div className="flex items-center justify-between text-[11px] text-stone-400 mb-1.5">
        <span className="font-semibold text-stone-200">本节逐半庄模拟盈亏走势</span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-0.5 bg-amber-300/80 inline-block" />
            不含场代
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`w-3 h-0.5 inline-block ${finalNet >= 0 ? 'bg-emerald-400' : 'bg-red-400'}`}
            />
            扣场代净值
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[132px]">
        <line x1={padX} y1={zeroY} x2={W - padX} y2={zeroY} stroke="rgba(255,255,255,0.18)" strokeDasharray="4 4" />
        <text x={padX - 4} y={zeroY + 3} textAnchor="end" fill="#78716c" fontSize="9">
          0
        </text>
        <text x={padX - 4} y={padY + 4} textAnchor="end" fill="#6ee7b7" fontSize="9">
          +{maxAbs}
        </text>
        <text x={padX - 4} y={H - padY + 3} textAnchor="end" fill="#fca5a5" fontSize="9">
          -{maxAbs}
        </text>
        <path d={grossPath} fill="none" stroke="rgba(252,211,77,0.65)" strokeWidth="1.8" strokeDasharray="4 3" />
        <path
          d={netPath}
          fill="none"
          stroke={finalNet >= 0 ? '#34d399' : '#f87171'}
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {netPts.map((v, i) => (
          <g key={i}>
            <circle
              cx={toX(i)}
              cy={toY(v)}
              r={i === 0 ? 2.5 : 3.8}
              fill={v >= 0 ? '#34d399' : '#f87171'}
              stroke="#0a1612"
              strokeWidth="1.2"
            />
            <text x={toX(i)} y={H - 3} textAnchor="middle" fill="#a8a29e" fontSize="9">
              {i === 0 ? '开桌' : `第${i}庄`}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
};

export const KParlorPage: React.FC<KParlorPageProps> = ({
  engines,
  onStartSession,
  onContinueSession,
}) => {
  const available = useMemo(() => engines.filter((e) => e.available), [engines]);
  const availSet = useMemo(() => new Set(available.map((e) => e.id)), [available]);
  const mortalId = available.find((e) => e.id.startsWith('mortal'))?.id || 'balanced';
  const akoTenhou = availSet.has('akochan') ? 'akochan' : 'balanced';
  const akoTop = availSet.has('akochan_top') ? 'akochan_top' : mortalId;
  const akoBal = availSet.has('akochan_balanced') ? 'akochan_balanced' : akoTenhou;
  const mikiriC = availSet.has('mikiri_c') ? 'mikiri_c' : mortalId;
  const pxrId = availSet.has('pxr_7m') ? 'pxr_7m' : akoTenhou;
  const epsilonId = availSet.has('epsilon_prism') ? 'epsilon_prism' : akoTop;

  const [overview, setOverview] = useState<KSessionOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rules, setRules] = useState<KRulesConfig>(DEFAULT_RULES);
  const [showGuide, setShowGuide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const initEnginesRef = useRef(false);

  // Sync default seat models to real installed Mortal / Akochan engines once loaded
  useEffect(() => {
    if (!available.length) return;
    if (!initEnginesRef.current) {
      initEnginesRef.current = true;
      setRules((prev) => ({
        ...prev,
        seat_engines: ['human', mortalId, akoTenhou, akoTop],
      }));
      return;
    }
    setRules((prev) => {
      const cur = prev.seat_engines && prev.seat_engines.length === 4
        ? prev.seat_engines
        : ['human', mortalId, akoTenhou, akoTop];
      const next = cur.map((id, idx) => {
        if (idx === 0) return 'human';
        if (availSet.has(id)) return id;
        return idx === 2 ? akoTenhou : idx === 3 ? akoTop : mortalId;
      });
      return { ...prev, seat_engines: next };
    });
  }, [available, availSet, mortalId, akoTenhou, akoTop]);

  const applyEnginePreset = (preset: 'mix' | 'new_gen' | 'all_mortal' | 'all_ako' | 'casual') => {
    let seats: string[];
    if (preset === 'mix') {
      seats = ['human', mortalId, akoTenhou, akoTop];
    } else if (preset === 'new_gen') {
      seats = ['human', mikiriC, pxrId, epsilonId];
    } else if (preset === 'all_mortal') {
      seats = ['human', mortalId, mortalId, mortalId];
    } else if (preset === 'all_ako') {
      seats = ['human', akoTenhou, akoBal, akoTop];
    } else {
      seats = ['human', 'balanced', 'efficiency', 'tsumogiri'];
    }
    setRules((prev) => ({ ...prev, seat_engines: seats }));
  };

  const loadState = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getKSessionState();
      setOverview(data);
      if (data.history.length > 0 && !expandedHistoryId) {
        setExpandedHistoryId(data.history[0].session_id);
      }
    } catch (e) {
      setError(`加载模拟雀庄失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  // Quick illustrative preview for current rules
  const previewEst = useMemo(() => {
    const oka = ((rules.return_score - rules.start_score) * 4) / 1000;
    const uma1 = rules.uma[0] ?? 30;
    const uma4 = rules.uma[3] ?? -30;
    // Example 1st place at 40,000 pts
    const top1Pt = (40000 - rules.return_score) / 1000 + oka + uma1;
    const top1Money = Math.round(top1Pt * rules.rate_per_1000) - (rules.table_fee_per_hanchan + rules.top_fee);
    // Example 4th place at 15,000 pts
    const bot4Pt = (15000 - rules.return_score) / 1000 + uma4;
    const bot4Money = Math.round(bot4Pt * rules.rate_per_1000) - rules.table_fee_per_hanchan;
    // Pure guaranteed table fees for 1 full session
    const minFees = rules.table_fee_per_hanchan * rules.total_hanchans;
    const tableTotalRake = (rules.table_fee_per_hanchan * 4 + rules.top_fee) * rules.total_hanchans;
    // Example 3-chip tsumo (一发+赤+里1)
    const tsumo3Chip = rules.shugi_value * 3 * 3;
    return { top1Money, bot4Money, minFees, tableTotalRake, tsumo3Chip };
  }, [rules]);

  const handleApplyPreset = (presetRules: KRulesConfig) => {
    setRules((prev) => ({
      ...presetRules,
      seat_engines: prev.seat_engines,
      first_dealer_mode: prev.first_dealer_mode ?? 'random',
      random_first_dealer: prev.random_first_dealer ?? true,
      codename_style: prev.codename_style ?? 'random',
      ai_delay_ms: prev.ai_delay_ms,
    }));
  };

  const handleLaunchNew = async () => {
    setBusy(true);
    setError('');
    try {
      await onStartSession(rules);
    } catch (e) {
      setError(`开桌失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleContinue = async (sessionId: string) => {
    setBusy(true);
    setError('');
    try {
      await onContinueSession(sessionId);
    } catch (e) {
      setError(`继续本节失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleFinishEarly = async (sessionId: string) => {
    setBusy(true);
    try {
      const res = await api.finishKSession(sessionId);
      setExpandedHistoryId(res.session.session_id);
      await loadState();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHistory = async (sessionId: string) => {
    await api.deleteKSessionHistory(sessionId);
    await loadState();
  };

  const active = overview?.active_session || null;
  const lifetime = overview?.lifetime;

  return (
    <div className="flex-1 overflow-y-auto tenhou-felt">
      <div className="max-w-[1140px] mx-auto px-6 py-7 space-y-6">
        {/* === HERO BANNER === */}
        <div className="relative overflow-hidden rounded-2xl border border-amber-400/45 bg-gradient-to-br from-[#191108]/95 via-[#0f1c17]/95 to-[#091814]/95 px-6 py-5 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="space-y-1.5 max-w-[640px]">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-500/20 text-emerald-200 border border-emerald-400/45">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  100% 纯虚拟筹码 · 零真钱 · 不计入生涯排位
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] bg-amber-500/15 text-amber-200 border border-amber-400/35">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  理性体验方差 · 远离线下赌博
                </span>
              </div>
              <h1 className="text-2xl font-black tracking-wide text-amber-200 flex items-center gap-2">
                <Coins className="w-6 h-6 text-amber-400" />
                模拟雀庄 · 线上打K体验场
              </h1>
              <p className="text-xs text-stone-300 leading-relaxed">
                完整还原线下雀庄「一节连打多半庄」的真实精算规则（K5 / K10 / 祝仪 / 马点 / 返点 / 五舍六入 / 击飞赏 / 场代抽水）。
                让你在本地零成本感受打K的刺激波动与真实抽水损耗——看清账单，稳住心态，远离现实赌局。
              </p>
            </div>

            {/* Lifetime Virtual Ledger Card */}
            {lifetime && (
              <div className="bg-black/45 border border-white/15 rounded-xl px-4 py-3 min-w-[250px] space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-stone-400">
                  <span className="font-semibold text-stone-200">历史模拟打K总账</span>
                  <span>
                    {lifetime.total_sessions} 节 · {lifetime.total_hanchans} 半庄
                  </span>
                </div>
                <div
                  className={`text-2xl font-black font-mono ${
                    lifetime.total_net_money >= 0 ? 'text-emerald-300' : 'text-red-400'
                  }`}
                >
                  {fmtYen(lifetime.total_net_money)}
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-stone-400 pt-1 border-t border-white/10 gap-2">
                  <span>牌点 {fmtYen(lifetime.total_score_money)}</span>
                  <span>祝仪 {fmtYen(lifetime.total_shugi_money)}</span>
                  <span className="text-amber-300">场代 -¥{lifetime.total_fees.toLocaleString()}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* === ACTIVE MID-SESSION BANNER === */}
        {active && active.status !== 'finished' && (
          <div className="rounded-2xl border border-amber-400/65 bg-gradient-to-r from-amber-950/75 via-[#13241c]/95 to-emerald-950/80 p-5 shadow-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-amber-400 text-stone-950 text-[11px] font-black">
                    进行中的一节
                  </span>
                  <span className="text-sm font-black text-amber-100">{active.rules_label}</span>
                  <span className="text-xs text-emerald-200">
                    已完成 {active.hanchans.length} / {active.rules.total_hanchans} 个
                    {active.rules.mode === '4p-red-east' ? '东风' : '半庄'}
                  </span>
                </div>
                <div className="text-xs font-mono text-stone-300 flex flex-wrap gap-3">
                  <span>
                    当前净盈亏：
                    <strong className={active.cumulative_net_money >= 0 ? 'text-emerald-300' : 'text-red-400'}>
                      {fmtYen(active.cumulative_net_money)}
                    </strong>
                  </span>
                  <span>牌点 {fmtYen(active.cumulative_score_money)}</span>
                  <span>祝仪 {fmtYen(active.cumulative_shugi_money)}</span>
                  <span className="text-amber-300">已交场代 -¥{active.cumulative_fees}</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleContinue(active.session_id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-black text-xs bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-stone-950 shadow-lg cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {active.current_game_id
                    ? `回到第 ${active.current_hanchan_index} 庄牌桌`
                    : `继续第 ${active.hanchans.length + 1} / ${active.rules.total_hanchans} 庄`}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleFinishEarly(active.session_id)}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 border border-white/15 text-stone-200 cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  提前结账离桌
                </button>
              </div>
            </div>
          </div>
        )}

        {/* === RULES EXPLAINER ACCORDION === */}
        <div className="bg-[#091c17]/90 border border-[#245c4e]/75 rounded-2xl overflow-hidden shadow-xl">
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-white/5 cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <BookOpen className="w-4 h-4 text-amber-300" />
              <span className="text-sm font-bold text-stone-100">
                线下「打K」规矩速查：K10 祝2、马点、返点、五舍六入、场代是什么意思？
              </span>
            </div>
            {showGuide ? (
              <ChevronUp className="w-4 h-4 text-stone-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-stone-400" />
            )}
          </button>

          {showGuide && (
            <div className="px-5 pb-5 pt-2 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs text-stone-300 leading-relaxed">
              <div className="bg-black/30 rounded-xl p-3.5 border border-white/10 space-y-1">
                <div className="font-bold text-amber-200">1. K5 / K10 / K20（千点底注）</div>
                <p>
                  K 代表「千点（1,000 点）」。<strong className="text-white">K10（日本称点ピン）</strong>就是每 1,000 点 = ¥10（1 万点 = ¥100）；
                  <strong className="text-white">K5</strong> 是每 1,000 点 = ¥5。
                </p>
              </div>
              <div className="bg-black/30 rounded-xl p-3.5 border border-white/10 space-y-1">
                <div className="font-bold text-amber-200">2. 祝2 / 祝5（祝仪筹码）</div>
                <p>
                  和牌时额外按枚现结的彩头：<strong className="text-white">一发 +1 枚、每张赤宝 +1 枚、每张里宝 +1 枚</strong>（役满常见荣和 10 枚 / 自摸每家 5 枚）。
                  K10 祝2 = 每枚 ¥20。最关键：<strong className="text-amber-300">自摸是三家各给</strong>（中 3 枚祝仪直接收 9 枚 = ¥180！），方差极大！
                </p>
              </div>
              <div className="bg-black/30 rounded-xl p-3.5 border border-white/10 space-y-1">
                <div className="font-bold text-amber-200">3. 返点（Oka）与顺位马点（Uma）</div>
                <p>
                  常见 25,000 起点 / 30,000 返点（每家先交 5,000 点共 <strong className="text-white">+20pt 归一位</strong>），再叠加顺位马点（如{' '}
                  <strong className="text-white">10-30</strong>：1位 +30 / 2位 +10 / 3位 -10 / 4位 -30）。所以吃一位自带 +50pt（K10 就是 +¥500），吃四自带 -35pt。
                </p>
              </div>
              <div className="bg-black/30 rounded-xl p-3.5 border border-white/10 space-y-1">
                <div className="font-bold text-amber-200">4. 五舍六入、击飞赏与场代抽水</div>
                <p>
                  终局分按千点「五舍六入」取整（如 32,500→+2pt，32,600→+3pt，一位补平差额）；把人打到负分收 <strong className="text-white">击飞赏 +10pt</strong>；
                  更狠的是每半庄每人交 <strong className="text-red-300">场代（桌费 ¥20~60）+ 一位头赏</strong>，长期下来绝大部分玩家都在给雀庄打工！
                </p>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-xl bg-red-950/75 border border-red-500/50 px-4 py-3 text-xs text-red-200">
            {error}
          </div>
        )}

        {/* === NEW K-SESSION BUILDER === */}
        <div className="bg-[#091c17]/92 border border-[#245c4e]/75 rounded-2xl p-5 shadow-2xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-stone-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              开启新一节模拟打K
            </h2>
            <span className="text-xs text-stone-400">先选常见线下雀庄预设，也可以自由微调每一条细则</span>
          </div>

          {/* Presets */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(overview?.presets || []).map((p) => {
              const selected = rules.preset_id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleApplyPreset(p.rules)}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                    selected
                      ? 'bg-amber-950/55 border-amber-400 ring-1 ring-amber-400/50 shadow-lg'
                      : 'bg-black/30 border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-black text-amber-200">{p.name}</span>
                  </div>
                  <div className="text-[10px] inline-block mt-1 px-1.5 py-0.5 rounded bg-white/5 text-emerald-300 border border-white/10">
                    {p.tag}
                  </div>
                  <p className="text-[11px] text-stone-400 mt-2 leading-snug">{p.summary}</p>
                </button>
              );
            })}
          </div>

          {/* Fine-Grained Rule Knobs */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-white/10 text-xs">
            {/* Col 1: Rate & Shugi */}
            <div className="space-y-3 bg-black/25 rounded-xl p-3.5 border border-white/10">
              <div className="font-bold text-amber-200">底注 & 祝仪规则</div>
              <div>
                <div className="text-[11px] text-stone-400 mb-1">千点底注（每 1,000 点）</div>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 5, 10, 20].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRules((prev) => ({ ...prev, preset_id: 'custom', rate_per_1000: r }))}
                      className={`px-2.5 py-1 rounded-md font-mono font-bold border cursor-pointer ${
                        rules.rate_per_1000 === r
                          ? 'bg-amber-500 text-stone-950 border-amber-300'
                          : 'bg-black/35 text-stone-300 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      K{r} (¥{r})
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-stone-400 mb-1">单枚祝仪金额（一发 / 赤宝 / 里宝）</div>
                <div className="flex flex-wrap gap-1.5">
                  {[0, 10, 20, 50, 100].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setRules((prev) => ({ ...prev, preset_id: 'custom', shugi_value: v }))}
                      className={`px-2.5 py-1 rounded-md font-mono font-bold border cursor-pointer ${
                        rules.shugi_value === v
                          ? 'bg-amber-500 text-stone-950 border-amber-300'
                          : 'bg-black/35 text-stone-300 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      {v === 0 ? '无祝仪' : `¥${v}`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer text-stone-300">
                  <input
                    type="checkbox"
                    checked={rules.shugi_open_aka}
                    onChange={(e) =>
                      setRules((prev) => ({ ...prev, preset_id: 'custom', shugi_open_aka: e.target.checked }))
                    }
                    className="accent-amber-400"
                  />
                  <span>副露（鸣牌）赤宝牌也算祝仪</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-stone-300">
                  <input
                    type="checkbox"
                    checked={rules.shugi_yakuman}
                    onChange={(e) =>
                      setRules((prev) => ({ ...prev, preset_id: 'custom', shugi_yakuman: e.target.checked }))
                    }
                    className="accent-amber-400"
                  />
                  <span>役满祝仪（荣和 10 枚 / 自摸每家 5 枚）</span>
                </label>
              </div>
            </div>

            {/* Col 2: Uma, Oka, Rounding, Tobi, Fees */}
            <div className="space-y-3 bg-black/25 rounded-xl p-3.5 border border-white/10">
              <div className="font-bold text-amber-200">马点 / 返点 / 场代抽水</div>
              <div>
                <div className="text-[11px] text-stone-400 mb-1">顺位马点（Uma）</div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['5-10', [10, 5, -5, -10]],
                      ['10-20', [20, 10, -10, -20]],
                      ['10-30', [30, 10, -10, -30]],
                    ] as [string, number[]][]
                  ).map(([label, uma]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setRules((prev) => ({ ...prev, preset_id: 'custom', uma }))}
                      className={`px-2.5 py-1 rounded-md font-mono font-bold border cursor-pointer ${
                        rules.uma[0] === uma[0] && rules.uma[1] === uma[1]
                          ? 'bg-emerald-600 text-white border-emerald-400'
                          : 'bg-black/35 text-stone-300 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[11px] text-stone-400 mb-1">返点（Oka）</div>
                  <div className="flex gap-1">
                    {[25000, 30000].map((ret) => (
                      <button
                        key={ret}
                        type="button"
                        onClick={() => setRules((prev) => ({ ...prev, preset_id: 'custom', return_score: ret }))}
                        className={`flex-1 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                          rules.return_score === ret
                            ? 'bg-emerald-600 text-white border-emerald-400'
                            : 'bg-black/35 text-stone-300 border-white/10'
                        }`}
                      >
                        {ret === 30000 ? '3万返(+20)' : '无返点'}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-stone-400 mb-1">千点取整</div>
                  <div className="flex gap-1">
                    {(
                      [
                        ['5_down_6_up', '五舍六入'],
                        ['exact', '精确'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setRules((prev) => ({ ...prev, preset_id: 'custom', rounding: k }))}
                        className={`flex-1 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                          rules.rounding === k
                            ? 'bg-emerald-600 text-white border-emerald-400'
                            : 'bg-black/35 text-stone-300 border-white/10'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[11px] text-stone-400 mb-1">每半庄场代 (¥)</div>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    step={10}
                    value={rules.table_fee_per_hanchan}
                    onChange={(e) =>
                      setRules((prev) => ({
                        ...prev,
                        preset_id: 'custom',
                        table_fee_per_hanchan: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full bg-black/45 border border-white/15 rounded-md px-2.5 py-1 font-mono text-stone-100"
                  />
                </div>
                <div>
                  <div className="text-[11px] text-stone-400 mb-1">一位头赏场代 (¥)</div>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    step={10}
                    value={rules.top_fee}
                    onChange={(e) =>
                      setRules((prev) => ({
                        ...prev,
                        preset_id: 'custom',
                        top_fee: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full bg-black/45 border border-white/15 rounded-md px-2.5 py-1 font-mono text-stone-100"
                  />
                </div>
              </div>
            </div>

            {/* Col 3: Session Length, Mode, First Dealer & Live Risk Preview */}
            <div className="space-y-3 bg-black/25 rounded-xl p-3.5 border border-white/10 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="font-bold text-amber-200">本节长度 & 起家规则</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[11px] text-stone-400 mb-1">一节局数</div>
                    <div className="flex gap-1">
                      {[2, 4, 6, 8].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setRules((prev) => ({ ...prev, total_hanchans: n }))}
                          className={`flex-1 py-1 rounded font-mono font-bold border cursor-pointer ${
                            rules.total_hanchans === n
                              ? 'bg-emerald-600 text-white border-emerald-400'
                              : 'bg-black/35 text-stone-300 border-white/10'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-stone-400 mb-1">单庄赛制</div>
                    <div className="flex gap-1">
                      {(
                        [
                          ['4p-red-half', '半庄'],
                          ['4p-red-east', '东风(快)'],
                        ] as const
                      ).map(([m, lbl]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setRules((prev) => ({ ...prev, mode: m }))}
                          className={`flex-1 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                            rules.mode === m
                              ? 'bg-emerald-600 text-white border-emerald-400'
                              : 'bg-black/35 text-stone-300 border-white/10'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-stone-400 mb-1">起家分配（不固定东起）</div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['random', '每庄随机'],
                        ['rotate', '轮流东南西北'],
                        ['fixed_east', '固定东起'],
                      ] as const
                    ).map(([mode, lbl]) => {
                      const activeMode = rules.first_dealer_mode ?? 'random';
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            setRules((prev) => ({
                              ...prev,
                              first_dealer_mode: mode,
                              random_first_dealer: mode === 'random',
                            }))
                          }
                          className={`py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                            activeMode === mode
                              ? 'bg-emerald-600 text-white border-emerald-400'
                              : 'bg-black/35 text-stone-300 border-white/10'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-stone-400 mb-1">
                    <span>AI 出牌节奏</span>
                    <span className="font-mono text-stone-300">{rules.ai_delay_ms} ms</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        [380, '较快'],
                        [680, '标准'],
                        [1050, '舒缓'],
                      ] as const
                    ).map(([ms, lbl]) => (
                      <button
                        key={ms}
                        type="button"
                        onClick={() => setRules((prev) => ({ ...prev, ai_delay_ms: ms }))}
                        className={`py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                          rules.ai_delay_ms === ms
                            ? 'bg-emerald-600 text-white border-emerald-400'
                            : 'bg-black/35 text-stone-300 border-white/10'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Risk Preview Box */}
              <div className="rounded-lg bg-amber-950/35 border border-amber-500/35 px-3 py-2 text-[11px] space-y-1">
                <div className="font-bold text-amber-200 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  本配置波动试算（纯虚拟）
                </div>
                <div className="flex justify-between font-mono">
                  <span className="text-stone-400">吃一 (40,000点) 约赚：</span>
                  <span className="text-emerald-300 font-bold">{fmtYen(previewEst.top1Money)}</span>
                </div>
                <div className="flex justify-between font-mono">
                  <span className="text-stone-400">吃四 (15,000点) 约亏：</span>
                  <span className="text-red-400 font-bold">{fmtYen(previewEst.bot4Money)}</span>
                </div>
                {rules.shugi_value > 0 && (
                  <div className="flex justify-between font-mono">
                    <span className="text-stone-400">自摸 3 枚祝仪一把：</span>
                    <span className="text-amber-300 font-bold">+¥{previewEst.tsumo3Chip.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between font-mono pt-0.5 border-t border-white/10">
                  <span className="text-stone-400">一节保底场代（全桌抽水）：</span>
                  <span className="text-orange-300 font-bold">
                    -¥{previewEst.minFees}（全桌 ¥{previewEst.tableTotalRake}）
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Opponents Engine Picker — identical to regular LobbyPage */}
          <div className="space-y-2.5 pt-3 border-t border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-xs font-bold text-amber-200">对手引擎配置（与常规对局同款）</span>
                <select
                  value={rules.codename_style || 'random'}
                  onChange={(e) => setRules((prev) => ({ ...prev, codename_style: e.target.value }))}
                  className="bg-[#152520] border border-white/15 rounded-md px-2 py-0.5 text-[11px] text-stone-200"
                  title="四家代号风格"
                >
                  {CODENAME_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      代号：{opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
                <button
                  type="button"
                  onClick={() => applyEnginePreset('new_gen')}
                  className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 cursor-pointer"
                >
                  新开源三雄
                </button>
                <button
                  type="button"
                  onClick={() => applyEnginePreset('mix')}
                  className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-emerald-200 cursor-pointer"
                >
                  强力混战
                </button>
                <button
                  type="button"
                  onClick={() => applyEnginePreset('all_mortal')}
                  className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
                >
                  全员 Mortal
                </button>
                <button
                  type="button"
                  onClick={() => applyEnginePreset('all_ako')}
                  className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
                >
                  全员 Akochan
                </button>
                <button
                  type="button"
                  onClick={() => applyEnginePreset('casual')}
                  className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-400 cursor-pointer"
                >
                  轻松练习
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(
                [
                  [0, '自家（按起家规则分风）'],
                  [1, '下家'],
                  [2, '对家'],
                  [3, '上家'],
                ] as const
              ).map(([seat, label]) => {
                const curSeats =
                  rules.seat_engines && rules.seat_engines.length === 4
                    ? rules.seat_engines
                    : ['human', mortalId, akoTenhou, akoTop];
                return (
                  <div key={seat} className="bg-black/30 border border-white/10 rounded-xl p-2.5">
                    <div className="text-[11px] text-stone-400 mb-1.5">{label}</div>
                    {seat === 0 ? (
                      <div className="text-xs font-bold text-emerald-300 py-1">你（亲自出牌）</div>
                    ) : (
                      <select
                        value={curSeats[seat]}
                        onChange={(e) => {
                          const next = [...curSeats];
                          next[seat] = e.target.value;
                          setRules((prev) => ({ ...prev, seat_engines: next }));
                        }}
                        className="w-full bg-[#122520] border border-white/15 rounded-lg px-2 py-1 text-xs text-stone-100"
                      >
                        {available.map((eng) => (
                          <option key={eng.id} value={eng.id}>
                            {eng.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleLaunchNew}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl font-black text-sm text-stone-950 bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 hover:from-amber-200 hover:to-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.28)] cursor-pointer disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
              开桌体验本节（{rules.total_hanchans} 个{rules.mode === '4p-red-east' ? '东风' : '半庄'} · 纯虚拟）
            </button>
          </div>
        </div>

        {/* === HISTORY LEDGER & ANTI-GAMBLING INSIGHTS === */}
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-base font-black text-stone-100 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-400" />
              历史模拟打K账单（{overview?.history.length ?? 0} 节）
            </h2>
          </div>

          {loading && !overview ? (
            <div className="py-10 flex items-center justify-center gap-2 text-stone-400 text-xs">
              <Loader2 className="w-4 h-4 animate-spin" />
              加载历史模拟账本中…
            </div>
          ) : !overview || overview.history.length === 0 ? (
            <div className="rounded-2xl bg-[#091c17]/75 border border-white/10 px-6 py-10 text-center text-xs text-stone-400">
              还没有已结账的模拟打K记录。选一套规则开桌打完一节，看看祝仪方差和场代抽水到底有多真实！
            </div>
          ) : (
            <div className="space-y-3">
              {overview.history.map((sess) => {
                const open = expandedHistoryId === sess.session_id;
                const won = sess.cumulative_net_money >= 0;
                return (
                  <div
                    key={sess.session_id}
                    className="rounded-2xl bg-[#091c17]/92 border border-white/12 overflow-hidden shadow-xl"
                  >
                    <div
                      onClick={() => setExpandedHistoryId(open ? null : sess.session_id)}
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/5 cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
                            won
                              ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                              : 'bg-red-500/15 border-red-400/40 text-red-400'
                          }`}
                        >
                          {won ? <TrendingUp className="w-5 h-5" /> : <TrendingDown className="w-5 h-5" />}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-stone-100">{sess.rules_label}</span>
                            <span className="text-[11px] px-2 py-0.5 rounded bg-white/5 text-stone-300 border border-white/10">
                              {sess.hanchans.length} / {sess.rules.total_hanchans} 庄
                            </span>
                            <span className="text-[11px] text-stone-500">{sess.created_at}</span>
                          </div>
                          <div className="text-[11px] font-mono text-stone-400 mt-0.5 flex flex-wrap gap-3">
                            <span>牌点 {fmtYen(sess.cumulative_score_money)}</span>
                            <span>
                              祝仪 {sess.cumulative_shugi_chips >= 0 ? '+' : ''}
                              {sess.cumulative_shugi_chips}枚 ({fmtYen(sess.cumulative_shugi_money)})
                            </span>
                            <span className="text-amber-300">场代 -¥{sess.cumulative_fees}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <div
                            className={`text-lg font-black font-mono ${
                              won ? 'text-emerald-300' : 'text-red-400'
                            }`}
                          >
                            {fmtYen(sess.cumulative_net_money)}
                          </div>
                          <div className="text-[10px] text-stone-500">扣场代净盈亏</div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteHistory(sess.session_id);
                          }}
                          className="p-1.5 rounded-lg text-stone-500 hover:text-red-300 hover:bg-red-950/50 cursor-pointer"
                          title="删除此条记录"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {open && (
                      <div className="px-5 pb-5 pt-3 border-t border-white/10 space-y-4">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          <SessionChartSvg session={sess} />

                          {/* Anti-Gambling Reality Check */}
                          {sess.insight && (
                            <div className="rounded-xl bg-amber-950/30 border border-amber-400/35 p-3.5 space-y-2">
                              <div className="text-xs font-black text-amber-200 flex items-center gap-1.5">
                                <ShieldAlert className="w-4 h-4 text-amber-400" />
                                防上头冷静账单
                              </div>
                              <div className="text-xs font-bold text-stone-100">{sess.insight.headline}</div>
                              <ul className="space-y-1 text-[11px] text-stone-300 leading-relaxed list-disc pl-4">
                                {sess.insight.bullets.map((b, i) => (
                                  <li key={i}>{b}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>

                        {/* Per-Hanchan Breakdown Table */}
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="text-[11px] text-stone-400 border-b border-white/10">
                                <th className="py-1.5 px-2">场次</th>
                                <th className="py-1.5 px-2">顺位</th>
                                <th className="py-1.5 px-2 text-right">终局分</th>
                                <th className="py-1.5 px-2 text-right">精算 pt</th>
                                <th className="py-1.5 px-2 text-right">牌点盈亏</th>
                                <th className="py-1.5 px-2 text-right">祝仪</th>
                                <th className="py-1.5 px-2 text-right">场代</th>
                                <th className="py-1.5 px-2 text-right">本庄净值</th>
                              </tr>
                            </thead>
                            <tbody className="font-mono">
                              {sess.hanchans.map((h) => (
                                <tr key={h.hanchan_index} className="border-b border-white/5">
                                  <td className="py-1.5 px-2 text-stone-300">第 {h.hanchan_index} 庄</td>
                                  <td className="py-1.5 px-2">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                        h.human_rank === 1
                                          ? 'bg-amber-400/25 text-amber-200'
                                          : h.human_rank === 4
                                            ? 'bg-red-500/25 text-red-300'
                                            : 'bg-white/5 text-stone-300'
                                      }`}
                                    >
                                      {h.human_rank} 位
                                    </span>
                                  </td>
                                  <td className="py-1.5 px-2 text-right text-stone-200">
                                    {h.human_score.toLocaleString()}
                                  </td>
                                  <td
                                    className={`py-1.5 px-2 text-right ${
                                      h.human_total_pt >= 0 ? 'text-emerald-300' : 'text-red-400'
                                    }`}
                                  >
                                    {h.human_total_pt >= 0 ? '+' : ''}
                                    {h.human_total_pt}
                                  </td>
                                  <td
                                    className={`py-1.5 px-2 text-right ${
                                      h.human_score_money >= 0 ? 'text-emerald-300' : 'text-red-400'
                                    }`}
                                  >
                                    {fmtYen(h.human_score_money)}
                                  </td>
                                  <td
                                    className={`py-1.5 px-2 text-right ${
                                      h.human_shugi_money > 0
                                        ? 'text-amber-300'
                                        : h.human_shugi_money < 0
                                          ? 'text-orange-300'
                                          : 'text-stone-500'
                                    }`}
                                  >
                                    {h.human_shugi_chips === 0
                                      ? '0'
                                      : `${h.human_shugi_chips > 0 ? '+' : ''}${h.human_shugi_chips}枚 (${fmtYen(h.human_shugi_money)})`}
                                  </td>
                                  <td className="py-1.5 px-2 text-right text-amber-300/80">
                                    -¥{h.human_table_fee}
                                  </td>
                                  <td
                                    className={`py-1.5 px-2 text-right font-bold ${
                                      h.human_net_money >= 0 ? 'text-emerald-300' : 'text-red-400'
                                    }`}
                                  >
                                    {fmtYen(h.human_net_money)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
