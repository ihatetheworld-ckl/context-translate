export type DisplayMode = 'bilingual' | 'replace';
export type ProviderId = 'openai-compatible' | 'chrome-builtin';
export type TranslationStyle = 'natural' | 'technical' | 'concise';
export type ApiPresetId = 'zhipu' | 'deepseek' | 'openai' | 'gemini' | 'ollama' | 'custom';

export interface ApiConfig {
  preset: ApiPresetId;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
}

export interface GlossaryEntry {
  source: string;
  target: string;
}

export interface UserSettings {
  provider: ProviderId;
  api: ApiConfig;
  sourceLang: string;
  targetLang: string;
  displayMode: DisplayMode;
  style: TranslationStyle;
  autoPrompt: boolean;
  promptThreshold: number;
  glossary: GlossaryEntry[];
  neverPromptDomains: string[];
  autoTranslateDomains: string[];
  concurrency: number;
}

export interface PageContext {
  domain: string;
  url: string;
  title: string;
  description: string;
  headings: string[];
  detectedLang?: string;
}

export interface TranslationItem {
  id: string;
  text: string;
}

export type TranslationStatus = 'idle' | 'translating' | 'translated' | 'error';

export interface TabTranslationState {
  status: TranslationStatus;
  displayMode: DisplayMode;
  sourceLang: string;
  targetLang: string;
  totalBlocks: number;
  translatedBlocks: number;
  detectedPageLang?: string;
  providerUsed?: ProviderId;
  errorMessage?: string;
}

export const STREAM_PORT_NAME = 'ct-translate-stream';

export interface StreamBatchRequest {
  type: 'TRANSLATE_BATCH';
  requestId: string;
  items: TranslationItem[];
  context: PageContext;
  sourceLang: string;
  targetLang: string;
}

export type StreamPortEvent =
  | {
      type: 'ITEM_TRANSLATED';
      requestId: string;
      id: string;
      text: string;
      fromCache?: boolean;
    }
  | {
      type: 'BATCH_DONE';
      requestId: string;
    }
  | {
      type: 'BATCH_ERROR';
      requestId: string;
      error: string;
    };

export type RuntimeMessage =
  | { type: 'GET_TAB_STATE' }
  | { type: 'START_TRANSLATE'; sourceLang?: string; targetLang?: string }
  | { type: 'STOP_TRANSLATE' }
  | { type: 'RESTORE_PAGE' }
  | { type: 'SET_DISPLAY_MODE'; displayMode: DisplayMode }
  | { type: 'SET_LANGUAGES'; sourceLang: string; targetLang: string }
  | { type: 'TOGGLE_TRANSLATE' }
  | { type: 'TOGGLE_MODE' }
  | { type: 'TEST_API_CONNECTION'; api: ApiConfig }
  | { type: 'CLEAR_CACHE' }
  | { type: 'GET_CACHE_STATS' }
  | { type: 'OPEN_OPTIONS' }
  | {
      type: 'ADD_DOMAIN_RULE';
      rule: 'neverPrompt' | 'autoTranslate';
      domain: string;
    };
