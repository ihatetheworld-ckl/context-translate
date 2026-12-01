import { useEffect, useState } from 'react';
import { isChromeTranslatorAvailable } from '@/providers/chrome-builtin';
import { SOURCE_LANGUAGE_OPTIONS, SUPPORTED_LANGUAGES } from '@/shared/languages';
import {
  API_PRESETS,
  DEFAULT_SETTINGS,
  getSettings,
  removeDomainRule,
  saveSettings,
} from '@/shared/storage';
import type {
  ApiPresetId,
  GlossaryEntry,
  ProviderId,
  TranslationStyle,
  UserSettings,
} from '@/shared/types';

export function App() {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [saveToast, setSaveToast] = useState<string>('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [builtinAvailability, setBuiltinAvailability] = useState<string>('检测中…');
  const [cacheCount, setCacheCount] = useState<number | null>(null);
  const [newGlossarySource, setNewGlossarySource] = useState('');
  const [newGlossaryTarget, setNewGlossaryTarget] = useState('');

  useEffect(() => {
    void getSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
    void isChromeTranslatorAvailable('en', 'zh-CN').then((status) => {
      if (status === 'readily') setBuiltinAvailability('可用（本地模型已就绪）');
      else if (status === 'downloadable') setBuiltinAvailability('可用（首次翻译自动下载语言包）');
      else setBuiltinAvailability('当前浏览器暂不可用（需桌面端 Chrome 138+）');
    });
    void refreshCacheStats();
  }, []);

  const refreshCacheStats = async () => {
    try {
      const res = (await chrome.runtime.sendMessage({ type: 'GET_CACHE_STATS' })) as {
        count?: number;
      };
      if (typeof res?.count === 'number') setCacheCount(res.count);
    } catch {
      // ignore
    }
  };

  const persist = async (next: UserSettings, toast = '设置已自动保存') => {
    setSettings(next);
    await saveSettings(next);
    setSaveToast(toast);
    setTimeout(() => setSaveToast(''), 2000);
  };

  const handlePresetChange = (preset: ApiPresetId) => {
    const meta = API_PRESETS[preset];
    void persist({
      ...settings,
      api: {
        ...settings.api,
        preset,
        baseUrl: meta.baseUrl || settings.api.baseUrl,
        model: meta.defaultModel || settings.api.model,
      },
    });
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'TEST_API_CONNECTION',
        api: settings.api,
      })) as { ok: boolean; message: string };
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '测试失败',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleAddGlossary = () => {
    const src = newGlossarySource.trim();
    const tgt = newGlossaryTarget.trim();
    if (!src || !tgt) return;
    const entry: GlossaryEntry = { source: src, target: tgt };
    const nextGlossary = [
      ...settings.glossary.filter((g) => g.source !== src),
      entry,
    ];
    setNewGlossarySource('');
    setNewGlossaryTarget('');
    void persist({ ...settings, glossary: nextGlossary }, '术语已添加');
  };

  const handleRemoveGlossary = (source: string) => {
    void persist(
      {
        ...settings,
        glossary: settings.glossary.filter((g) => g.source !== source),
      },
      '术语已移除'
    );
  };

  const handleClearCache = async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
    await refreshCacheStats();
    setSaveToast('翻译缓存已清空');
    setTimeout(() => setSaveToast(''), 2000);
  };

  const handleRemoveDomain = async (domain: string) => {
    const next = await removeDomainRule(domain);
    setSettings(next);
  };

  if (!loaded) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        加载设置中…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-violet-600 text-white font-bold text-lg flex items-center justify-center shadow-sm">
              译
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">ContextTranslate 设置</h1>
              <p className="text-xs text-slate-500">
                实时无损网页结构 · 语境化自然翻译 · 默认双语对照
              </p>
            </div>
          </div>
          {saveToast && (
            <span className="px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">
              {saveToast}
            </span>
          )}
        </div>

        {/* Section 1: Engine & API */}
        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">1. 翻译引擎与内置 API 配置</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              推荐接入大模型 API 以获得贴合网站语境、地道自然的译文；未配置时可自动回退至 Chrome 本地翻译。
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {(
              [
                {
                  id: 'openai-compatible' as ProviderId,
                  title: 'LLM 语境翻译（推荐）',
                  desc: '结合网页上下文与术语表批量流式翻译，告别生硬机翻。',
                },
                {
                  id: 'chrome-builtin' as ProviderId,
                  title: 'Chrome 内置本地翻译',
                  desc: `零配置本地运行。状态：${builtinAvailability}`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => void persist({ ...settings, provider: opt.id })}
                className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
                  settings.provider === opt.id
                    ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="text-sm font-semibold text-slate-900">{opt.title}</div>
                <div className="text-xs text-slate-500 mt-1 leading-relaxed">{opt.desc}</div>
              </button>
            ))}
          </div>

          {/* API Presets */}
          <div className="space-y-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">
                快速选择 API 预设
              </label>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(API_PRESETS) as ApiPresetId[]).map((presetId) => {
                  const meta = API_PRESETS[presetId];
                  const active = settings.api.preset === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      onClick={() => handlePresetChange(presetId)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                {API_PRESETS[settings.api.preset].hint}
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Base URL
                </label>
                <input
                  type="text"
                  value={settings.api.baseUrl}
                  onChange={(e) =>
                    void persist({
                      ...settings,
                      api: { ...settings.api, baseUrl: e.target.value },
                    })
                  }
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  模型名称 (Model)
                </label>
                <input
                  type="text"
                  value={settings.api.model}
                  onChange={(e) =>
                    void persist({
                      ...settings,
                      api: { ...settings.api, model: e.target.value },
                    })
                  }
                  placeholder="deepseek-chat"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                API Key
              </label>
              <div className="flex gap-2">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={settings.api.apiKey}
                  onChange={(e) =>
                    void persist({
                      ...settings,
                      api: { ...settings.api, apiKey: e.target.value },
                    })
                  }
                  placeholder={
                    API_PRESETS[settings.api.preset].requiresKey
                      ? '输入你的 API Key（仅保存在本地浏览器存储）'
                      : '本地模型通常留空即可'
                  }
                  className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  {showKey ? '隐藏' : '显示'}
                </button>
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleTestConnection()}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {testing ? '测试中…' : '测试连通性'}
                </button>
              </div>
              {testResult && (
                <p
                  className={`mt-2 text-xs ${
                    testResult.ok ? 'text-emerald-600' : 'text-red-600'
                  }`}
                >
                  {testResult.message}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Section 2: Preferences */}
        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
          <h2 className="text-base font-semibold text-slate-900">2. 翻译偏好与行为设置</h2>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">默认源语言</label>
              <select
                value={settings.sourceLang}
                onChange={(e) => void persist({ ...settings, sourceLang: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
              >
                {SOURCE_LANGUAGE_OPTIONS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">默认目标语言</label>
              <select
                value={settings.targetLang}
                onChange={(e) => void persist({ ...settings, targetLang: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">默认显示模式</label>
              <select
                value={settings.displayMode}
                onChange={(e) =>
                  void persist({
                    ...settings,
                    displayMode: e.target.value as 'bilingual' | 'replace',
                  })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
              >
                <option value="bilingual">双语对照（默认）</option>
                <option value="replace">译文替换</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">译文风格</label>
            <div className="grid sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'natural', title: '自然流畅', desc: '贴合母语表达与网站语境' },
                  { id: 'technical', title: '技术文档', desc: '保留 API/代码术语，准确严谨' },
                  { id: 'concise', title: '精简干练', desc: '适合界面菜单与快速浏览' },
                ] as Array<{ id: TranslationStyle; title: string; desc: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void persist({ ...settings, style: item.id })}
                  className={`text-left p-3 rounded-xl border cursor-pointer ${
                    settings.style === item.id
                      ? 'border-blue-600 bg-blue-50/50'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <div>
              <div className="text-sm font-medium text-slate-900">外语网页自动询问翻译</div>
              <div className="text-xs text-slate-500">
                仅当检测到网页大部分正文非目标语言（≥ {Math.round(settings.promptThreshold * 100)}%）时在右上角轻量询问，无悬浮球与划词打扰。
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoPrompt}
              onChange={(e) => void persist({ ...settings, autoPrompt: e.target.checked })}
              className="w-4 h-4 accent-blue-600 cursor-pointer"
            />
          </div>
        </section>

        {/* Section 3: Glossary */}
        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">3. 自定义术语表（Glossary）</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              指定专有名词或高频词的固定译法（或原样保留），让长文与技术站点翻译保持高度一致。
            </p>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={newGlossarySource}
              onChange={(e) => setNewGlossarySource(e.target.value)}
              placeholder="原文术语（如 Pull Request）"
              className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={newGlossaryTarget}
              onChange={(e) => setNewGlossaryTarget(e.target.value)}
              placeholder="期望译文/保留词（如 PR）"
              className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={handleAddGlossary}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
            >
              添加
            </button>
          </div>

          {settings.glossary.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {settings.glossary.map((g) => (
                <span
                  key={g.source}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-700"
                >
                  <span>
                    {g.source} → <strong>{g.target}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveGlossary(g.source)}
                    className="text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Section 4: Domain Rules & Cache */}
        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
          <h2 className="text-base font-semibold text-slate-900">4. 站点规则与本地缓存</h2>

          <div className="grid sm:grid-cols-2 gap-4 text-xs">
            <div className="rounded-xl border border-slate-200 p-3.5">
              <div className="font-semibold text-slate-800 mb-2">
                总是自动翻译的网站 ({settings.autoTranslateDomains.length})
              </div>
              {settings.autoTranslateDomains.length === 0 ? (
                <p className="text-slate-400">暂无</p>
              ) : (
                <ul className="space-y-1.5">
                  {settings.autoTranslateDomains.map((d) => (
                    <li key={d} className="flex items-center justify-between text-slate-600">
                      <span>{d}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveDomain(d)}
                        className="text-red-500 hover:underline cursor-pointer"
                      >
                        移除
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 p-3.5">
              <div className="font-semibold text-slate-800 mb-2">
                不再自动提示的网站 ({settings.neverPromptDomains.length})
              </div>
              {settings.neverPromptDomains.length === 0 ? (
                <p className="text-slate-400">暂无</p>
              ) : (
                <ul className="space-y-1.5">
                  {settings.neverPromptDomains.map((d) => (
                    <li key={d} className="flex items-center justify-between text-slate-600">
                      <span>{d}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveDomain(d)}
                        className="text-red-500 hover:underline cursor-pointer"
                      >
                        移除
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <div className="text-xs text-slate-600">
              本地 IndexedDB 译文缓存：{cacheCount === null ? '统计中…' : `${cacheCount} 条`}
            </div>
            <button
              type="button"
              onClick={() => void handleClearCache()}
              className="px-3.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              清空译文缓存
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
