import React, { useEffect, useState } from 'react';
import { Bot, CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { api } from '../api';
import type { LlmSettingsPublic } from '../types';

interface LlmSettingsModalProps {
  onClose: () => void;
  onSaved?: (settings: LlmSettingsPublic) => void;
}

export const LlmSettingsModal: React.FC<LlmSettingsModalProps> = ({ onClose, onSaved }) => {
  const [settings, setSettings] = useState<LlmSettingsPublic | null>(null);
  const [provider, setProvider] = useState('deepseek');
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1');
  const [model, setModel] = useState('deepseek-chat');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api
      .getLlmSettings()
      .then((s) => {
        setSettings(s);
        setProvider(s.provider);
        setBaseUrl(s.base_url);
        setModel(s.model);
      })
      .catch(() => {});
  }, []);

  const activePreset = settings?.presets.find((p) => p.id === provider);

  const handleSelectPreset = (id: string) => {
    setProvider(id);
    const p = settings?.presets.find((x) => x.id === id);
    if (p && id !== 'custom') {
      setBaseUrl(p.base_url);
      if (p.default_model) setModel(p.default_model);
    }
    setStatusMsg(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const updated = await api.saveLlmSettings({
        provider,
        base_url: baseUrl,
        model,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      });
      setSettings(updated);
      setApiKeyInput('');
      onSaved?.(updated);
      setStatusMsg({
        ok: updated.configured,
        text: updated.configured ? `已保存！当前模型：${updated.model}` : '配置尚未完整，请填写 API Key 或 Base URL',
      });
    } catch (e) {
      setStatusMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setStatusMsg(null);
    try {
      const saved = await api.saveLlmSettings({
        provider,
        base_url: baseUrl,
        model,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      });
      setSettings(saved);
      setApiKeyInput('');
      onSaved?.(saved);
      const res = await api.testLlmSettings();
      if (res.ok) {
        setStatusMsg({ ok: true, text: `连接测试成功（${res.model}）：${res.reply}` });
      } else {
        setStatusMsg({ ok: false, text: res.error || '连接失败' });
      }
    } catch (e) {
      setStatusMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[600px] bg-[#0f1b18] border border-emerald-600/55 rounded-2xl shadow-2xl text-stone-100 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between bg-black/25">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-emerald-400" />
            <h3 className="font-bold text-sm text-white">内置直连 LLM 教练配置</h3>
          </div>
          <button type="button" onClick={onClose} className="text-stone-400 hover:text-white p-1 rounded cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <p className="text-stone-400 leading-relaxed">
            配置后，在「牌谱复盘（整局总评 & 单手解析）」、「实时指导」、「特训道场」和「恶手错题本」中均可一键流式解读 Mortal / Akochan 选择。密钥仅存在本机 <code className="text-emerald-300">data/llm_settings.json</code>，绝不上传。
          </p>

          <div className="space-y-1.5">
            <div className="text-stone-300 font-semibold">选择服务商预设</div>
            <div className="flex flex-wrap gap-1.5">
              {(settings?.presets || []).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                    provider === p.id
                      ? 'bg-emerald-600 border-emerald-400 text-white font-bold'
                      : 'bg-black/35 border-white/10 text-stone-300 hover:bg-white/5'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
            {activePreset?.hint && <div className="text-[11px] text-stone-400">{activePreset.hint}</div>}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-stone-400 mb-1">API Base URL（OpenAI 兼容）</label>
              <input
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.deepseek.com/v1"
                className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-stone-100"
              />
            </div>

            <div>
              <label className="block text-[11px] text-stone-400 mb-1">模型名称</label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="deepseek-chat / gemini-2.5-flash / gpt-4.1-mini"
                className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-stone-100"
              />
              {activePreset && activePreset.suggested_models.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {activePreset.suggested_models.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setModel(m)}
                      className="text-[11px] px-2 py-0.5 rounded bg-white/5 hover:bg-white/15 border border-white/10 text-stone-200 cursor-pointer"
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] text-stone-400 mb-1">
                API Key{' '}
                {settings?.has_api_key && (
                  <span className="text-emerald-300 font-mono">（已保存 {settings.api_key_masked}）</span>
                )}
              </label>
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  activePreset?.requires_key === false
                    ? '本地 Ollama 无需填写'
                    : settings?.has_api_key
                      ? '留空则继续使用已保存的密钥'
                      : '粘贴你的 API Key'
                }
                className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-stone-100"
              />
            </div>
          </div>

          {statusMsg && (
            <div
              className={`rounded-xl px-3.5 py-2.5 border flex items-center gap-2 ${
                statusMsg.ok
                  ? 'bg-emerald-950/50 border-emerald-500/45 text-emerald-200'
                  : 'bg-red-950/50 border-red-500/45 text-red-200'
              }`}
            >
              {statusMsg.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 text-red-400" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
            <button
              type="button"
              disabled={testing}
              onClick={handleTest}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-stone-100 cursor-pointer disabled:opacity-40"
            >
              {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              保存并测试连通性
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer disabled:opacity-40"
            >
              {saving ? '保存中…' : '保存配置'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
