import React, { useEffect, useRef, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Coins,
  Cpu,
  Eye,
  History,
  Play,
  RotateCw,
  Shield,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
} from 'lucide-react';
import { api } from '../api';
import {
  CODENAME_STYLE_OPTIONS,
  type EngineInfo,
  type GameConfig,
  type LeagueRuleId,
  type ReplayMeta,
  type ResumableGameInfo,
} from '../types';
import { TileSvg } from './TileSvg';

export interface StartMatchOptions {
  config: GameConfig;
  showHelpers: boolean;
  showCoachDrawer: boolean;
}

interface LobbyPageProps {
  engines: EngineInfo[];
  onStartMatch: (opts: StartMatchOptions) => void;
  onResumeMatch: () => Promise<void> | void;
  onOpenReview: (replayId?: string) => void;
  onOpenModels: () => void;
  onOpenLeague: () => void;
  onOpenArcade: () => void;
  onOpenParlor: () => void;
}

type PlayMode = 'pure' | 'coach' | 'spectate';

export const LobbyPage: React.FC<LobbyPageProps> = ({
  engines,
  onStartMatch,
  onResumeMatch,
  onOpenReview,
  onOpenModels,
  onOpenLeague,
  onOpenArcade,
  onOpenParlor,
}) => {
  const available = engines.filter((e) => e.available);
  const availSet = new Set(available.map((e) => e.id));

  const mortalId = available.find((e) => e.id.startsWith('mortal'))?.id || 'balanced';
  const akoTenhou = availSet.has('akochan') ? 'akochan' : 'balanced';
  const akoTop = availSet.has('akochan_top') ? 'akochan_top' : mortalId;
  const akoBal = availSet.has('akochan_balanced') ? 'akochan_balanced' : akoTenhou;
  const mikiriC = availSet.has('mikiri_c') ? 'mikiri_c' : mortalId;
  const pxrId = availSet.has('pxr_7m') ? 'pxr_7m' : akoTenhou;
  const epsilonId = availSet.has('epsilon_prism') ? 'epsilon_prism' : akoTop;

  const [playMode, setPlayMode] = useState<PlayMode>('pure');
  const [ruleMode, setRuleMode] = useState<'4p-red-east' | '4p-red-half' | '4p-red-single'>('4p-red-half');
  const [rulePreset, setRulePreset] = useState<LeagueRuleId>('tenhou');
  const [randomFirstDealer, setRandomFirstDealer] = useState<boolean>(true);
  const [seatEngines, setSeatEngines] = useState<string[]>([
    mortalId,
    mortalId,
    akoTenhou,
    akoTop,
  ]);
  const [coachEngine, setCoachEngine] = useState<string>(mortalId);
  const [coachDisplay, setCoachDisplay] = useState<'live' | 'peek'>('live');
  const [aiDelayMs, setAiDelayMs] = useState<number>(680);
  const [codenameStyle, setCodenameStyle] = useState<string>('random');
  const [recentReplays, setRecentReplays] = useState<ReplayMeta[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [resumable, setResumable] = useState<ResumableGameInfo | null>(null);
  const [resuming, setResuming] = useState(false);

  const initializedRef = useRef(false);

  // Set real Mortal + Akochan defaults once engines list loads
  useEffect(() => {
    if (!available.length) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      setSeatEngines([mortalId, mortalId, akoTenhou, akoTop]);
      setCoachEngine(mortalId);
      return;
    }
    setSeatEngines((prev) =>
      prev.map((id, idx) => {
        if (availSet.has(id)) return id;
        return idx === 2 ? akoTenhou : idx === 3 ? akoTop : mortalId;
      }),
    );
    if (!availSet.has(coachEngine)) {
      setCoachEngine(mortalId);
    }
  }, [engines]);

  useEffect(() => {
    api.listReplays().then((list) => setRecentReplays(list.slice(0, 6))).catch(() => {});
    api.getResumableGame().then((res) => setResumable(res.resumable)).catch(() => {});
  }, []);

  const handleResumeClick = async () => {
    setResuming(true);
    try {
      await onResumeMatch();
    } finally {
      setResuming(false);
    }
  };

  const handleDiscardResumable = async () => {
    try {
      await api.discardResumableGame();
      setResumable(null);
    } catch {
      // ignore
    }
  };

  const handleDeleteReplay = async (e: React.MouseEvent, replayId: string) => {
    e.stopPropagation();
    if (confirmDeleteId !== replayId) {
      setConfirmDeleteId(replayId);
      return;
    }
    try {
      await api.deleteReplay(replayId);
      setConfirmDeleteId(null);
      const list = await api.listReplays();
      setRecentReplays(list.slice(0, 6));
    } catch {
      setConfirmDeleteId(null);
    }
  };

  const applyPreset = (preset: 'mix' | 'new_gen' | 'all_mortal' | 'all_ako' | 'casual') => {
    if (preset === 'mix') {
      setSeatEngines([mortalId, mortalId, akoTenhou, akoTop]);
    } else if (preset === 'new_gen') {
      setSeatEngines([mikiriC, mikiriC, pxrId, epsilonId]);
    } else if (preset === 'all_mortal') {
      setSeatEngines([mortalId, mortalId, mortalId, mortalId]);
    } else if (preset === 'all_ako') {
      setSeatEngines([akoBal, akoTenhou, akoBal, akoTop]);
    } else {
      setSeatEngines(['balanced', 'balanced', 'efficiency', 'tsumogiri']);
    }
  };

  const handleLaunch = () => {
    const isSpectate = playMode === 'spectate';
    const isCoach = playMode === 'coach';
    const finalSeats = isSpectate
      ? seatEngines
      : ['human', seatEngines[1], seatEngines[2], seatEngines[3]];

    onStartMatch({
      config: {
        mode: ruleMode,
        rule_preset: rulePreset,
        random_first_dealer: randomFirstDealer,
        human_seat: isSpectate ? -1 : 0,
        seat_engines: finalSeats,
        coach_engine: coachEngine,
        coach_mode: isCoach ? coachDisplay : 'off',
        ai_delay_ms: aiDelayMs,
        codename_style: codenameStyle,
      },
      showHelpers: isCoach,
      showCoachDrawer: isCoach,
    });
  };

  const readyAiEngines = engines.filter((e) => e.kind !== 'builtin' && e.available);
  const readyFamilies = new Set(readyAiEngines.map((e) => e.kind)).size;

  return (
    <div className="flex-1 overflow-y-auto tenhou-felt">
      <div className="max-w-[1040px] mx-auto px-6 py-7 space-y-6">
        {/* Classic Tenhou Banner Strip */}
        <div className="bg-[#091c17]/90 border border-[#245c4e]/75 rounded-2xl px-6 py-5 shadow-2xl flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex items-center -space-x-1.5">
              <TileSvg pai="1m" size="sm" />
              <TileSvg pai="5pr" size="sm" />
              <TileSvg pai="1s" size="sm" />
              <TileSvg pai="C" size="sm" />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-wide text-stone-100">
                雀道 · 本地日麻大厅
              </h1>
              <p className="text-xs text-emerald-200/75 mt-0.5">
                四麻赤宝牌 · 多规则对局 · Mortal / Miai / PxR / Epsilon / Akochan 多引擎指导与复盘
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs flex-wrap">
            <button
              type="button"
              onClick={onOpenLeague}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-amber-500/30 to-emerald-500/20 hover:from-amber-500/40 hover:to-emerald-500/30 border border-amber-400/65 text-amber-100 font-black cursor-pointer shadow"
            >
              <Trophy className="w-4 h-4 text-amber-300" />
              职业联赛
            </button>
            <button
              type="button"
              onClick={onOpenArcade}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-amber-500/20 to-yellow-500/15 hover:from-amber-500/30 hover:to-yellow-500/25 border border-amber-400/55 text-amber-200 font-bold cursor-pointer shadow"
            >
              <Sparkles className="w-4 h-4 text-amber-300" />
              役满体验馆
            </button>
            <button
              type="button"
              onClick={onOpenParlor}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#181409] hover:bg-[#231d0c] border border-amber-500/45 text-amber-100 font-bold cursor-pointer shadow"
            >
              <Coins className="w-4 h-4 text-amber-400" />
              模拟打K
            </button>
            <button
              type="button"
              onClick={onOpenModels}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#112a23] hover:bg-[#17382f] border border-emerald-600/40 text-emerald-100 cursor-pointer"
            >
              <Cpu className="w-4 h-4 text-emerald-400" />
              模型库（{readyFamilies} 引擎 · {readyAiEngines.length} 配置就绪）
            </button>
            <button
              type="button"
              onClick={() => onOpenReview()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#112a23] hover:bg-[#17382f] border border-white/15 text-stone-100 cursor-pointer"
            >
              <History className="w-4 h-4 text-amber-300" />
              进入牌谱复盘
            </button>
          </div>
        </div>

        {/* Resumable Unfinished Match Banner */}
        {resumable && (
          <div className="bg-gradient-to-r from-emerald-950/90 via-[#102b22]/95 to-amber-950/60 border border-amber-400/50 rounded-2xl px-5 py-4 shadow-xl flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/50 flex items-center justify-center shrink-0">
                <RotateCw className="w-5 h-5 text-amber-300" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black text-amber-200">检测到上次未打完的对局</span>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-600/35 border border-emerald-400/40 text-emerald-100 font-semibold">
                    {resumable.mode === '4p-red-half'
                      ? '半庄战'
                      : resumable.mode === '4p-red-single'
                        ? '一局战'
                        : '东风战'}
                    {' · '}
                    {resumable.kyoku_label}
                    {resumable.honba > 0 ? ` ${resumable.honba}本场` : ''}
                  </span>
                </div>
                <div className="text-xs text-stone-300 mt-1 font-mono">
                  你的点数 <b className="text-amber-300">{resumable.human_score.toLocaleString()}</b> · 牌山余{' '}
                  <b>{resumable.remaining_tiles}</b> 枚 · 保存于 {resumable.saved_at}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDiscardResumable}
                className="px-3 py-2 rounded-lg text-xs bg-black/35 hover:bg-black/55 border border-white/15 text-stone-300 cursor-pointer"
              >
                放弃存档
              </button>
              <button
                type="button"
                disabled={resuming}
                onClick={handleResumeClick}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-stone-950 shadow-lg cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {resuming ? '正在恢复牌桌…' : '继续上次对局'}
              </button>
            </div>
          </div>
        )}

        {/* Main 2-Column Lobby Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left 8 cols: Table Setup & Launch */}
          <div className="lg:col-span-8 bg-[#091c17]/90 border border-[#245c4e]/75 rounded-2xl p-6 shadow-2xl space-y-5">
            {/* Step 1: Mode Selection */}
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-emerald-200/80 tracking-wide">选择对局方式</div>
              <div className="grid grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setPlayMode('pure')}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                    playMode === 'pure'
                      ? 'bg-emerald-700/30 border-emerald-400 ring-1 ring-emerald-400/50'
                      : 'bg-black/25 border-white/10 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-white">
                    <Shield className="w-4 h-4 text-emerald-400" />
                    纯净对战
                  </div>
                  <p className="text-[11px] text-stone-300/85 mt-1.5 leading-relaxed">
                    满屏天凤纯牌桌，不显示向听数、进张与 AI 提示，局后随时复盘。
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPlayMode('coach')}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                    playMode === 'coach'
                      ? 'bg-emerald-700/30 border-emerald-400 ring-1 ring-emerald-400/50'
                      : 'bg-black/25 border-white/10 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-white">
                    <Brain className="w-4 h-4 text-amber-300" />
                    AI 实时指导
                  </div>
                  <p className="text-[11px] text-stone-300/85 mt-1.5 leading-relaxed">
                    开启右侧 Mortal / Akochan 指导栏与进张提示，边打边学最优解。
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPlayMode('spectate')}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                    playMode === 'spectate'
                      ? 'bg-amber-700/25 border-amber-400 ring-1 ring-amber-400/50'
                      : 'bg-black/25 border-white/10 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-white">
                    <Eye className="w-4 h-4 text-sky-300" />
                    4 AI 观战
                  </div>
                  <p className="text-[11px] text-stone-300/85 mt-1.5 leading-relaxed">
                    四家全 AI 上桌互搏，透视四家手牌，看不同风格引擎交锋。
                  </p>
                </button>
              </div>
            </div>

            {/* Step 2: Match Format, Rule Preset, Random Dealer & AI Pace */}
            <div className="grid grid-cols-2 gap-4 pt-1 border-t border-white/10">
              <div>
                <div className="text-xs font-semibold text-stone-400 mb-2">
                  赛制（自研 Rust 规则引擎 ·{' '}
                  {rulePreset === 'saikouisen' || rulePreset === 'jpml_a' ? '无赤宝' : '赤宝牌'}）
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['4p-red-east', '东风战'],
                      ['4p-red-half', '半庄战'],
                      ['4p-red-single', '一局战'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRuleMode(val)}
                      className={`py-2 rounded-lg text-xs font-bold border cursor-pointer ${
                        ruleMode === val
                          ? 'bg-emerald-600 border-emerald-400 text-white'
                          : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-stone-400 mb-2">规则流派（6 大官方规则）</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['tenhou', '天凤标准'],
                      ['mleague', 'M-League'],
                      ['majsoul', '雀魂规则'],
                      ['saikouisen', '最高位战'],
                      ['jpml_a', '联盟公式A'],
                      ['parlor_official', '全国雀庄公式'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRulePreset(val)}
                      className={`py-1.5 px-1 rounded-lg text-[11px] font-semibold border cursor-pointer truncate ${
                        rulePreset === val
                          ? 'bg-amber-600/85 border-amber-400 text-white'
                          : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-stone-400 mb-2">初始起家分配</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRandomFirstDealer(true)}
                    className={`py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                      randomFirstDealer
                        ? 'bg-emerald-600/80 border-emerald-400 text-white'
                        : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                    }`}
                  >
                    随机起家（东/南/西/北）
                  </button>
                  <button
                    type="button"
                    onClick={() => setRandomFirstDealer(false)}
                    className={`py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                      !randomFirstDealer
                        ? 'bg-emerald-600/80 border-emerald-400 text-white'
                        : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                    }`}
                  >
                    固定自家东起
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-stone-400 mb-2">
                  <span className="font-semibold">AI 出牌节奏</span>
                  <span className="font-mono text-stone-300">{aiDelayMs} ms</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      [380, '较快'],
                      [680, '标准'],
                      [1050, '舒缓'],
                    ] as const
                  ).map(([ms, label]) => (
                    <button
                      key={ms}
                      type="button"
                      onClick={() => setAiDelayMs(ms)}
                      className={`py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                        aiDelayMs === ms
                          ? 'bg-emerald-600/80 border-emerald-400 text-white'
                          : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-xs font-semibold text-stone-400 mb-2">四家代号风格</div>
                <select
                  value={codenameStyle}
                  onChange={(e) => setCodenameStyle(e.target.value)}
                  className="w-full bg-[#182521] border border-white/15 rounded-lg px-3 py-2 text-xs text-stone-100"
                >
                  {CODENAME_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.names.length > 0 ? `${opt.label} · ${opt.names.join(' / ')}` : opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Step 3: Opponents Setup */}
            <div className="space-y-2.5 pt-1 border-t border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-stone-400">对手引擎配置</span>
                <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
                  <button
                    type="button"
                    onClick={() => applyPreset('new_gen')}
                    className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 cursor-pointer"
                  >
                    新开源三雄
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('mix')}
                    className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-emerald-200 cursor-pointer"
                  >
                    强力混战
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('all_mortal')}
                    className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
                  >
                    全员 Mortal
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('all_ako')}
                    className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 cursor-pointer"
                  >
                    全员 Akochan
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('casual')}
                    className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-stone-400 cursor-pointer"
                  >
                    轻松练习
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(
                  [
                    [0, playMode === 'spectate' ? '东家（AI）' : '自家（东）'],
                    [1, '下家（南）'],
                    [2, '对家（西）'],
                    [3, '上家（北）'],
                  ] as const
                ).map(([seat, label]) => (
                  <div key={seat} className="bg-black/30 border border-white/10 rounded-xl p-2.5">
                    <div className="text-[11px] text-stone-400 mb-1.5">{label}</div>
                    {seat === 0 && playMode !== 'spectate' ? (
                      <div className="text-xs font-bold text-emerald-300 py-1">你（亲自出牌）</div>
                    ) : (
                      <select
                        value={seatEngines[seat]}
                        onChange={(e) => {
                          const next = [...seatEngines];
                          next[seat] = e.target.value;
                          setSeatEngines(next);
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
                ))}
              </div>
            </div>

            {/* Coach options only when Coach mode selected */}
            {playMode === 'coach' && (
              <div className="grid grid-cols-2 gap-3 bg-emerald-950/35 border border-emerald-600/35 rounded-xl p-3">
                <div>
                  <label className="block text-[11px] text-emerald-200/80 mb-1">实时指导引擎</label>
                  <select
                    value={coachEngine}
                    onChange={(e) => setCoachEngine(e.target.value)}
                    className="w-full bg-[#122520] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
                  >
                    {available.map((eng) => (
                      <option key={eng.id} value={eng.id}>
                        {eng.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-emerald-200/80 mb-1">提示展示方式</label>
                  <select
                    value={coachDisplay}
                    onChange={(e) => setCoachDisplay(e.target.value as 'live' | 'peek')}
                    className="w-full bg-[#122520] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
                  >
                    <option value="live">实时显示（每手自动评估）</option>
                    <option value="peek">点击偷看（想看时再点）</option>
                  </select>
                </div>
              </div>
            )}

            {/* Big Start Match Button */}
            <div className="pt-2">
              <button
                type="button"
                onClick={handleLaunch}
                className="w-full py-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-base tracking-widest shadow-xl flex items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <Play className="w-5 h-5 fill-current" />
                {playMode === 'pure'
                  ? '开始纯净对战'
                  : playMode === 'coach'
                    ? '开始 AI 指导对局'
                    : '开始 4 AI 观战'}
              </button>
            </div>
          </div>

          {/* Right 4 cols: Recent Replays + Local Engines */}
          <div className="lg:col-span-4 space-y-5">
            {/* Recent Replays */}
            <div className="bg-[#091c17]/90 border border-[#245c4e]/75 rounded-2xl p-5 shadow-2xl">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2 font-bold text-sm text-stone-100">
                  <History className="w-4 h-4 text-amber-300" />
                  最近牌谱
                </div>
                <button
                  type="button"
                  onClick={() => onOpenReview()}
                  className="text-xs text-emerald-300 hover:text-emerald-200 cursor-pointer"
                >
                  全部 / 导入 →
                </button>
              </div>

              {recentReplays.length === 0 ? (
                <div className="text-xs text-stone-400 py-8 text-center">
                  暂无对局记录，打完一局后将自动保存于此，支持 Mortal / Akochan 逐手复盘。
                </div>
              ) : (
                <div className="space-y-2">
                  {recentReplays.map((r) => {
                    const confirming = confirmDeleteId === r.replay_id;
                    return (
                      <div
                        key={r.replay_id}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onOpenReview(r.replay_id);
                        }}
                        className="group w-full text-left bg-black/30 hover:bg-emerald-950/60 border border-white/10 hover:border-emerald-500/40 rounded-xl px-3 py-2.5 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-stone-100">
                            {r.mode === '4p-red-half' ? '半庄战' : r.mode === '4p-red-single' ? '一局战' : '东风战'} · {r.kyoku_count} 局
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-amber-300 font-bold">
                              {r.final_scores[r.human_seat >= 0 ? r.human_seat : 0]} 点
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleDeleteReplay(e, r.replay_id)}
                              onMouseLeave={() => confirming && setConfirmDeleteId(null)}
                              title={confirming ? '再次点击确认删除' : '删除此牌谱'}
                              className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] transition-colors cursor-pointer ${
                                confirming
                                  ? 'bg-red-600 text-white font-semibold'
                                  : 'text-stone-500 hover:text-red-300 hover:bg-red-950/50'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {confirming && <span>确认</span>}
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-stone-400 mt-1">
                          <span>{r.created_at}</span>
                          <span className="text-emerald-300">点击复盘 →</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Installed Local Engines Quick Status */}
            <div className="bg-[#091c17]/90 border border-[#245c4e]/75 rounded-2xl p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-sm text-stone-100">
                  <Swords className="w-4 h-4 text-emerald-400" />
                  本地已就绪引擎
                </div>
                <button
                  type="button"
                  onClick={onOpenModels}
                  className="text-xs text-emerald-300 hover:text-emerald-200 cursor-pointer"
                >
                  下载更多权重
                </button>
              </div>
              <div className="space-y-1.5">
                {available.slice(0, 6).map((eng) => (
                  <div
                    key={eng.id}
                    className="flex items-center justify-between text-xs bg-black/25 rounded-lg px-2.5 py-1.5 border border-white/5"
                  >
                    <span className="text-stone-200 truncate">{eng.name}</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
