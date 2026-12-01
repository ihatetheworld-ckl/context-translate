import type { ApiConfig, ApiPresetId, UserSettings } from './types';

export const SETTINGS_STORAGE_KEY = 'ct_user_settings_v1';

export interface ApiPresetMeta {
  id: ApiPresetId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  hint: string;
}

export const API_PRESETS: Record<ApiPresetId, ApiPresetMeta> = {
  zhipu: {
    id: 'zhipu',
    label: '智谱 BigModel',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash-250414',
    requiresKey: true,
    hint: '国内直连，glm-4-flash-250414 免费快速，中英互译流畅',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    hint: '中文语境翻译表现极佳且性价比高',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    hint: '多语种均衡稳定，响应快速',
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini (OpenAI 兼容)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
    hint: '使用 Google AI Studio API Key，长上下文理解强',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (本地模型)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
    hint: '本地离线运行，无需 API Key（需开启 OLLAMA_ORIGINS=*）',
  },
  custom: {
    id: 'custom',
    label: '自定义 OpenAI 兼容',
    baseUrl: '',
    defaultModel: '',
    requiresKey: true,
    hint: '兼容 OpenRouter、硅基流动、OneAPI、vLLM 等端点',
  },
};

export const DEFAULT_SETTINGS: UserSettings = {
  provider: 'openai-compatible',
  api: {
    preset: 'zhipu',
    baseUrl: API_PRESETS.zhipu.baseUrl,
    apiKey: '',
    model: API_PRESETS.zhipu.defaultModel,
    temperature: 0.2,
  },
  sourceLang: 'auto',
  targetLang: 'zh-CN',
  displayMode: 'bilingual',
  style: 'natural',
  autoPrompt: true,
  promptThreshold: 0.6,
  glossary: [],
  neverPromptDomains: [],
  autoTranslateDomains: [],
  concurrency: 3,
};

export function normalizeBaseUrl(url: string): string {
  return (url || '').trim().replace(/\/+$/, '');
}

export function isApiConfigReady(api: ApiConfig): boolean {
  const baseUrl = normalizeBaseUrl(api.baseUrl);
  const model = (api.model || '').trim();
  if (!baseUrl || !model) return false;
  const isLocal =
    api.preset === 'ollama' ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(baseUrl);
  if (isLocal) return true;
  return Boolean((api.apiKey || '').trim());
}

export function mergeSettings(raw: Partial<UserSettings> | undefined): UserSettings {
  if (!raw) return structuredClone(DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    api: {
      ...DEFAULT_SETTINGS.api,
      ...(raw.api ?? {}),
    },
    glossary: Array.isArray(raw.glossary) ? raw.glossary : [],
    neverPromptDomains: Array.isArray(raw.neverPromptDomains) ? raw.neverPromptDomains : [],
    autoTranslateDomains: Array.isArray(raw.autoTranslateDomains)
      ? raw.autoTranslateDomains
      : [],
  };
}

export async function getSettings(): Promise<UserSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const result = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  return mergeSettings(result[SETTINGS_STORAGE_KEY] as Partial<UserSettings> | undefined);
}

export async function saveSettings(partial: Partial<UserSettings>): Promise<UserSettings> {
  const current = await getSettings();
  const next = mergeSettings({
    ...current,
    ...partial,
    api: partial.api ? { ...current.api, ...partial.api } : current.api,
  });
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: next });
  }
  return next;
}

export function subscribeSettings(callback: (settings: UserSettings) => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: string
  ) => {
    if (areaName !== 'local') return;
    const change = changes[SETTINGS_STORAGE_KEY];
    if (change) {
      callback(mergeSettings(change.newValue as Partial<UserSettings> | undefined));
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export async function addNeverPromptDomain(domain: string): Promise<UserSettings> {
  const clean = domain.trim().toLowerCase();
  const settings = await getSettings();
  if (!clean) return settings;
  const neverPromptDomains = Array.from(new Set([...settings.neverPromptDomains, clean]));
  const autoTranslateDomains = settings.autoTranslateDomains.filter((d) => d !== clean);
  return saveSettings({ neverPromptDomains, autoTranslateDomains });
}

export async function addAutoTranslateDomain(domain: string): Promise<UserSettings> {
  const clean = domain.trim().toLowerCase();
  const settings = await getSettings();
  if (!clean) return settings;
  const autoTranslateDomains = Array.from(new Set([...settings.autoTranslateDomains, clean]));
  const neverPromptDomains = settings.neverPromptDomains.filter((d) => d !== clean);
  return saveSettings({ autoTranslateDomains, neverPromptDomains });
}

export async function removeDomainRule(domain: string): Promise<UserSettings> {
  const clean = domain.trim().toLowerCase();
  const settings = await getSettings();
  return saveSettings({
    neverPromptDomains: settings.neverPromptDomains.filter((d) => d !== clean),
    autoTranslateDomains: settings.autoTranslateDomains.filter((d) => d !== clean),
  });
}
