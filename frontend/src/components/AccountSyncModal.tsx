import React, { useState } from 'react';
import { Check, CloudDownload, Copy, Link2, Plus, Search, Terminal, X } from 'lucide-react';
import { api } from '../api';
import type { MajsoulSearchHit } from '../types';

interface AccountSyncModalProps {
  onClose: () => void;
  onChanged: () => void;
  initialTab?: 'majsoul' | 'tenhou' | 'manual';
  defaultTenhouName?: string;
}

type BindTab = 'majsoul' | 'tenhou' | 'manual';

const MAJSOUL_CONSOLE_SCRIPT = `(async()=>{const uid=GameMgr.Inst.account_id;const call=(m,p)=>new Promise((res,rej)=>app.NetAgent.sendReq2Lobby("Lobby",m,p,(e,r)=>e?rej(e):res(r)));const info=await call("fetchAccountInfo",{account_id:uid});const stat=await call("fetchAccountStatisticInfo",{account_id:uid});const payload={account_id:uid,nickname:info.account?.nickname,level:info.account?.level,account:info.account,statistic_data:stat.statistic_data,detail_data:stat.detail_data};try{const r=await fetch("http://127.0.0.1:8765/api/stats/accounts/majsoul-client-sync",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});if(r.ok){alert("已自动同步雀魂全房间战绩到本地雀道！");return;}}catch(e){}copy(JSON.stringify(payload));alert("浏览器限制直推，已自动复制战绩 JSON 到剪贴板，回到雀道粘贴即可！");})();`;

const TENHOU_CONSOLE_SCRIPT = `(async()=>{const logs=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i),v=localStorage.getItem(k)||"";const ms=v.match(/\\d{10}gm-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{8}/gi);if(ms)logs.push(...ms);}const uniq=[...new Set(logs)];if(!uniq.length){alert("当前浏览器天凤本地缓存未找到牌谱 ID，请先在天凤网页版打开一次牌谱列表。");return;}const name=prompt("请输入你的天凤账号 ID（用于匹配视角与统计）：",localStorage.getItem("name")||"")||"";if(!name)return;try{const r=await fetch("http://127.0.0.1:8765/api/stats/accounts/tenhou-logs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({tenhou_name:name,log_urls:uniq})});if(r.ok){alert("已推送 "+uniq.length+" 场天凤牌谱到本地雀道解析！");return;}}catch(e){}copy(uniq.join("\\n"));alert("已复制 "+uniq.length+" 条天凤牌谱 ID 到剪贴板，回到雀道粘贴即可！");})();`;

export const AccountSyncModal: React.FC<AccountSyncModalProps> = ({
  onClose,
  onChanged,
  initialTab = 'majsoul',
  defaultTenhouName = '',
}) => {
  const [tab, setTab] = useState<BindTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Tab 1: Majsoul (amae-koromo + Web Client 1-click sync)
  const [msQuery, setMsQuery] = useState('');
  const [msHits, setMsHits] = useState<MajsoulSearchHit[]>([]);
  const [msModes, setMsModes] = useState('16,15,12,11,9,8');
  const [msSearching, setMsSearching] = useState(false);
  const [msDirectUid, setMsDirectUid] = useState('');
  const [msClientJson, setMsClientJson] = useState('');

  // Tab 2: Tenhou (nodocchi + official .mjlog batch sync)
  const [thName, setThName] = useState(defaultTenhouName);
  const [thLabel, setThLabel] = useState('');
  const [thMinLevel, setThMinLevel] = useState(0);
  const [thLength, setThLength] = useState(0);
  const [thLogUrlsText, setThLogUrlsText] = useState('');

  // Tab 3: Manual snapshot fallback
  const [manPlat, setManPlat] = useState<'majsoul' | 'tenhou'>('majsoul');
  const [manNick, setManNick] = useState('');
  const [manLevel, setManLevel] = useState('雀士 3星 · 银之间');
  const [manR1, setManR1] = useState('');
  const [manR2, setManR2] = useState('');
  const [manR3, setManR3] = useState('');
  const [manR4, setManR4] = useState('');
  const [manWin, setManWin] = useState('');
  const [manDealin, setManDealin] = useState('');
  const [manRiichi, setManRiichi] = useState('');
  const [manCall, setManCall] = useState('');
  const [manWinPts, setManWinPts] = useState('');
  const [manDiPts, setManDiPts] = useState('');

  const copySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setErr('复制失败，请手动选中脚本复制');
    }
  };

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
        setErr('牌谱屋未查到该昵称（仅收录金/玉/王座之间）。若在铜/银之间（如雀士3），请直接使用下方「雀魂网页版一键自动同步脚本」，无需手填数字！');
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
      setOkMsg(`已成功同步并绑定雀魂账号「${nickname || uid}」！可继续添加同平台其他小号。`);
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleImportMsClientJson = async () => {
    if (!msClientJson.trim()) return;
    setBusy(true);
    setErr('');
    setOkMsg('');
    try {
      const parsed = JSON.parse(msClientJson);
      await api.syncMajsoulClientJson(parsed);
      setOkMsg('已成功导入雀魂网页全房间官方战绩（含铜/银之间）！');
      setMsClientJson('');
      onChanged();
    } catch (ex) {
      setErr(`JSON 导入失败：${ex instanceof Error ? ex.message : String(ex)}`);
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
      await api.bindTenhouAccount({
        tenhou_name: thName.trim(),
        label: thLabel.trim() || thName.trim(),
        min_level: thMinLevel,
        play_length: thLength,
      });
      setOkMsg(`已同步天凤账号「${thName.trim()}」（含 Nodocchi 全桌战绩与公开 .mjlog 自动解析）！`);
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncTenhouLogs = async () => {
    if (!thName.trim()) {
      setErr('请先填写上方「天凤账号 ID」再同步牌谱链接');
      return;
    }
    if (!thLogUrlsText.trim()) return;
    setBusy(true);
    setErr('');
    setOkMsg('');
    try {
      const res = await api.syncTenhouLogs({
        tenhou_name: thName.trim(),
        log_urls: thLogUrlsText,
        label: thLabel.trim() || thName.trim(),
      });
      const acc = res.account as { parsed_mjlog_count?: number };
      setOkMsg(`已自动下载并解析 ${acc.parsed_mjlog_count || 0} 份官方 .mjlog 牌谱！所有匹配对局已补齐「天凤官链」与全套 30+ 项局内指标。`);
      setThLogUrlsText('');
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
        win_rate: Number(manWin || 0),
        deal_in_rate: Number(manDealin || 0),
        riichi_rate: Number(manRiichi || 0),
        call_rate: Number(manCall || 0),
        avg_win_points: Number(manWinPts || 0),
        avg_deal_in_points: Number(manDiPts || 0),
      });
      setOkMsg(`已保存账号「${manNick.trim()}」战绩快照！`);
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
      <div className="w-full max-w-[680px] max-h-[90vh] overflow-y-auto bg-[#101f1b] border border-emerald-700/60 rounded-2xl shadow-2xl p-5 text-stone-100 space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div>
            <h3 className="text-base font-bold text-white">自动同步雀魂 / 天凤真实战绩（支持同平台多号合并）</h3>
            <p className="text-[11px] text-stone-400 mt-0.5">
              支持公开 API 直连 + 网页版一键推送（零手填数字、不收集密码），所有数据保存在本地。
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
              ['majsoul', '雀魂自动同步（含铜/银间）'],
              ['tenhou', '天凤自动同步（含 .mjlog）'],
              ['manual', '手动快照（备用）'],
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

        {/* ==================== TAB 1: MAJSOUL ==================== */}
        {tab === 'majsoul' && (
          <div className="space-y-4 text-xs">
            {/* Section 1A: Public amae-koromo (Gold+) */}
            <div className="bg-black/25 border border-white/10 rounded-xl p-3.5 space-y-3">
              <div className="font-bold text-amber-200 flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5" />
                方式一：牌谱屋免登录直连（金之间 / 玉之间 / 王座之间）
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-stone-400">房间：</span>
                {(
                  [
                    ['16,15,12,11,9,8', '金/玉/王座 全部'],
                    ['16,12,9', '仅南风场'],
                    ['12,16', '仅玉/王南'],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMsModes(m)}
                    className={`px-2 py-0.5 rounded-lg border cursor-pointer ${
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
                  placeholder="输入雀魂昵称搜索（支持多号逐个添加）..."
                  className="flex-1 bg-black/40 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={msSearching}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                  {msSearching ? '搜索中…' : '搜索'}
                </button>
              </form>

              {msHits.length > 0 && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {msHits.map((h) => (
                    <div
                      key={h.account_id}
                      className="flex items-center justify-between bg-black/40 border border-white/10 rounded-lg px-3 py-1.5"
                    >
                      <div>
                        <span className="font-bold text-stone-100">{h.nickname}</span>{' '}
                        <span className="text-[10px] font-mono text-stone-400">UID:{h.account_id}</span>
                        <div className="text-[10px] text-amber-300">
                          {h.level_label} ({h.score} pt) · 活跃 {h.latest_time || '未知'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleBindMs(h.account_id, h.nickname)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                      >
                        {busy ? '同步中…' : '绑定'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <span className="text-stone-400 shrink-0 text-[11px]">已知 UID 直绑：</span>
                <input
                  type="number"
                  value={msDirectUid}
                  onChange={(e) => setMsDirectUid(e.target.value)}
                  placeholder="牌谱屋数字 UID"
                  className="w-36 bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-xs text-white font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !msDirectUid.trim()}
                  onClick={() => handleBindMs(Number(msDirectUid))}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-stone-100 cursor-pointer"
                >
                  直连同步
                </button>
              </div>
            </div>

            {/* Section 1B: Majsoul Web Client 1-click Auto Sync (Bronze/Silver/Gold/Jade/Throne!) */}
            <div className="bg-emerald-950/30 border border-emerald-500/40 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  方式二：雀魂网页版一键全自动同步（覆盖铜/银之间 · 如雀士 3，零手填！）
                </div>
                <button
                  type="button"
                  onClick={() => copySnippet('ms', MAJSOUL_CONSOLE_SCRIPT)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer shrink-0"
                >
                  {copiedKey === 'ms' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'ms' ? '已复制脚本' : '复制一键同步脚本'}
                </button>
              </div>
              <ol className="list-decimal list-inside text-[11px] text-stone-300 space-y-1 leading-relaxed">
                <li>在浏览器打开并登录你的雀魂网页版（国服/日服/国际服均可）。</li>
                <li>按 <kbd className="px-1 py-0.5 rounded bg-black/50 border border-white/15 font-mono">F12</kbd> 打开控制台（Console），粘贴上方复制的一行脚本并回车。</li>
                <li>脚本直接读取你已登录账号的官方接口，自动推送全部房间（含铜/银间）战绩到本页；若浏览器拦截直推，脚本会自动复制 JSON，粘贴到下方导入即可。</li>
              </ol>

              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={msClientJson}
                  onChange={(e) => setMsClientJson(e.target.value)}
                  placeholder="（备用）若脚本提示已复制 JSON，直接粘贴到此处点导入…"
                  className="flex-1 bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !msClientJson.trim()}
                  onClick={handleImportMsClientJson}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 font-bold cursor-pointer shrink-0"
                >
                  导入 JSON
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 2: TENHOU ==================== */}
        {tab === 'tenhou' && (
          <div className="space-y-4 text-xs">
            {/* Section 2A: Nodocchi */}
            <form onSubmit={handleBindTenhou} className="bg-black/25 border border-white/10 rounded-xl p-3.5 space-y-3">
              <div className="font-bold text-sky-300 flex items-center gap-1.5">
                <CloudDownload className="w-3.5 h-3.5" />
                步骤一：Nodocchi 全桌历史战绩同步（一般 / 上级 / 特上 / 凤凰桌）
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-stone-400 mb-1">天凤账号 ID（区分大小写）*</label>
                  <input
                    type="text"
                    required
                    value={thName}
                    onChange={(e) => setThName(e.target.value)}
                    placeholder="如 feidudu"
                    className="w-full bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">备注别名（可选）</label>
                  <input
                    type="text"
                    value={thLabel}
                    onChange={(e) => setThLabel(e.target.value)}
                    placeholder="如 天凤大号"
                    className="w-full bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">最低统计桌别</label>
                  <select
                    value={thMinLevel}
                    onChange={(e) => setThMinLevel(Number(e.target.value))}
                    className="w-full bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value={0}>全部段位桌（一般~凤凰）</option>
                    <option value={1}>仅上级桌及以上</option>
                    <option value={2}>仅特上桌及以上</option>
                    <option value={3}>仅凤凰桌</option>
                  </select>
                </div>
                <div>
                  <label className="block text-stone-400 mb-1">场次筛选</label>
                  <select
                    value={thLength}
                    onChange={(e) => setThLength(Number(e.target.value))}
                    className="w-full bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value={0}>东风 + 半庄全部</option>
                    <option value={2}>仅东南战（半庄）</option>
                    <option value={1}>仅东风战</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  <CloudDownload className="w-3.5 h-3.5" />
                  {busy ? '正在拉取并解析公开 .mjlog…' : '同步 Nodocchi 战绩'}
                </button>
              </div>
            </form>

            {/* Section 2B: Tenhou Official .mjlog Auto Sync (Unlocks 官链 + 30+ hand metrics for 一般/上级/特上!) */}
            <div className="bg-sky-950/30 border border-sky-500/40 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-sky-200 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5" />
                  步骤二：一键补齐「天凤牌谱官链」与全套 30+ 局内攻防数据（上级/特上/一般桌）
                </div>
                <button
                  type="button"
                  onClick={() => copySnippet('th', TENHOU_CONSOLE_SCRIPT)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold cursor-pointer shrink-0"
                >
                  {copiedKey === 'th' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'th' ? '已复制脚本' : '复制天凤网页同步脚本'}
                </button>
              </div>
              <p className="text-[11px] text-stone-300 leading-relaxed">
                天凤官方只向 Nodocchi 公开凤凰桌和役满局的牌谱哈希；你的上级/特上/一般桌牌谱 ID 保存在你自己的天凤网页版（<span className="font-mono text-sky-300">tenhou.net/3/</span>）本地记录里。在天凤网页版按 <kbd className="px-1 py-0.5 rounded bg-black/50 border border-white/15 font-mono">F12</kbd> 粘贴上方脚本，或把天凤牌谱链接批量粘贴到下方，后端会自动从天凤官网下载 <span className="font-mono">.mjlog</span> XML，补齐每场<b>可点击的天凤官链</b>并全自动算出和/铳/立/副露等全部数据！
              </p>

              <textarea
                rows={3}
                value={thLogUrlsText}
                onChange={(e) => setThLogUrlsText(e.target.value)}
                placeholder="或者直接粘贴多行天凤牌谱链接 / ID（如 https://tenhou.net/0/?log=2026120123gm-0089-0000-97be1e36），后端会自动去重下载并解析…"
                className="w-full bg-black/40 border border-white/15 rounded-lg p-2.5 text-xs text-white font-mono"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || !thLogUrlsText.trim()}
                  onClick={handleSyncTenhouLogs}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold cursor-pointer"
                >
                  <CloudDownload className="w-3.5 h-3.5" />
                  {busy ? '正在下载并解析官方 .mjlog…' : '批量解析 .mjlog 并补齐官链'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 3: MANUAL FALLBACK ==================== */}
        {tab === 'manual' && (
          <form onSubmit={handleSaveManual} className="space-y-3 text-xs">
            <div className="bg-black/30 border border-white/10 rounded-xl p-3 text-[11px] text-stone-300 leading-relaxed">
              仅作为手机端不便开浏览器控制台时的备用方案。若使用电脑网页版，优先用前两个标签页的自动脚本同步即可，完全无需手填。
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <select
                value={manPlat}
                onChange={(e) => setManPlat(e.target.value as 'majsoul' | 'tenhou')}
                className="bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="majsoul">雀魂</option>
                <option value="tenhou">天凤</option>
              </select>
              <input type="text" required value={manNick} onChange={(e) => setManNick(e.target.value)} placeholder="账号昵称 *" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="text" value={manLevel} onChange={(e) => setManLevel(e.target.value)} placeholder="段位备注" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
            </div>

            <div className="grid grid-cols-4 gap-2">
              <input type="number" min={0} value={manR1} onChange={(e) => setManR1(e.target.value)} placeholder="1位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" min={0} value={manR2} onChange={(e) => setManR2(e.target.value)} placeholder="2位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" min={0} value={manR3} onChange={(e) => setManR3(e.target.value)} placeholder="3位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" min={0} value={manR4} onChange={(e) => setManR4(e.target.value)} placeholder="4位次数" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input type="number" step="0.1" value={manWin} onChange={(e) => setManWin(e.target.value)} placeholder="和牌率 %" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" step="0.1" value={manDealin} onChange={(e) => setManDealin(e.target.value)} placeholder="放铳率 %" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" step="0.1" value={manRiichi} onChange={(e) => setManRiichi(e.target.value)} placeholder="立直率 %" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" step="0.1" value={manCall} onChange={(e) => setManCall(e.target.value)} placeholder="副露率 %" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" value={manWinPts} onChange={(e) => setManWinPts(e.target.value)} placeholder="平均打点" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
              <input type="number" value={manDiPts} onChange={(e) => setManDiPts(e.target.value)} placeholder="平均铳点" className="bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white" />
            </div>

            <div className="flex justify-end">
              <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer">
                <Plus className="w-3.5 h-3.5" />
                保存快照
              </button>
            </div>
          </form>
        )}

        <div className="flex justify-end pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-xs text-stone-200 cursor-pointer"
          >
            完成返回
          </button>
        </div>
      </div>
    </div>
  );
};
