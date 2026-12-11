import React, { useState } from 'react';
import { Play, X } from 'lucide-react';
import { CODENAME_STYLE_OPTIONS, type EngineInfo, type GameConfig } from '../types';

interface NewGameModalProps {
  engines: EngineInfo[];
  onClose: () => void;
  onStart: (config: GameConfig) => void;
}

export const NewGameModal: React.FC<NewGameModalProps> = ({ engines, onClose, onStart }) => {
  const available = engines.filter((e) => e.available);
  const defaultMortal = available.find((e) => e.id.startsWith('mortal'))?.id || 'balanced';
  const defaultAko = available.find((e) => e.id === 'akochan')?.id || 'balanced';
  const defaultAkoTop = available.find((e) => e.id === 'akochan_top')?.id || defaultMortal;

  const [mode, setMode] = useState<'4p-red-east' | '4p-red-half' | '4p-red-single'>('4p-red-half');
  const [rulePreset, setRulePreset] = useState<'tenhou' | 'mleague' | 'majsoul'>('tenhou');
  const [randomFirstDealer, setRandomFirstDealer] = useState<boolean>(true);
  const [spectate, setSpectate] = useState(false);
  const [seatEngines, setSeatEngines] = useState<string[]>([
    defaultMortal,
    defaultMortal,
    defaultAko,
    defaultAkoTop,
  ]);
  const [coachEngine, setCoachEngine] = useState<string>(defaultMortal);
  const [coachMode, setCoachMode] = useState<'off' | 'peek' | 'live'>('live');
  const [aiDelayMs, setAiDelayMs] = useState<number>(680);
  const [codenameStyle, setCodenameStyle] = useState<string>('random');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalSeats = spectate
      ? seatEngines
      : ['human', seatEngines[1], seatEngines[2], seatEngines[3]];
    onStart({
      mode,
      rule_preset: rulePreset,
      random_first_dealer: randomFirstDealer,
      human_seat: spectate ? -1 : 0,
      seat_engines: finalSeats,
      coach_engine: coachEngine,
      coach_mode: coachMode,
      ai_delay_ms: aiDelayMs,
      codename_style: codenameStyle,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[520px] bg-[#121e1b] border border-emerald-700/60 rounded-2xl shadow-2xl p-5 text-stone-100 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <h3 className="text-base font-bold">新开对局</h3>
          <button type="button" onClick={onClose} className="text-stone-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Game Mode & Rules */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-stone-400 mb-1.5">对局赛制（自研 Rust 引擎）</label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['4p-red-east', '东风战'],
                  ['4p-red-half', '半庄战'],
                  ['4p-red-single', '一局战'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                    mode === m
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
            <label className="block text-xs text-stone-400 mb-1.5">参与方式</label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setSpectate(false)}
                className={`py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                  !spectate
                    ? 'bg-emerald-600 border-emerald-400 text-white'
                    : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                }`}
              >
                亲自打牌
              </button>
              <button
                type="button"
                onClick={() => setSpectate(true)}
                className={`py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                  spectate
                    ? 'bg-amber-600 border-amber-400 text-white'
                    : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                }`}
              >
                4 AI 混战观战
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs text-stone-400 mb-1.5">规则流派</label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['tenhou', '天凤'],
                  ['mleague', 'M-League'],
                  ['majsoul', '雀魂'],
                ] as const
              ).map(([r, label]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRulePreset(r)}
                  className={`py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    rulePreset === r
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
            <label className="block text-xs text-stone-400 mb-1.5">初始起家</label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setRandomFirstDealer(true)}
                className={`py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  randomFirstDealer
                    ? 'bg-emerald-600 border-emerald-400 text-white'
                    : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                }`}
              >
                随机起家
              </button>
              <button
                type="button"
                onClick={() => setRandomFirstDealer(false)}
                className={`py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  !randomFirstDealer
                    ? 'bg-emerald-600 border-emerald-400 text-white'
                    : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
                }`}
              >
                固定东起
              </button>
            </div>
          </div>
        </div>

        {/* Seat Engines */}
        <div className="space-y-2">
          <label className="block text-xs text-stone-400">各家引擎配置（可自由混搭 Mortal 与 Akochan 各种风格）</label>
          <div className="grid grid-cols-2 gap-2.5">
            {(
              [
                [0, spectate ? '东家（AI）' : '自家（你）'],
                [1, '下家（南）'],
                [2, '对家（西）'],
                [3, '上家（北）'],
              ] as const
            ).map(([seat, label]) => (
              <div key={seat} className="bg-black/25 border border-white/10 rounded-xl p-2.5">
                <div className="text-[11px] text-stone-400 mb-1">{label}</div>
                {seat === 0 && !spectate ? (
                  <div className="text-xs font-bold text-emerald-300 py-1">人类玩家</div>
                ) : (
                  <select
                    value={seatEngines[seat]}
                    onChange={(e) => {
                      const next = [...seatEngines];
                      next[seat] = e.target.value;
                      setSeatEngines(next);
                    }}
                    className="w-full bg-[#182521] border border-white/15 rounded-lg px-2 py-1 text-xs text-stone-100"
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

        {/* Live Coach & Speed */}
        {!spectate && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-stone-400 mb-1">实时指导引擎</label>
              <select
                value={coachEngine}
                onChange={(e) => setCoachEngine(e.target.value)}
                className="w-full bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
              >
                {available.map((eng) => (
                  <option key={eng.id} value={eng.id}>
                    {eng.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-stone-400 mb-1">指导模式</label>
              <select
                value={coachMode}
                onChange={(e) => setCoachMode(e.target.value as 'off' | 'peek' | 'live')}
                className="w-full bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
              >
                <option value="live">实时显示（每手自动评估）</option>
                <option value="peek">点击偷看（默认隐藏）</option>
                <option value="off">关闭指导</option>
              </select>
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs text-stone-400 mb-1">四家代号风格</label>
          <select
            value={codenameStyle}
            onChange={(e) => setCodenameStyle(e.target.value)}
            className="w-full bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-stone-100"
          >
            {CODENAME_STYLE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.names.length > 0 ? `${opt.label} · ${opt.names.join(' / ')}` : opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="flex items-center justify-between text-xs text-stone-400 mb-1">
            <span>AI 出牌节奏</span>
            <span className="font-mono text-stone-300">{aiDelayMs} ms</span>
          </label>
          <input
            type="range"
            min={200}
            max={1400}
            step={50}
            value={aiDelayMs}
            onChange={(e) => setAiDelayMs(Number(e.target.value))}
            className="w-full accent-emerald-500 cursor-pointer"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
          >
            取消
          </button>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            开始对局
          </button>
        </div>
      </form>
    </div>
  );
};
