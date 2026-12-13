import React, { useEffect, useMemo, useState } from 'react';
import { Bot, CheckCircle2, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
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
  const [model, setModel] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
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
        setModel(s.model || '');
        if (s.cached_models && s.cached_models.length > 0) {
          setFetchedModels(s.cached_models);
        }
      })
      .catch(() => {});
  }, []);

  const activePreset = settings?.presets.find((p) => p.id === provider);

  const visibleModels = useMemo(() => {
    const base = fetchedModels.length > 0 ? fetchedModels : activePreset?.suggested_models || [];
    const q = modelFilter.trim().toLowerCase();
    if (!q) return base;
    return base.filter((m) => m.toLowerCase().includes(q));
  }, [fetchedModels, activePreset, modelFilter]);

  const handleSelectPreset = (id: string) => {
    setProvider(id);
    const p = settings?.presets.find((x) => x.id === id);
    if (p && id !== 'custom') {
      setBaseUrl(p.base_url);
    }
    setFetchedModels([]);
    setModel('');
    setStatusMsg(null);
  };

  const handleFetchModels = async (saveFirst = false) => {
    setFetchingModels(true);
    setStatusMsg(null);
    try {
      if (saveFirst) {
        const saved = await api.saveLlmSettings({
          provider,
          base_url: baseUrl,
          model,
          api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
        });
        setSettings(saved);
        setApiKeyInput('');
        onSaved?.(saved);
      }
      const res = await api.fetchLlmModels({
        provider,
        base_url: baseUrl,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      });
      if (!res.ok) {
        setStatusMsg({ ok: false, text: res.error || '拉取模型列表失败' });
        return [];
      }
      setFetchedModels(res.models);
      const nextModel = model && res.models.includes(model) ? model : res.models[0] || '';
      if (!model && nextModel) {
        setModel(nextModel);
      }
      const savedAfter = await api.saveLlmSettings({
        provider,
        base_url: baseUrl,
        model: nextModel,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
        cached_models: res.models,
      });
      setSettings(savedAfter);
      setApiKeyInput('');
      onSaved?.(savedAfter);
      setStatusMsg({
        ok: true,
        text: `已从接口拉取 ${res.models.length} 个可用模型！后续在复盘/解读界面也可随时切换模型。`,
      });
      return res.models;
    } catch (e) {
      setStatusMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      return [];
    } finally {
      setFetchingModels(false);
    }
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
        cached_models: fetchedModels.length > 0 ? fetchedModels : undefined,
      });
      setSettings(updated);
      setApiKeyInput('');
      onSaved?.(updated);

      if (!updated.configured) {
        setStatusMsg({ ok: false, text: '配置尚未完整，请填写 API Base URL 与 API Key' });
        return;
      }
      // Automatically pull live models right after saving credentials if we don't have them yet!
      if (fetchedModels.length === 0) {
        const res = await api.fetchLlmModels({ provider, base_url: baseUrl });
        if (res.ok && res.models.length > 0) {
          setFetchedModels(res.models);
          const refreshed = await api.getLlmSettings();
          setSettings(refreshed);
          if (!model && refreshed.model) setModel(refreshed.model);
          onSaved?.(refreshed);
          setStatusMsg({
            ok: true,
            text: `已保存接口并自动拉取 ${res.models.length} 个可用模型（解读时可随时切换）。`,
          });
          return;
        }
      }
      setStatusMsg({
        ok: true,
        text: updated.model
          ? `已保存！默认模型：${updated.model}（解读时可随时切换）`
          : '接口连接已保存！解读时将自动拉取并任选模型。',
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
        cached_models: fetchedModels.length > 0 ? fetchedModels : undefined,
      });
      setSettings(saved);
      setApiKeyInput('');
      onSaved?.(saved);
      const res = await api.testLlmSettings(model || undefined);
      if (res.ok) {
        const refreshed = await api.getLlmSettings();
        setSettings(refreshed);
        if (refreshed.cached_models?.length) setFetchedModels(refreshed.cached_models);
        if (!model && res.model) setModel(res.model);
        onSaved?.(refreshed);
        setStatusMsg({ ok: true, text: `连接测试成功（${res.model || '已连通'}）：${res.reply}` });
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
      <div className="w-full max-w-[620px] max-h-[90vh] flex flex-col bg-[#0f1b18] border border-emerald-600/55 rounded-2xl shadow-2xl text-stone-100 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between bg-black/25">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-emerald-400" />
            <h3 className="font-bold text-sm text-white">内置直连 LLM 教练配置</h3>
          </div>
          <button type="button" onClick={onClose} className="text-stone-400 hover:text-white p-1 rounded cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs overflow-y-auto">
          <p className="text-stone-400 leading-relaxed">
            只需填写 <b className="text-stone-200">Base URL + API Key</b> 即可完成接入，**不会在配置阶段锁定模型**——系统会自动从接口的 <code className="text-emerald-300">/models</code> 拉取可用模型，之后在复盘、实时指导和解读弹窗里随时下拉切换。密钥仅存在本机 <code className="text-emerald-300">data/llm_settings.json</code>。
          </p>

          <div className="space-y-1.5">
            <div className="text-stone-300 font-semibold">1. 选择服务商预设</div>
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
              <label className="block text-[11px] text-stone-400 mb-1">2. API Base URL（OpenAI 兼容）</label>
              <input
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.deepseek.com/v1"
                className="w-full bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-stone-100"
              />
            </div>

            <div>
              <label className="block text-[11px] text-stone-400 mb-1">
                3. API Key{' '}
                {settings?.has_api_key && (
                  <span className="text-emerald-300 font-mono">（已保存 {settings.api_key_masked}）</span>
                )}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={
                    activePreset?.requires_key === false
                      ? '本地 Ollama 无需填写'
                      : settings?.has_api_key
                        ? '留空则沿用已保存密钥'
                        : '粘贴你的 API Key'
                  }
                  className="flex-1 bg-black/45 border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-stone-100"
                />
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={() => handleFetchModels(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/90 hover:bg-amber-400 disabled:opacity-40 text-stone-950 font-bold shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                  {fetchingModels ? '拉取中…' : '拉取模型列表'}
                </button>
              </div>
            </div>

            {/* Optional default model picker populated dynamically from /models */}
            <div className="bg-black/30 border border-white/10 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-stone-300">
                  默认首选模型（可选，解读时可随时切换）
                </span>
                {fetchedModels.length > 0 && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                    已同步 {fetchedModels.length} 个在线模型
                  </span>
                )}
              </div>

              {fetchedModels.length > 10 && (
                <input
                  type="text"
                  value={modelFilter}
                  onChange={(e) => setModelFilter(e.target.value)}
                  placeholder="搜索筛选模型名（如 deepseek / gemini / gpt / claude）…"
                  className="w-full bg-black/45 border border-white/10 rounded-lg px-2.5 py-1 text-[11px] text-stone-200"
                />
              )}

              <div className="flex items-center gap-2">
                <select
                  value={visibleModels.includes(model) ? model : ''}
                  onChange={(e) => setModel(e.target.value)}
                  className="flex-1 bg-[#182521] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-mono text-stone-100"
                >
                  <option value="">
                    {visibleModels.length > 0
                      ? '（自动使用首个模型 / 解读时再选）'
                      : '（请先点「拉取模型列表」或右侧手动输入）'}
                  </option>
                  {visibleModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="或手动填模型 ID"
                  className="w-[175px] bg-black/45 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-mono text-stone-100"
                />
              </div>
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
              测试连通性
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer disabled:opacity-40"
            >
              {saving ? '保存中…' : '保存并同步模型'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
