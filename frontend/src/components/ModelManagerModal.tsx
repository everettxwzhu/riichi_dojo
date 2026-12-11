import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Download, FolderOpen, Loader2, X } from 'lucide-react';
import { api } from '../api';
import type { EngineInfo, MortalModelCatalogItem } from '../types';

interface ModelManagerModalProps {
  engines: EngineInfo[];
  onClose: () => void;
  onRefreshEngines: () => void;
}

export const ModelManagerModal: React.FC<ModelManagerModalProps> = ({
  engines,
  onClose,
  onRefreshEngines,
}) => {
  const [catalog, setCatalog] = useState<MortalModelCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadCatalog = async () => {
    try {
      const list = await api.getModelsCatalog();
      setCatalog(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  // Poll while any download is running
  useEffect(() => {
    const anyDownloading = catalog.some((m) => m.downloading);
    if (!anyDownloading) return;
    const timer = setInterval(async () => {
      const list = await api.getModelsCatalog();
      setCatalog(list);
      if (!list.some((m) => m.downloading)) {
        onRefreshEngines();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [catalog, onRefreshEngines]);

  const handleDownload = async (key: string) => {
    await api.downloadModel(key);
    await loadCatalog();
  };

  const akochanEngines = engines.filter((e) => e.kind === 'akochan');

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[680px] max-h-[85vh] bg-[#121e1b] border border-emerald-700/60 rounded-2xl shadow-2xl flex flex-col text-stone-100">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-bold">引擎与模型库（多权重 / 争一 / 避四 / 均衡）</h3>
          </div>
          <button type="button" onClick={onClose} className="text-stone-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Mortal Weights */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-emerald-300">1. Mortal 开源多版本权重（PyTorch + libriichi）</h4>
              <span className="text-[11px] text-stone-400">通过国内镜像站一键拉取</span>
            </div>

            {loading ? (
              <div className="text-xs text-stone-400 py-4">加载模型列表中…</div>
            ) : (
              <div className="space-y-2">
                {catalog.map((m) => (
                  <div
                    key={m.key}
                    className="flex items-center justify-between gap-3 bg-black/30 border border-white/10 rounded-xl px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-white">{m.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          {m.style}
                        </span>
                        <span className="text-[10px] font-mono text-stone-400">
                          {m.installed ? `${m.file_size_mb} MB` : m.size_hint}
                        </span>
                      </div>
                      <p className="text-[11px] text-stone-400 mt-1">{m.description}</p>
                      {m.download_error && (
                        <p className="text-[11px] text-red-300 mt-1">下载失败：{m.download_error}</p>
                      )}
                    </div>

                    <div className="shrink-0">
                      {m.installed ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-4 h-4" />
                          已就绪
                        </span>
                      ) : m.downloading ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-amber-300">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          下载中…
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDownload(m.key)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          一键下载
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-start gap-2 bg-emerald-950/35 border border-emerald-700/40 rounded-xl px-3.5 py-2.5 text-[11px] text-stone-300">
              <FolderOpen className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <strong>支持任意社区 Mortal 权重热插拔：</strong>
                如果你从 Akagi / MahjongCopilot 社区拿到其他风格的权重（如 M-League 争一版、雀魂特化版{' '}
                <code className="px-1 py-0.5 bg-black/40 rounded text-emerald-200">.pth</code> 文件），直接放进项目下的{' '}
                <code className="px-1 py-0.5 bg-black/40 rounded text-emerald-200">models/</code> 目录，重启或刷新即可自动识别加载！
              </div>
            </div>
          </section>

          {/* Akochan Presets */}
          <section className="space-y-2">
            <h4 className="text-sm font-bold text-sky-300">2. Akochan 三套顺位战术预设（本地 C++ 已编译就绪）</h4>
            <div className="grid grid-cols-3 gap-2">
              {akochanEngines.map((e) => (
                <div key={e.id} className="bg-black/30 border border-white/10 rounded-xl p-3">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs text-white">{e.name}</span>
                    {e.available && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                  </div>
                  <p className="text-[11px] text-stone-400 leading-relaxed">{e.description}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Other ecosystem models note */}
          <section className="bg-black/25 border border-white/10 rounded-xl p-3.5 text-[11px] text-stone-400 space-y-1">
            <div className="font-semibold text-stone-200 text-xs">关于其他日麻 AI 模型</div>
            <p>• <strong>开源可本地扩展</strong>：如 <strong>Kanachan</strong>（深度学习，走 MJAI 协议），后续按同样 MJAI 子进程接口即可挂入。</p>
            <p>• <strong>闭源无本地权重</strong>：如 <strong>NAGA</strong>（各性格付费模型）、微软 <strong>Suphx</strong>、腾讯 <strong>LuckyJ</strong> 均未开源权重，无法本地离线运行。</p>
          </section>
        </div>

        <div className="px-5 py-3 border-t border-white/10 flex justify-end">
          <button
            type="button"
            onClick={() => {
              onRefreshEngines();
              onClose();
            }}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-stone-700 hover:bg-stone-600 text-white cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
