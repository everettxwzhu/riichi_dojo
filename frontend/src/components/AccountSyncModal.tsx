import React, { useState } from 'react';
import { Check, CloudDownload, Edit3, Plus, Search, X } from 'lucide-react';
import { api } from '../api';
import type { MajsoulSearchHit } from '../types';

interface AccountSyncModalProps {
  onClose: () => void;
  onChanged: () => void;
}

type BindTab = 'majsoul' | 'tenhou' | 'manual';

export const AccountSyncModal: React.FC<AccountSyncModalProps> = ({ onClose, onChanged }) => {
  const [tab, setTab] = useState<BindTab>('majsoul');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');

  // Tab 1: Majsoul (amae-koromo)
  const [msQuery, setMsQuery] = useState('');
  const [msHits, setMsHits] = useState<MajsoulSearchHit[]>([]);
  const [msModes, setMsModes] = useState('16,15,12,11,9,8');
  const [msSearching, setMsSearching] = useState(false);
  const [msDirectUid, setMsDirectUid] = useState('');

  // Tab 2: Tenhou (nodocchi)
  const [thName, setThName] = useState('');
  const [thLabel, setThLabel] = useState('');
  const [thMinLevel, setThMinLevel] = useState(0);
  const [thLength, setThLength] = useState(0);
  const [thWinRate, setThWinRate] = useState('');
  const [thDealinRate, setThDealinRate] = useState('');
  const [thRiichiRate, setThRiichiRate] = useState('');
  const [thCallRate, setThCallRate] = useState('');

  // Tab 3: Manual snapshot (Majsoul Bronze/Silver or custom alt)
  const [manPlat, setManPlat] = useState<'majsoul' | 'tenhou'>('majsoul');
  const [manNick, setManNick] = useState('');
  const [manLevel, setManLevel] = useState('雀士 3星 · 银之间');
  const [manR1, setManR1] = useState('');
  const [manR2, setManR2] = useState('');
  const [manR3, setManR3] = useState('');
  const [manR4, setManR4] = useState('');
  const [manKyokus, setManKyokus] = useState('');
  const [manWin, setManWin] = useState('');
  const [manDealin, setManDealin] = useState('');
  const [manRiichi, setManRiichi] = useState('');
  const [manCall, setManCall] = useState('');
  const [manWinPts, setManWinPts] = useState('');
  const [manDiPts, setManDiPts] = useState('');

  const handleSearchMs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msQuery.trim()) return;
    setMsSearching(true);
    setErr('');
    setOkMsg('');
    try {
      const res = await api.searchMajsoulPlayers(msQuery.trim());
      setMsHits(res.items);
      if (res.items.length === 0) {
        setErr('未查到该昵称记录。注意：雀魂牌谱屋仅收录金之间 / 玉之间 / 王座之间对局；若仍在铜/银之间（如雀士3），请切到「铜/银间手动补录」标签页。');
      }
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setMsSearching(false);
    }
  };

  const handleBindMs = async (uid: number, nickname = '') => {
    setBusy(true);
    setErr('');
    setOkMsg('');
    try {
      await api.bindMajsoulAccount({ account_id: uid, nickname, modes: msModes });
      setOkMsg(`已成功同步并绑定雀魂账号「${nickname || uid}」！你可以继续添加同平台其他小号。`);
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleBindTenhou = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thName.trim()) return;
    setBusy(true);
    setErr('');
    setOkMsg('');
    try {
      const overlay: Record<string, number> = {};
      if (thWinRate.trim()) overlay.win_rate = Number(thWinRate);
      if (thDealinRate.trim()) overlay.deal_in_rate = Number(thDealinRate);
      if (thRiichiRate.trim()) overlay.riichi_rate = Number(thRiichiRate);
      if (thCallRate.trim()) overlay.call_rate = Number(thCallRate);

      await api.bindTenhouAccount({
        tenhou_name: thName.trim(),
        label: thLabel.trim() || thName.trim(),
        min_level: thMinLevel,
        play_length: thLength,
        manual_hand_overlay: Object.keys(overlay).length > 0 ? overlay : undefined,
      });
      setOkMsg(`已成功从 Nodocchi 同步天凤账号「${thName.trim()}」！可继续添加其他天凤小号。`);
      setThName('');
      setThLabel('');
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manNick.trim()) return;
    setBusy(true);
    setErr('');
    setOkMsg('');
    try {
      await api.saveManualAccount({
        platform: manPlat,
        nickname: manNick.trim(),
        label: manNick.trim(),
        level_label: manLevel.trim(),
        rank1: Number(manR1 || 0),
        rank2: Number(manR2 || 0),
        rank3: Number(manR3 || 0),
        rank4: Number(manR4 || 0),
        total_kyokus: Number(manKyokus || 0),
        win_rate: Number(manWin || 0),
        deal_in_rate: Number(manDealin || 0),
        riichi_rate: Number(manRiichi || 0),
        call_rate: Number(manCall || 0),
        avg_win_points: Number(manWinPts || 0),
        avg_deal_in_points: Number(manDiPts || 0),
      });
      setOkMsg(`已保存账号「${manNick.trim()}」战绩快照并纳入合并统计！`);
      setManNick('');
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[640px] max-h-[88vh] overflow-y-auto bg-[#101f1b] border border-emerald-700/60 rounded-2xl shadow-2xl p-5 text-stone-100 space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div>
            <h3 className="text-base font-bold text-white">绑定与同步外部真实战绩（支持同平台多号合并）</h3>
            <p className="text-[11px] text-stone-400 mt-0.5">
              所有外部账号数据均缓存于本地，可随时勾选参与/退出合并统计。
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-stone-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-3 gap-2 text-xs">
          {(
            [
              ['majsoul', '雀魂自动同步（牌谱屋）'],
              ['tenhou', '天凤自动同步（Nodocchi）'],
              ['manual', '铜/银间手动快照补录'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setTab(k);
                setErr('');
                setOkMsg('');
              }}
              className={`py-2 px-2.5 rounded-xl font-bold border cursor-pointer transition-colors ${
                tab === k
                  ? 'bg-emerald-600 border-emerald-400 text-white'
                  : 'bg-black/30 border-white/10 text-stone-300 hover:bg-white/5'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {err && (
          <div className="bg-red-950/70 border border-red-500/45 rounded-xl p-3 text-xs text-red-200 leading-relaxed">
            {err}
          </div>
        )}
        {okMsg && (
          <div className="bg-emerald-950/70 border border-emerald-500/45 rounded-xl p-3 text-xs text-emerald-200 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{okMsg}</span>
          </div>
        )}

        {/* TAB 1: MAJSOUL */}
        {tab === 'majsoul' && (
          <div className="space-y-3.5 text-xs">
            <div className="bg-black/30 border border-white/10 rounded-xl p-3 text-[11px] text-stone-300 leading-relaxed">
              通过公开的 <b>雀魂牌谱屋（amae-koromo）</b> 拉取四麻 <b>金之间 / 玉之间 / 王座之间</b> 的全量 50+ 项真实攻防数据与近期记录。支持反复搜索绑定多个雀魂大小号！
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-stone-400">同步房间范围：</span>
              {(
                [
                  ['16,15,12,11,9,8', '金/玉/王座 全部'],
                  ['16,12,9', '仅南风场（金/玉/王南）'],
                  ['12,16', '仅玉/王座南'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMsModes(m)}
                  className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                    msModes === m
                      ? 'bg-amber-600/80 border-amber-400 text-white font-semibold'
                      : 'bg-black/30 border-white/10 text-stone-300'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <form onSubmit={handleSearchMs} className="flex gap-2">
              <input
                type="text"
                value={msQuery}
                onChange={(e) => setMsQuery(e.target.value)}
                placeholder="输入雀魂玩家昵称（如 大号 / 小号名）..."
                className="flex-1 bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                disabled={msSearching}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                {msSearching ? '搜索中…' : '搜索账号'}
              </button>
            </form>

            {msHits.length > 0 && (
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                {msHits.map((h) => (
                  <div
                    key={h.account_id}
                    className="flex items-center justify-between bg-black/35 border border-white/10 rounded-xl px-3 py-2"
                  >
                    <div>
                      <div className="font-bold text-stone-100">
                        {h.nickname}{' '}
                        <span className="text-[10px] font-mono text-stone-400">UID:{h.account_id}</span>
                      </div>
                      <div className="text-[11px] text-amber-300 mt-0.5">
                        {h.level_label} ({h.score} pt) · 最近活跃 {h.latest_time || '未知'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleBindMs(h.account_id, h.nickname)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                    >
                      <CloudDownload className="w-3.5 h-3.5" />
                      {busy ? '同步中…' : '绑定并同步'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-white/10 flex items-center gap-2">
              <span className="text-stone-400 shrink-0">已知牌谱屋 UID 直接绑定：</span>
              <input
                type="number"
                value={msDirectUid}
                onChange={(e) => setMsDirectUid(e.target.value)}
                placeholder="输入数字 UID"
                className="w-40 bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
              />
              <button
                type="button"
                disabled={busy || !msDirectUid.trim()}
                onClick={() => handleBindMs(Number(msDirectUid))}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-stone-100 font-semibold cursor-pointer"
              >
                直连同步
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: TENHOU */}
        {tab === 'tenhou' && (
          <form onSubmit={handleBindTenhou} className="space-y-3.5 text-xs">
            <div className="bg-black/30 border border-white/10 rounded-xl p-3 text-[11px] text-stone-300 leading-relaxed">
              通过 <b>Nodocchi</b> 自动拉取该天凤 ID 在 <b>一般 / 上级 / 特上 / 凤凰桌</b> 的全部四麻段位战历史（含初段上级桌、R 值、各桌顺位与牌谱链接）。可反复添加多个天凤 ID！
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-stone-400 mb-1">天凤账号 ID（区分大小写）*</label>
                <input
                  type="text"
                  required
                  value={thName}
                  onChange={(e) => setThName(e.target.value)}
                  placeholder="如 ID 或用户名"
                  className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-stone-400 mb-1">备注别名（可选）</label>
                <input
                  type="text"
                  value={thLabel}
                  onChange={(e) => setThLabel(e.target.value)}
                  placeholder="如 天凤大号 / 冲二段小号"
                  className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-stone-400 mb-1">最低统计桌别</label>
                <select
                  value={thMinLevel}
                  onChange={(e) => setThMinLevel(Number(e.target.value))}
                  className="w-full bg-[#182521] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value={0}>全部段位桌（一般~凤凰）</option>
                  <option value={1}>仅上级桌及以上（初段~凤凰）</option>
                  <option value={2}>仅特上桌及以上</option>
                  <option value={3}>仅凤凰桌</option>
                </select>
              </div>
              <div>
                <label className="block text-stone-400 mb-1">场次筛选</label>
                <select
                  value={thLength}
                  onChange={(e) => setThLength(Number(e.target.value))}
                  className="w-full bg-[#182521] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value={0}>东风 + 半庄全部</option>
                  <option value={2}>仅东南战（半庄）</option>
                  <option value={1}>仅东风战</option>
                </select>
              </div>
            </div>

            <div className="bg-black/25 border border-white/10 rounded-xl p-3 space-y-2">
              <div className="text-[11px] text-stone-300 font-semibold">
                可选：补充天凤客户端局内四维（Nodocchi 仅记录每战顺位，填此项可一并参与攻防指标合并）
              </div>
              <div className="grid grid-cols-4 gap-2">
                <input
                  type="number"
                  step="0.1"
                  value={thWinRate}
                  onChange={(e) => setThWinRate(e.target.value)}
                  placeholder="和牌率 %"
                  className="bg-black/40 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="0.1"
                  value={thDealinRate}
                  onChange={(e) => setThDealinRate(e.target.value)}
                  placeholder="放铳率 %"
                  className="bg-black/40 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="0.1"
                  value={thRiichiRate}
                  onChange={(e) => setThRiichiRate(e.target.value)}
                  placeholder="立直率 %"
                  className="bg-black/40 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="0.1"
                  value={thCallRate}
                  onChange={(e) => setThCallRate(e.target.value)}
                  placeholder="副露率 %"
                  className="bg-black/40 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                <CloudDownload className="w-4 h-4" />
                {busy ? '正在从 Nodocchi 拉取（老号可能需数秒）…' : '同步并绑定该天凤号'}
              </button>
            </div>
          </form>
        )}

        {/* TAB 3: MANUAL SNAPSHOT */}
        {tab === 'manual' && (
          <form onSubmit={handleSaveManual} className="space-y-3 text-xs">
            <div className="bg-black/30 border border-white/10 rounded-xl p-3 text-[11px] text-stone-300 leading-relaxed">
              雀魂牌谱屋不收录 <b>铜之间 / 银之间（初心、雀士 1~3）</b> 对局。把游戏内「个人信息 → 对局统计」里的数字抄录在此，即可与金间/天凤/本地战绩无缝加权合并分析！
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-stone-400 mb-1">所属平台</label>
                <select
                  value={manPlat}
                  onChange={(e) => setManPlat(e.target.value as 'majsoul' | 'tenhou')}
                  className="w-full bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="majsoul">雀魂（铜/银间等）</option>
                  <option value="tenhou">天凤（手动补录）</option>
                </select>
              </div>
              <div>
                <label className="block text-stone-400 mb-1">账号昵称 *</label>
                <input
                  type="text"
                  required
                  value={manNick}
                  onChange={(e) => setManNick(e.target.value)}
                  placeholder="如 雀魂大号(银间)"
                  className="w-full bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-stone-400 mb-1">当前段位说明</label>
                <input
                  type="text"
                  value={manLevel}
                  onChange={(e) => setManLevel(e.target.value)}
                  placeholder="如 雀士3 · 银之间"
                  className="w-full bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <input type="number" min={0} value={manR1} onChange={(e) => setManR1(e.target.value)} placeholder="1位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" min={0} value={manR2} onChange={(e) => setManR2(e.target.value)} placeholder="2位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" min={0} value={manR3} onChange={(e) => setManR3(e.target.value)} placeholder="3位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" min={0} value={manR4} onChange={(e) => setManR4(e.target.value)} placeholder="4位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              <input type="number" step="0.1" value={manWin} onChange={(e) => setManWin(e.target.value)} placeholder="和牌率 % (如 22.1)" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" step="0.1" value={manDealin} onChange={(e) => setManDealin(e.target.value)} placeholder="放铳率 % (如 14.5)" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" step="0.1" value={manRiichi} onChange={(e) => setManRiichi(e.target.value)} placeholder="立直率 % (如 19.0)" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" step="0.1" value={manCall} onChange={(e) => setManCall(e.target.value)} placeholder="副露率 % (如 31.0)" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" value={manWinPts} onChange={(e) => setManWinPts(e.target.value)} placeholder="平均打点 (如 6300)" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" value={manDiPts} onChange={(e) => setManDiPts(e.target.value)} placeholder="平均铳点 (如 5500)" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" value={manKyokus} onChange={(e) => setManKyokus(e.target.value)} placeholder="总统计局数(可空)" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {busy ? '保存中…' : '保存并纳入合并统计'}
              </button>
            </div>
          </form>
        )}

        <div className="flex justify-end pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-xs text-stone-200 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5 hidden" />
            完成返回
          </button>
        </div>
      </div>
    </div>
  );
};
