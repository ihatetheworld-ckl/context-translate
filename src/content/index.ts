import {
  isChromeTranslatorAvailable,
  translateWithChromeBuiltin,
} from '@/providers/chrome-builtin';
import {
  addAutoTranslateDomain,
  addNeverPromptDomain,
  getSettings,
  isApiConfigReady,
  subscribeSettings,
} from '@/shared/storage';
import {
  STREAM_PORT_NAME,
  type DisplayMode,
  type ProviderId,
  type RuntimeMessage,
  type StreamBatchRequest,
  type StreamPortEvent,
  type TabTranslationState,
  type TranslationItem,
  type UserSettings,
} from '@/shared/types';
import { extractPageContext } from './dom/context';
import { ViewportScheduler } from './dom/observer';
import { analyzePageForPrompt } from './dom/page-detector';
import { type BlockRecord, TranslationRenderer } from './dom/renderer';
import { PromptBanner } from './ui/prompt-banner';

class ContentTranslatorController {
  private renderer = new TranslationRenderer(document);
  private banner = new PromptBanner();
  private scheduler: ViewportScheduler | null = null;
  private settings!: UserSettings;

  private state: TabTranslationState = {
    status: 'idle',
    displayMode: 'bilingual',
    sourceLang: 'auto',
    targetLang: 'zh-CN',
    totalBlocks: 0,
    translatedBlocks: 0,
  };

  private dismissedForUrl = new Set<string>();
  private lastCheckedUrl = '';
  private activeBatchReqCounter = 0;

  async init(): Promise<void> {
    this.settings = await getSettings();
    this.state.displayMode = this.settings.displayMode;
    this.state.sourceLang = this.settings.sourceLang;
    this.state.targetLang = this.settings.targetLang;

    subscribeSettings((next) => {
      const prevTarget = this.settings.targetLang;
      const prevMode = this.settings.displayMode;
      this.settings = next;

      if (this.state.status === 'idle' && next.displayMode !== prevMode) {
        this.state.displayMode = next.displayMode;
      }
      if (this.state.status === 'idle' && next.targetLang !== prevTarget) {
        this.state.targetLang = next.targetLang;
      }
      this.scheduler?.updateOptions({ concurrency: next.concurrency });
    });

    this.registerMessageListener();
    this.registerNavigationWatch();
    void this.evaluateCurrentPage();
  }

  private registerMessageListener(): void {
    chrome.runtime.onMessage.addListener(
      (message: RuntimeMessage, _sender, sendResponse): boolean => {
        if (!message || typeof message !== 'object') return false;

        switch (message.type) {
          case 'GET_TAB_STATE':
            sendResponse(this.getState());
            return false;

          case 'START_TRANSLATE':
            void this.startTranslation(message.sourceLang, message.targetLang).then(() =>
              sendResponse(this.getState())
            );
            return true;

          case 'STOP_TRANSLATE':
            this.stopTranslation();
            sendResponse(this.getState());
            return false;

          case 'RESTORE_PAGE':
            this.restorePage();
            sendResponse(this.getState());
            return false;

          case 'SET_DISPLAY_MODE':
            this.setDisplayMode(message.displayMode);
            sendResponse(this.getState());
            return false;

          case 'SET_LANGUAGES':
            void this.setLanguages(message.sourceLang, message.targetLang).then(() =>
              sendResponse(this.getState())
            );
            return true;

          case 'TOGGLE_TRANSLATE':
            if (this.state.status === 'translating' || this.state.status === 'translated') {
              this.restorePage();
              sendResponse(this.getState());
              return false;
            }
            void this.startTranslation().then(() => sendResponse(this.getState()));
            return true;

          case 'TOGGLE_MODE':
            this.setDisplayMode(
              this.state.displayMode === 'bilingual' ? 'replace' : 'bilingual'
            );
            sendResponse(this.getState());
            return false;

          default:
            return false;
        }
      }
    );
  }

  private registerNavigationWatch(): void {
    const onUrlChange = () => {
      const current = window.location.href;
      if (current === this.lastCheckedUrl) return;
      this.banner.hide();
      if (this.state.status !== 'idle') {
        this.restorePage();
      }
      setTimeout(() => {
        void this.evaluateCurrentPage();
      }, 650);
    };

    window.addEventListener('popstate', onUrlChange);
    window.addEventListener('hashchange', onUrlChange);
    // Light interval guard for SPA pushState navigations
    setInterval(() => {
      if (window.location.href !== this.lastCheckedUrl) {
        onUrlChange();
      }
    }, 1200);
  }

  private async evaluateCurrentPage(): Promise<void> {
    const currentUrl = window.location.href;
    this.lastCheckedUrl = currentUrl;
    const hostname = (window.location.hostname || '').toLowerCase();
    if (!hostname) return;

    if (this.settings.autoTranslateDomains.includes(hostname)) {
      await this.startTranslation();
      return;
    }

    const analysis = await analyzePageForPrompt(
      document,
      this.state.targetLang,
      this.settings.promptThreshold
    );
    if (analysis.detectedLang !== 'unknown') {
      this.state.detectedPageLang = analysis.detectedLang;
    }

    if (
      !this.settings.autoPrompt ||
      this.state.status !== 'idle' ||
      this.dismissedForUrl.has(currentUrl) ||
      this.settings.neverPromptDomains.includes(hostname)
    ) {
      return;
    }

    if (analysis.shouldPrompt) {
      this.banner.show({
        detectedLang: analysis.detectedLang,
        targetLang: this.state.targetLang,
        displayMode: this.state.displayMode,
        onAccept: () => {
          void this.startTranslation();
        },
        onDismiss: () => {
          this.dismissedForUrl.add(currentUrl);
        },
        onNeverPrompt: () => {
          this.dismissedForUrl.add(currentUrl);
          void addNeverPromptDomain(hostname);
        },
        onAlwaysTranslate: () => {
          void addAutoTranslateDomain(hostname);
          void this.startTranslation();
        },
      });
    }
  }

  getState(): TabTranslationState {
    return { ...this.state };
  }

  private async resolveActiveProvider(
    sourceLang: string,
    targetLang: string
  ): Promise<{ provider: ProviderId } | { error: string }> {
    if (this.settings.provider === 'openai-compatible') {
      if (isApiConfigReady(this.settings.api)) {
        return { provider: 'openai-compatible' };
      }
      const builtinStatus = await isChromeTranslatorAvailable(
        sourceLang === 'auto' ? this.state.detectedPageLang || 'en' : sourceLang,
        targetLang
      );
      if (builtinStatus !== 'unavailable') {
        return { provider: 'chrome-builtin' };
      }
      return {
        error: '尚未配置 LLM API Key，且当前浏览器暂不支持内置离线翻译，请前往设置页配置接口。',
      };
    }

    const builtinStatus = await isChromeTranslatorAvailable(
      sourceLang === 'auto' ? this.state.detectedPageLang || 'en' : sourceLang,
      targetLang
    );
    if (builtinStatus !== 'unavailable') {
      return { provider: 'chrome-builtin' };
    }
    if (isApiConfigReady(this.settings.api)) {
      return { provider: 'openai-compatible' };
    }
    return {
      error: 'Chrome 内置翻译当前不可用（需桌面端 Chrome 138+ 且支持该语对），请在设置中切换为 LLM 接口。',
    };
  }

  async startTranslation(sourceLang?: string, targetLang?: string): Promise<void> {
    this.banner.hide();
    if (sourceLang) this.state.sourceLang = sourceLang;
    if (targetLang) this.state.targetLang = targetLang;

    const resolved = await this.resolveActiveProvider(
      this.state.sourceLang,
      this.state.targetLang
    );
    if ('error' in resolved) {
      this.state.status = 'error';
      this.state.errorMessage = resolved.error;
      return;
    }

    this.scheduler?.stop();
    this.renderer.restoreAll();
    this.renderer.switchMode(this.state.displayMode);

    this.state.status = 'translating';
    this.state.errorMessage = undefined;
    this.state.providerUsed = resolved.provider;
    this.state.totalBlocks = 0;
    this.state.translatedBlocks = 0;

    const pageContext = extractPageContext(document);
    pageContext.detectedLang = this.state.detectedPageLang;

    this.scheduler = new ViewportScheduler(
      document,
      this.renderer,
      {
        onDispatchBatch: async (items, recordMap, signal) => {
          if (resolved.provider === 'chrome-builtin') {
            await this.dispatchChromeBuiltinBatch(items, recordMap, signal);
          } else {
            await this.dispatchOpenAIBatch(items, recordMap, pageContext, signal);
          }
        },
        onProgress: (total, translated) => {
          this.state.totalBlocks = total;
          this.state.translatedBlocks = translated;
          if (
            this.state.status === 'translating' &&
            total > 0 &&
            translated >= total
          ) {
            this.state.status = 'translated';
          }
        },
      },
      {
        sourceLang: this.state.sourceLang,
        targetLang: this.state.targetLang,
        concurrency:
          resolved.provider === 'chrome-builtin' ? 1 : this.settings.concurrency,
      }
    );

    this.scheduler.start();
  }

  private async dispatchChromeBuiltinBatch(
    items: TranslationItem[],
    recordMap: Map<string, BlockRecord>,
    signal: AbortSignal
  ): Promise<void> {
    try {
      await translateWithChromeBuiltin({
        items,
        sourceLang: this.state.sourceLang,
        targetLang: this.state.targetLang,
        signal,
        onItem: (id, text) => {
          const rec = recordMap.get(id);
          if (rec) {
            this.renderer.renderTranslation(rec.element, text, this.state.displayMode);
            this.scheduler?.reportProgress();
          }
        },
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : String(err);
      this.state.status = 'error';
      this.state.errorMessage = msg;
      for (const item of items) {
        const rec = recordMap.get(item.id);
        if (rec && rec.status !== 'translated') {
          this.renderer.renderError(rec.element, msg);
        }
      }
    }
  }

  private dispatchOpenAIBatch(
    items: TranslationItem[],
    recordMap: Map<string, BlockRecord>,
    pageContext: ReturnType<typeof extractPageContext>,
    signal: AbortSignal
  ): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }

      const requestId = `req_${++this.activeBatchReqCounter}`;
      const port = chrome.runtime.connect({ name: STREAM_PORT_NAME });
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        try {
          port.disconnect();
        } catch {
          // ignore
        }
        resolve();
      };

      const onAbort = () => finish();
      signal.addEventListener('abort', onAbort, { once: true });

      port.onDisconnect.addListener(() => {
        finish();
      });

      port.onMessage.addListener((evt: StreamPortEvent) => {
        if (evt.requestId !== requestId || signal.aborted) return;

        if (evt.type === 'ITEM_TRANSLATED') {
          const rec = recordMap.get(evt.id);
          if (rec) {
            this.renderer.renderTranslation(rec.element, evt.text, this.state.displayMode);
            this.scheduler?.reportProgress();
          }
        } else if (evt.type === 'BATCH_DONE') {
          finish();
        } else if (evt.type === 'BATCH_ERROR') {
          this.state.status = 'error';
          this.state.errorMessage = evt.error;
          for (const item of items) {
            const rec = recordMap.get(item.id);
            if (rec && rec.status !== 'translated') {
              this.renderer.renderError(rec.element, evt.error);
            }
          }
          finish();
        }
      });

      const payload: StreamBatchRequest = {
        type: 'TRANSLATE_BATCH',
        requestId,
        items,
        context: pageContext,
        sourceLang: this.state.sourceLang,
        targetLang: this.state.targetLang,
      };
      port.postMessage(payload);
    });
  }

  stopTranslation(): void {
    this.scheduler?.stop();
    if (this.state.translatedBlocks > 0) {
      this.state.status = 'translated';
    } else {
      this.state.status = 'idle';
    }
  }

  restorePage(): void {
    this.banner.hide();
    this.scheduler?.stop();
    this.scheduler = null;
    this.renderer.restoreAll();
    this.state.status = 'idle';
    this.state.errorMessage = undefined;
    this.state.totalBlocks = 0;
    this.state.translatedBlocks = 0;
  }

  setDisplayMode(mode: DisplayMode): void {
    this.state.displayMode = mode;
    this.renderer.switchMode(mode);
  }

  async setLanguages(sourceLang: string, targetLang: string): Promise<void> {
    const changed =
      this.state.sourceLang !== sourceLang || this.state.targetLang !== targetLang;
    this.state.sourceLang = sourceLang;
    this.state.targetLang = targetLang;
    if (changed && (this.state.status === 'translating' || this.state.status === 'translated')) {
      await this.startTranslation(sourceLang, targetLang);
    }
  }
}

declare global {
  interface Window {
    __contextTranslateLoaded?: boolean;
  }
}

if (!window.__contextTranslateLoaded) {
  window.__contextTranslateLoaded = true;
  const controller = new ContentTranslatorController();
  void controller.init();
}
