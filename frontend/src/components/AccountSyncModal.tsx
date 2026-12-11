import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  Check,
  CloudDownload,
  Copy,
  GripVertical,
  Link2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { buildTenhouBookmarklet } from '../bookmarklets';
import type { MajsoulSearchHit } from '../types';

interface AccountSyncModalProps {
  onClose: () => void;
  onChanged: () => void;
  initialTab?: 'majsoul' | 'tenhou' | 'manual';
  defaultTenhouName?: string;
}

type BindTab = 'majsoul' | 'tenhou' | 'manual';

interface OcrParsedFields {
  platform: 'majsoul' | 'tenhou';
  nickname: string;
  level_label: string;
  rank_id: string;
  current_pt: string;
  total_matches: string;
  rank1_rate: string;
  rank2_rate: string;
  rank3_rate: string;
  rank4_rate: string;
  avg_rank: string;
  win_rate: string;
  deal_in_rate: string;
  riichi_rate: string;
  call_rate: string;
  tsumo_share: string;
  avg_win_points: string;
  avg_deal_in_points: string;
  draw_tenpai_rate: string;
  riichi_win_rate: string;
  bust_rate: string;
  avg_win_turn: string;
}

const EMPTY_OCR: OcrParsedFields = {
  platform: 'majsoul',
  nickname: '',
  level_label: '',
  rank_id: '',
  current_pt: '',
  total_matches: '',
  rank1_rate: '',
  rank2_rate: '',
  rank3_rate: '',
  rank4_rate: '',
  avg_rank: '',
  win_rate: '',
  deal_in_rate: '',
  riichi_rate: '',
  call_rate: '',
  tsumo_share: '',
  avg_win_points: '',
  avg_deal_in_points: '',
  draw_tenpai_rate: '',
  riichi_win_rate: '',
  bust_rate: '',
  avg_win_turn: '',
};

interface DraggableBookmarkletProps {
  href: string;
  label: string;
  onTip: (msg: string) => void;
}

const DraggableBookmarklet: React.FC<DraggableBookmarkletProps> = ({ href, label, onTip }) => {
  const linkRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    if (linkRef.current) {
      linkRef.current.setAttribute('href', href);
    }
  }, [href]);

  return (
    <a
      ref={linkRef}
      draggable
      onClick={(e) => {
        e.preventDefault();
        onTip('请用鼠标按住蓝色书签按钮，直接「拖到浏览器顶部的书签栏」松开！拖好后在天凤网页版（tenhou.net/3/）点击即可同步。');
      }}
      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold shadow-lg select-none cursor-grab active:cursor-grabbing bg-gradient-to-r from-sky-600 to-cyan-600 hover:from-sky-500 hover:to-cyan-500 border-sky-300/70 text-white"
      title="按住并拖到浏览器书签栏"
    >
      <GripVertical className="w-3.5 h-3.5 opacity-80" />
      <Bookmark className="w-3.5 h-3.5" />
      <span>{label}</span>
    </a>
  );
};

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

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

  const apiOrigin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.origin.startsWith('http://')) {
      return window.location.origin;
    }
    return 'http://127.0.0.1:8765';
  }, []);
  const thBookmarklet = useMemo(() => buildTenhouBookmarklet(apiOrigin), [apiOrigin]);

  // Tab 1A: Apple Vision Screenshot OCR (Works for Majsoul Unity WebGL 4.x ALL rooms + mobile/Steam!)
  const [ocrImages, setOcrImages] = useState<string[]>([]);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrDone, setOcrDone] = useState(false);
  const [ocrFields, setOcrFields] = useState<OcrParsedFields>(EMPTY_OCR);
  const [syncGoalFromOcr, setSyncGoalFromOcr] = useState(true);
  const ocrFileRef = useRef<HTMLInputElement | null>(null);

  // Tab 1B: Public Majsoul amae-koromo (Gold+)
  const [msQuery, setMsQuery] = useState('');
  const [msHits, setMsHits] = useState<MajsoulSearchHit[]>([]);
  const [msModes, setMsModes] = useState('16,15,12,11,9,8');
  const [msSearching, setMsSearching] = useState(false);
  const [msDirectUid, setMsDirectUid] = useState('');

  // Tab 2: Tenhou
  const [thName, setThName] = useState(defaultTenhouName);
  const [thLabel, setThLabel] = useState('');
  const [thMinLevel, setThMinLevel] = useState(0);
  const [thLength, setThLength] = useState(0);
  const [thLogUrlsText, setThLogUrlsText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Tab 3: Manual fallback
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

  const runVisionOcr = async (imgs: string[]) => {
    if (imgs.length === 0) return;
    setOcrLoading(true);
    setErr('');
    setOkMsg('');
    try {
      const res = await api.ocrStatsScreenshots(imgs, 'majsoul');
      const p = res.parsed || {};
      const str = (k: string) => (p[k] !== null && p[k] !== undefined && p[k] !== '' ? String(p[k]) : '');
      setOcrFields((prev) => ({
        platform: (p.platform === 'tenhou' ? 'tenhou' : 'majsoul') as 'majsoul' | 'tenhou',
        nickname: str('nickname') || prev.nickname,
        level_label: str('level_label') || prev.level_label,
        rank_id: str('rank_id') || prev.rank_id,
        current_pt: str('current_pt') || prev.current_pt,
        total_matches: str('total_matches') || prev.total_matches,
        rank1_rate: str('rank1_rate') || prev.rank1_rate,
        rank2_rate: str('rank2_rate') || prev.rank2_rate,
        rank3_rate: str('rank3_rate') || prev.rank3_rate,
        rank4_rate: str('rank4_rate') || prev.rank4_rate,
        avg_rank: str('avg_rank') || prev.avg_rank,
        win_rate: str('win_rate') || prev.win_rate,
        deal_in_rate: str('deal_in_rate') || prev.deal_in_rate,
        riichi_rate: str('riichi_rate') || prev.riichi_rate,
        call_rate: str('call_rate') || prev.call_rate,
        tsumo_share: str('tsumo_share') || prev.tsumo_share,
        avg_win_points: str('avg_win_points') || prev.avg_win_points,
        avg_deal_in_points: str('avg_deal_in_points') || prev.avg_deal_in_points,
        draw_tenpai_rate: str('draw_tenpai_rate') || prev.draw_tenpai_rate,
        riichi_win_rate: str('riichi_win_rate') || prev.riichi_win_rate,
        bust_rate: str('bust_rate') || prev.bust_rate,
        avg_win_turn: str('avg_win_turn') || prev.avg_win_turn,
      }));
      setOcrDone(true);
      const gotStats = Boolean(str('total_matches') || str('win_rate') || str('deal_in_rate'));
      setOkMsg(
        gotStats
          ? '本机 Apple Vision OCR 已自动提取全部战绩！核对无误后点「一键入库」即可。'
          : '已识别主页昵称与段位 PT！再切到雀魂「个人信息 → 左侧第二个图表页（详细数据）」截一张图按 ⌘+V 粘贴，就能把场数/顺位/和率/铳率一起补齐！',
      );
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setOcrLoading(false);
    }
  };

  const addScreenshotFiles = async (files: FileList | File[]) => {
    const imgFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;
    const urls = await Promise.all(imgFiles.map(fileToDataUrl));
    const next = [...ocrImages, ...urls].slice(0, 4);
    setOcrImages(next);
    await runVisionOcr(next);
  };

  // Global Cmd+V paste listener when on Majsoul tab!
  useEffect(() => {
    if (tab !== 'majsoul') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const it of Array.from(items)) {
        if (it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        addScreenshotFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [tab, ocrImages]);

  const handleSaveOcrAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ocrFields.nickname.trim()) {
      setErr('请填写或识别账号昵称');
      return;
    }
    setBusy(true);
    setErr('');
    setOkMsg('');
    try {
      await api.saveManualAccount({
        source_type: 'screenshot_ocr',
        platform: ocrFields.platform,
        nickname: ocrFields.nickname.trim(),
        label: ocrFields.nickname.trim(),
        level_label: ocrFields.level_label.trim() || '雀魂截图同步',
        rank_id: ocrFields.rank_id,
        current_pt: ocrFields.current_pt ? Number(ocrFields.current_pt) : undefined,
        total_matches: Number(ocrFields.total_matches || 0),
        rank1_rate: Number(ocrFields.rank1_rate || 0),
        rank2_rate: Number(ocrFields.rank2_rate || 0),
        rank3_rate: Number(ocrFields.rank3_rate || 0),
        rank4_rate: Number(ocrFields.rank4_rate || 0),
        avg_rank: Number(ocrFields.avg_rank || 0),
        win_rate: Number(ocrFields.win_rate || 0),
        deal_in_rate: Number(ocrFields.deal_in_rate || 0),
        riichi_rate: Number(ocrFields.riichi_rate || 0),
        call_rate: Number(ocrFields.call_rate || 0),
        tsumo_share: Number(ocrFields.tsumo_share || 0),
        avg_win_points: Number(ocrFields.avg_win_points || 0),
        avg_deal_in_points: Number(ocrFields.avg_deal_in_points || 0),
        draw_tenpai_rate: Number(ocrFields.draw_tenpai_rate || 0),
        riichi_win_rate: Number(ocrFields.riichi_win_rate || 0),
        bust_rate: Number(ocrFields.bust_rate || 0),
        avg_win_turn: Number(ocrFields.avg_win_turn || 0),
        sync_goal: syncGoalFromOcr && Boolean(ocrFields.rank_id),
      });
      setOkMsg(`已将「${ocrFields.nickname.trim()}」战绩入库并合并！${syncGoalFromOcr && ocrFields.rank_id ? '升段目标也已同步更新。' : ''}`);
      setOcrImages([]);
      setOcrFields(EMPTY_OCR);
      setOcrDone(false);
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setErr('复制失败，请手动选中复制');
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
        setErr('牌谱屋未查到该昵称（仅收录金/玉/王座之间）。银/铜间账号直接用上方「截图粘贴 ⌘+V」1 秒自动识别入库！');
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
      setOkMsg(`已成功同步并绑定雀魂账号「${nickname || uid}」！`);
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
      setErr('请先填写上方「天凤账号 ID」再解析牌谱');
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
      setOkMsg(`已自动下载并解析 ${acc.parsed_mjlog_count || 0} 份官方 .mjlog 牌谱！官链与 30+ 项局内指标已入库。`);
      setThLogUrlsText('');
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadMjlogFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!thName.trim()) {
      setErr('请先填写上方「天凤账号 ID」再上传 .mjlog 文件');
      return;
    }
    setBusy(true);
    setErr('');
    setOkMsg('');
    try {
      const xmlFiles: { filename: string; content: string }[] = [];
      for (const f of Array.from(files)) {
        xmlFiles.push({ filename: f.name, content: await f.text() });
      }
      const res = await api.uploadTenhouMjlogFiles({
        tenhou_name: thName.trim(),
        xml_files: xmlFiles,
        label: thLabel.trim() || thName.trim(),
      });
      const acc = res.account as { parsed_mjlog_count?: number };
      setOkMsg(`已上传并解析 ${acc.parsed_mjlog_count || 0} 份天凤 .mjlog 牌谱！`);
      onChanged();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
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
        source_type: 'manual',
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
      <div className="w-full max-w-[720px] max-h-[90vh] overflow-y-auto bg-[#101f1b] border border-emerald-700/60 rounded-2xl shadow-2xl p-5 text-stone-100 space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div>
            <h3 className="text-base font-bold text-white">同步雀魂 / 天凤真实战绩（支持同平台多号合并）</h3>
            <p className="text-[11px] text-stone-400 mt-0.5">
              雀魂支持「截图 ⌘+V 本机离线识别（全房间）」与「牌谱屋直连（金/玉/王座）」；天凤支持「Nodocchi + 一键书签 + .mjlog 自动解析」。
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
              ['majsoul', '雀魂同步（截图 OCR / 牌谱屋）'],
              ['tenhou', '天凤同步（书签 / .mjlog）'],
              ['manual', '手动输入（备用）'],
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
          <div className="bg-emerald-950/70 border border-emerald-500/45 rounded-xl p-3 text-xs text-emerald-200 flex items-center gap-2 leading-relaxed">
            <Check className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{okMsg}</span>
          </div>
        )}

        {/* ==================== TAB 1: MAJSOUL ==================== */}
        {tab === 'majsoul' && (
          <div className="space-y-4 text-xs">
            {/* Section 1A: Apple Vision Screenshot OCR (Works for Unity WebGL 4.x Silver/Bronze/Gold/Jade/Throne!) */}
            <div className="bg-emerald-950/35 border border-emerald-500/45 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-emerald-200 flex items-center gap-1.5 text-sm">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    推荐：截图粘贴（⌘+V）本机 Apple Vision 自动识别（覆盖铜/银之间 · 零手填）
                  </div>
                  <div className="text-[11px] text-stone-300 mt-0.5 leading-relaxed">
                    雀魂现已全面升级 <b>Unity WebGL 4.x（WASM）</b>，无法通过 JS 书签注入读取。只需在雀魂「个人信息」主页 +「左侧第二个图标：详细数据」页截 1~2 张图，直接在此按 <kbd className="px-1 py-0.5 rounded bg-black/50 border border-white/15 font-mono">⌘+V</kbd> 粘贴（或拖图），本机 M4 神经引擎离线自动识别全部数字，零封号风险！
                  </div>
                </div>
              </div>

              {/* Paste / Drop Zone */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  addScreenshotFiles(e.dataTransfer.files);
                }}
                onClick={() => ocrFileRef.current?.click()}
                className="border-2 border-dashed border-emerald-400/45 hover:border-emerald-300 bg-black/35 rounded-xl p-4 text-center cursor-pointer transition-colors"
              >
                <input
                  ref={ocrFileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => e.target.files && addScreenshotFiles(e.target.files)}
                />
                <div className="inline-flex items-center gap-2 text-emerald-200 font-bold text-xs">
                  <Camera className="w-4 h-4" />
                  {ocrLoading
                    ? '本机 Apple Vision 正在识别截图中的段位与攻防数据…'
                    : '直接按 ⌘+V 粘贴截图，或点击 / 拖入雀魂战绩截图（支持多张合并识别）'}
                </div>
                <div className="text-[11px] text-stone-400 mt-1">
                  例如：第 1 张截「个人信息主页（含昵称与 522/1000 PT）」，第 2 张截「详细数据页（含对局数/顺位/和铳立副露）」，自动合并！
                </div>
              </div>

              {ocrImages.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {ocrImages.map((src, idx) => (
                    <div key={idx} className="relative group">
                      <img src={src} alt={`截图 ${idx + 1}`} className="h-14 w-24 object-cover rounded-lg border border-white/20" />
                      <button
                        type="button"
                        onClick={() => {
                          const next = ocrImages.filter((_, i) => i !== idx);
                          setOcrImages(next);
                          if (next.length === 0) {
                            setOcrDone(false);
                            setOcrFields(EMPTY_OCR);
                          }
                        }}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center text-[10px] cursor-pointer"
                        title="移除此图"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Auto-Extracted Preview & 1-Click Confirm */}
              {ocrDone && (
                <form onSubmit={handleSaveOcrAccount} className="bg-black/40 border border-emerald-500/35 rounded-xl p-3 space-y-2.5">
                  <div className="text-[11px] font-bold text-amber-200">
                    已自动提取以下字段（可直接微调，或继续粘贴第二张「详细数据」截图自动补齐）：
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      ['nickname', '昵称 *'],
                      ['level_label', '段位'],
                      ['current_pt', '当前 PT'],
                      ['total_matches', '总对局数'],
                      ['rank1_rate', '1位率 %'],
                      ['rank2_rate', '2位率 %'],
                      ['rank3_rate', '3位率 %'],
                      ['rank4_rate', '4位率 %'],
                      ['win_rate', '和牌率 %'],
                      ['deal_in_rate', '放铳率 %'],
                      ['riichi_rate', '立直率 %'],
                      ['call_rate', '副露率 %'],
                      ['avg_win_points', '平均打点'],
                      ['avg_deal_in_points', '平均铳点'],
                      ['draw_tenpai_rate', '流听率 %'],
                      ['bust_rate', '被飞率 %'],
                    ].map(([k, lbl]) => (
                      <label key={k} className="block">
                        <span className="text-[10px] text-stone-400">{lbl}</span>
                        <input
                          type="text"
                          value={ocrFields[k as keyof OcrParsedFields]}
                          onChange={(e) => setOcrFields((prev) => ({ ...prev, [k]: e.target.value }))}
                          className="w-full mt-0.5 bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-xs font-mono text-white"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-stone-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncGoalFromOcr}
                        onChange={(e) => setSyncGoalFromOcr(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      同时把升段目标更新为识别到的段位与当前 PT
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {busy ? '入库中…' : '确认入库并合并分析'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Section 1B: Public amae-koromo (Gold+) */}
            <div className="bg-black/25 border border-white/10 rounded-xl p-3.5 space-y-3">
              <div className="font-bold text-amber-200 flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5" />
                免截图 API 直连：雀魂牌谱屋（金之间 / 玉之间 / 王座之间全自动）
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
                  placeholder="输入雀魂昵称搜索（金/玉/王座之间可直接拉取 50+ 项）..."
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
                <span className="text-stone-400 shrink-0 text-[11px]">已知牌谱屋 UID 直绑：</span>
                <input
                  type="number"
                  value={msDirectUid}
                  onChange={(e) => setMsDirectUid(e.target.value)}
                  placeholder="数字 UID"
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
          </div>
        )}

        {/* ==================== TAB 2: TENHOU ==================== */}
        {tab === 'tenhou' && (
          <div className="space-y-4 text-xs">
            {/* Section 2A: Draggable 1-Click Tenhou Bookmarklet */}
            <div className="bg-sky-950/35 border border-sky-500/45 rounded-xl p-4 space-y-3">
              <div>
                <div className="font-bold text-sky-200 flex items-center gap-1.5 text-sm">
                  <Bookmark className="w-4 h-4 text-sky-400" />
                  天凤网页版一键同步书签（自动抓全桌牌谱 → .mjlog 解析引擎）
                </div>
                <div className="text-[11px] text-stone-300 mt-0.5">
                  天凤网页版（<span className="font-mono text-sky-300">tenhou.net/3/</span> 或 <span className="font-mono text-sky-300">/4/</span>）为纯 HTML5 页面，点一下书签即可扫描你的全部上级/特上/一般/凤凰牌谱并下载官方 <span className="font-mono">.mjlog</span>，补齐每场<b>可点击官链</b>与 <b>30+ 项局内攻防数据</b>！
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 bg-black/35 border border-white/10 rounded-xl p-3">
                <DraggableBookmarklet
                  href={thBookmarklet}
                  label="同步天凤牌谱到雀道"
                  onTip={(msg) => setOkMsg(msg)}
                />
                <span className="text-[11px] text-amber-200 font-semibold">
                  ← 按住直接拖到浏览器「书签栏」！（在天凤网页版先点开左下角「牌谱」再点此书签）
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-300">
                <span>支持 Chrome / Edge / Arc / Firefox；自动去重缓存 `.mjlog`。</span>
                <button
                  type="button"
                  onClick={() => copyText('th_bm', thBookmarklet)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-stone-200 cursor-pointer shrink-0"
                >
                  {copiedKey === 'th_bm' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'th_bm' ? '已复制书签网址' : '手动新建书签：复制网址'}
                </button>
              </div>
            </div>

            {/* Section 2B: Nodocchi Full Match History Sync */}
            <form onSubmit={handleBindTenhou} className="bg-black/25 border border-white/10 rounded-xl p-3.5 space-y-3">
              <div className="font-bold text-stone-200 flex items-center gap-1.5">
                <CloudDownload className="w-3.5 h-3.5 text-emerald-400" />
                Nodocchi 全历史战绩拉取（全桌顺位 + R 值 + 自动解析公开 .mjlog）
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
                  {busy ? '正在拉取并解析 .mjlog…' : '同步 Nodocchi 战绩'}
                </button>
              </div>
            </form>

            {/* Section 2C: Batch Paste URLs OR Upload local .mjlog/.xml files */}
            <div className="bg-black/25 border border-white/10 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-stone-200 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-sky-400" />
                  批量粘贴天凤牌谱链接 / 上传本地 .mjlog 文件
                </span>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".mjlog,.xml,.txt"
                    className="hidden"
                    onChange={(e) => handleUploadMjlogFiles(e.target.files)}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-sky-200 font-semibold cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    上传本地 .mjlog / .txt 文件
                  </button>
                </div>
              </div>

              <textarea
                rows={2}
                value={thLogUrlsText}
                onChange={(e) => setThLogUrlsText(e.target.value)}
                placeholder="粘贴多行天凤牌谱链接或 ID（如 https://tenhou.net/0/?log=2026120123gm-0089-0000-97be1e36），自动下载解析…"
                className="w-full bg-black/40 border border-white/15 rounded-lg p-2 text-xs text-white font-mono"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || !thLogUrlsText.trim()}
                  onClick={handleSyncTenhouLogs}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold cursor-pointer"
                >
                  <CloudDownload className="w-3.5 h-3.5" />
                  {busy ? '正在解析 .mjlog…' : '批量解析并补齐官链'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 3: MANUAL FALLBACK ==================== */}
        {tab === 'manual' && (
          <form onSubmit={handleSaveManual} className="space-y-3 text-xs">
            <div className="bg-black/30 border border-white/10 rounded-xl p-3 text-[11px] text-stone-300 leading-relaxed">
              手动补录备用页。平时优先用第一个标签页的「截图 ⌘+V 自动识别」或「牌谱屋直连」，完全无需手填。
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
