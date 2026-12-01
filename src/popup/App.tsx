import { useCallback, useEffect, useState } from 'react';
import {
  getLanguageLabel,
  SOURCE_LANGUAGE_OPTIONS,
  SUPPORTED_LANGUAGES,
} from '@/shared/languages';
import {
  addAutoTranslateDomain,
  addNeverPromptDomain,
  getSettings,
  removeDomainRule,
  saveSettings,
} from '@/shared/storage';
import type {
  DisplayMode,
  RuntimeMessage,
  TabTranslationState,
  UserSettings,
} from '@/shared/types';

async function sendToActiveTab(message: RuntimeMessage): Promise<TabTranslationState | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return null;
  try {
    return (await chrome.tabs.sendMessage(tab.id, message)) as TabTranslationState;
  } catch {
    return null;
  }
}

export function App() {
  const [tabState, setTabState] = useState<TabTranslationState | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [hostname, setHostname] = useState<string>('');
  const [unsupportedPage, setUnsupportedPage] = useState(false);

  const refreshState = useCallback(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      try {
        const url = new URL(tab.url);
        if (url.protocol === 'http:' || url.protocol === 'https:') {
          setHostname(url.hostname.toLowerCase());
        } else {
          setUnsupportedPage(true);
        }
      } catch {
        setUnsupportedPage(true);
      }
    }
    const res = await sendToActiveTab({ type: 'GET_TAB_STATE' });
    if (res) {
      setTabState(res);
    } else if (tab?.url && /^https?:/.test(tab.url)) {
      // Content script might not be injected yet on tabs opened before install
      setUnsupportedPage(true);
    }
  }, []);

  useEffect(() => {
    void getSettings().then(setSettings);
    void refreshState();
  }, [refreshState]);

  useEffect(() => {
    if (tabState?.status !== 'translating') return;
    const timer = setInterval(() => {
      void sendToActiveTab({ type: 'GET_TAB_STATE' }).then((res) => {
        if (res) setTabState(res);
      });
    }, 500);
    return () => clearInterval(timer);
  }, [tabState?.status]);

  const displayMode: DisplayMode =
    tabState?.displayMode ?? settings?.displayMode ?? 'bilingual';
  const sourceLang = tabState?.sourceLang ?? settings?.sourceLang ?? 'auto';
  const targetLang = tabState?.targetLang ?? settings?.targetLang ?? 'zh-CN';
  const status = tabState?.status ?? 'idle';

  const handleTranslateClick = async () => {
    if (status === 'translating') {
      const next = await sendToActiveTab({ type: 'STOP_TRANSLATE' });
      if (next) setTabState(next);
      return;
    }
    if (status === 'translated') {
      const next = await sendToActiveTab({ type: 'RESTORE_PAGE' });
      if (next) setTabState(next);
      return;
    }
    const next = await sendToActiveTab({
      type: 'START_TRANSLATE',
      sourceLang,
      targetLang,
    });
    if (next) setTabState(next);
  };

  const handleModeChange = async (mode: DisplayMode) => {
    const updated = await saveSettings({ displayMode: mode });
    setSettings(updated);
    const next = await sendToActiveTab({ type: 'SET_DISPLAY_MODE', displayMode: mode });
    if (next) setTabState(next);
  };

  const handleLanguagesChange = async (nextSource: string, nextTarget: string) => {
    const updated = await saveSettings({
      sourceLang: nextSource,
      targetLang: nextTarget,
    });
    setSettings(updated);
    const next = await sendToActiveTab({
      type: 'SET_LANGUAGES',
      sourceLang: nextSource,
      targetLang: nextTarget,
    });
    if (next) setTabState(next);
  };

  const handleSwapEnZh = async () => {
    if (targetLang === 'zh-CN') {
      await handleLanguagesChange('zh-CN', 'en');
    } else {
      await handleLanguagesChange('en', 'zh-CN');
    }
  };

  const isAlwaysTranslate = Boolean(
    hostname && settings?.autoTranslateDomains.includes(hostname)
  );
  const isNeverPrompt = Boolean(
    hostname && settings?.neverPromptDomains.includes(hostname)
  );

  const toggleAlwaysTranslate = async () => {
    if (!hostname) return;
    const next = isAlwaysTranslate
      ? await removeDomainRule(hostname)
      : await addAutoTranslateDomain(hostname);
    setSettings(next);
  };

  const toggleNeverPrompt = async () => {
    if (!hostname) return;
    const next = isNeverPrompt
      ? await removeDomainRule(hostname)
      : await addNeverPromptDomain(hostname);
    setSettings(next);
  };

  const openOptions = () => {
    void chrome.runtime.openOptionsPage();
  };

  const progressPct =
    tabState && tabState.totalBlocks > 0
      ? Math.min(100, Math.round((tabState.translatedBlocks / tabState.totalBlocks) * 100))
      : 0;

  return (
    <div className="w-[348px] bg-slate-50 text-slate-900 p-4 select-none">
      {/* Header */}
      <div className="flex items-center justify-between mb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 text-white font-bold text-sm flex items-center justify-center shadow-sm">
            译
          </div>
          <div>
            <h1 className="text-sm font-semibold leading-tight text-slate-900">
              ContextTranslate
            </h1>
            <p className="text-[11px] text-slate-500 truncate max-w-[190px]">
              {hostname || '语境网页翻译'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openOptions}
          title="打开扩展设置"
          className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
        >
          设置
        </button>
      </div>

      {unsupportedPage ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-600 leading-relaxed mb-3">
          当前页面暂不支持扩展翻译（如浏览器内置页面，或安装扩展前打开的标签页，请刷新网页后重试）。
        </div>
      ) : (
        <>
          {/* Status & Progress Card */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-3 mb-3 shadow-xs">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-slate-500">
                {tabState?.detectedPageLang
                  ? `检测到页面：${getLanguageLabel(tabState.detectedPageLang)}`
                  : '准备就绪'}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700">
                {tabState?.providerUsed === 'chrome-builtin' ||
                settings?.provider === 'chrome-builtin'
                  ? 'Chrome 本地引擎'
                  : 'LLM 语境引擎'}
              </span>
            </div>

            {status === 'error' && tabState?.errorMessage ? (
              <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700 leading-relaxed">
                <p>{tabState.errorMessage}</p>
                <button
                  type="button"
                  onClick={openOptions}
                  className="mt-1.5 font-semibold underline cursor-pointer"
                >
                  前往配置 API 接口 →
                </button>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
                  <span>
                    {status === 'translating'
                      ? '正在实时流式翻译…'
                      : status === 'translated'
                        ? '当前视口已翻译完成'
                        : '点击下方按钮开始翻译'}
                  </span>
                  {tabState && tabState.totalBlocks > 0 && (
                    <span className="font-mono text-[11px] text-slate-500">
                      {tabState.translatedBlocks}/{tabState.totalBlocks}
                    </span>
                  )}
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 rounded-full ${
                      status === 'translated'
                        ? 'bg-emerald-500'
                        : status === 'translating'
                          ? 'bg-blue-600'
                          : 'bg-slate-200'
                    }`}
                    style={{ width: `${status === 'idle' ? 0 : Math.max(8, progressPct)}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Primary Action Button */}
          <button
            type="button"
            onClick={handleTranslateClick}
            className={`w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-white transition shadow-xs cursor-pointer mb-3 ${
              status === 'translating'
                ? 'bg-amber-600 hover:bg-amber-700'
                : status === 'translated'
                  ? 'bg-slate-700 hover:bg-slate-800'
                  : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {status === 'translating'
              ? '停止翻译'
              : status === 'translated'
                ? '恢复网页原文'
                : '翻译当前网页'}
          </button>

          {/* Display Mode Switch */}
          <div className="mb-3">
            <div className="text-[11px] font-medium text-slate-500 mb-1.5">显示模式</div>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-200/70">
              <button
                type="button"
                onClick={() => void handleModeChange('bilingual')}
                className={`py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                  displayMode === 'bilingual'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                双语对照（默认）
              </button>
              <button
                type="button"
                onClick={() => void handleModeChange('replace')}
                className={`py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                  displayMode === 'replace'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                译文替换
              </button>
            </div>
          </div>

          {/* Language Selection */}
          <div className="mb-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-medium text-slate-500">语言方向</span>
              <button
                type="button"
                onClick={() => void handleSwapEnZh()}
                className="text-[11px] text-blue-600 hover:text-blue-700 font-medium cursor-pointer"
              >
                英 ⇄ 简中互译
              </button>
            </div>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
              <select
                value={sourceLang}
                onChange={(e) => void handleLanguagesChange(e.target.value, targetLang)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {SOURCE_LANGUAGE_OPTIONS.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
              <span className="text-slate-400 text-xs px-0.5">→</span>
              <select
                value={targetLang}
                onChange={(e) => void handleLanguagesChange(sourceLang, e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Site Rules */}
          {hostname && (
            <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => void toggleAlwaysTranslate()}
                className={`flex-1 py-1.5 px-2 rounded-lg border text-center transition cursor-pointer ${
                  isAlwaysTranslate
                    ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                {isAlwaysTranslate ? '✓ 总是翻译此站' : '总是翻译此站'}
              </button>
              <button
                type="button"
                onClick={() => void toggleNeverPrompt()}
                className={`flex-1 py-1.5 px-2 rounded-lg border text-center transition cursor-pointer ${
                  isNeverPrompt
                    ? 'border-amber-500 bg-amber-50 text-amber-700 font-medium'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                {isNeverPrompt ? '✓ 已禁用提示' : '此站不再提示'}
              </button>
            </div>
          )}
        </>
      )}

      <div className="mt-3 pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-400">
        <span>Alt+T 翻译/还原</span>
        <span>Alt+Shift+T 切换模式</span>
      </div>
    </div>
  );
}
