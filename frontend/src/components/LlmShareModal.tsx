import React, { useState } from 'react';
import { Check, Code2, Copy, MessageSquareText, Sparkles, X } from 'lucide-react';
import type { RdmpPacket } from '../types';

interface LlmShareModalProps {
  packet: RdmpPacket;
  onClose: () => void;
}

export const LlmShareModal: React.FC<LlmShareModalProps> = ({ packet, onClose }) => {
  const [tab, setTab] = useState<'prompt' | 'json'>('prompt');
  const [copied, setCopied] = useState(false);

  const activeText =
    tab === 'prompt'
      ? packet.prompt_markdown
      : JSON.stringify(packet.protocol_json, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for non-HTTPS clipboard contexts
      const ta = document.createElement('textarea');
      ta.value = activeText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[760px] max-h-[88vh] flex flex-col bg-[#0f1b18] border border-emerald-600/50 rounded-2xl shadow-2xl text-stone-100 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between bg-black/25">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="font-bold text-sm text-white truncate">
                分享局面给 LLM 深度解读（{packet.schema}）
              </h3>
            </div>
            <p className="text-[11px] text-stone-400 mt-0.5 truncate">{packet.summary}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-stone-400 hover:text-white p-1 rounded cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Info + Format Switcher */}
        <div className="px-5 py-2.5 bg-emerald-950/35 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1 bg-black/40 p-0.5 rounded-lg border border-white/10">
            <button
              type="button"
              onClick={() => setTab('prompt')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                tab === 'prompt'
                  ? 'bg-emerald-600 text-white'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              直接粘贴 Prompt（推荐）
            </button>
            <button
              type="button"
              onClick={() => setTab('json')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                tab === 'json'
                  ? 'bg-sky-600 text-white'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              RDMP v1.0 协议 JSON
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold shadow cursor-pointer transition-colors ${
              copied
                ? 'bg-emerald-500 text-white'
                : 'bg-amber-500 hover:bg-amber-400 text-stone-950'
            }`}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? '已复制到剪贴板！' : tab === 'prompt' ? '一键复制给 Claude / GPT / DeepSeek' : '复制协议 JSON'}
          </button>
        </div>

        <div className="px-5 py-2 text-[11px] text-emerald-300/85 bg-black/20 border-b border-white/5">
          协议内置由本地 Rust 引擎预计算的精确向听、进张枚数、宝牌及对立直者现物/筋/壁安全度，杜绝大模型算错牌。
        </div>

        {/* Preview Box */}
        <div className="flex-1 overflow-y-auto p-4 bg-[#0a1210]">
          <pre className="text-xs font-mono text-stone-200 whitespace-pre-wrap leading-relaxed select-all">
            {activeText}
          </pre>
        </div>
      </div>
    </div>
  );
};
