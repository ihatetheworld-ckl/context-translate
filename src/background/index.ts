import { buildCacheKey, TranslationCache } from '@/engine/cache';
import { testOpenAIConnection, translateBatchOpenAI } from '@/providers/openai-compatible';
import {
  addAutoTranslateDomain,
  addNeverPromptDomain,
  getSettings,
} from '@/shared/storage';
import {
  STREAM_PORT_NAME,
  type RuntimeMessage,
  type StreamBatchRequest,
  type StreamPortEvent,
  type TranslationItem,
} from '@/shared/types';

const cache = new TranslationCache();

function postPortEvent(port: chrome.runtime.Port, event: StreamPortEvent): void {
  try {
    port.postMessage(event);
  } catch {
    // Port disconnected
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== STREAM_PORT_NAME) return;

  const activeControllers = new Map<string, AbortController>();
  let disconnected = false;

  port.onDisconnect.addListener(() => {
    disconnected = true;
    for (const ctrl of activeControllers.values()) {
      ctrl.abort();
    }
    activeControllers.clear();
  });

  port.onMessage.addListener((msg: StreamBatchRequest) => {
    if (msg?.type !== 'TRANSLATE_BATCH') return;

    const controller = new AbortController();
    activeControllers.set(msg.requestId, controller);

    void (async () => {
      try {
        const settings = await getSettings();
        const uncachedItems: TranslationItem[] = [];
        const keyMap = new Map<string, string>();

        for (const item of msg.items) {
          const cacheKey = buildCacheKey({
            provider: 'openai-compatible',
            model: settings.api.model,
            style: settings.style,
            domain: msg.context.domain,
            targetLang: msg.targetLang,
            text: item.text,
          });
          keyMap.set(item.id, cacheKey);

          const cached = await cache.get(cacheKey);
          if (cached !== null) {
            postPortEvent(port, {
              type: 'ITEM_TRANSLATED',
              requestId: msg.requestId,
              id: item.id,
              text: cached,
              fromCache: true,
            });
          } else {
            uncachedItems.push(item);
          }
        }

        if (uncachedItems.length > 0 && !disconnected) {
          await translateBatchOpenAI({
            items: uncachedItems,
            context: msg.context,
            settings,
            sourceLang: msg.sourceLang,
            targetLang: msg.targetLang,
            signal: controller.signal,
            onItem: (id, translatedText) => {
              if (disconnected) return;
              const cacheKey = keyMap.get(id);
              if (cacheKey) {
                void cache.set(cacheKey, translatedText);
              }
              postPortEvent(port, {
                type: 'ITEM_TRANSLATED',
                requestId: msg.requestId,
                id,
                text: translatedText,
                fromCache: false,
              });
            },
          });
        }

        if (!disconnected) {
          postPortEvent(port, {
            type: 'BATCH_DONE',
            requestId: msg.requestId,
          });
        }
      } catch (err) {
        if (disconnected || (err as Error)?.name === 'AbortError') return;
        postPortEvent(port, {
          type: 'BATCH_ERROR',
          requestId: msg.requestId,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        activeControllers.delete(msg.requestId);
      }
    })();
  });
});

chrome.runtime.onMessage.addListener(
  (message: RuntimeMessage, _sender, sendResponse): boolean => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'TEST_API_CONNECTION') {
      void testOpenAIConnection(message.api).then(sendResponse);
      return true;
    }

    if (message.type === 'CLEAR_CACHE') {
      void cache.clear().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (message.type === 'GET_CACHE_STATS') {
      void cache.getStats().then(sendResponse);
      return true;
    }

    if (message.type === 'OPEN_OPTIONS') {
      void chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'ADD_DOMAIN_RULE') {
      const fn =
        message.rule === 'autoTranslate'
          ? addAutoTranslateDomain
          : addNeverPromptDomain;
      void fn(message.domain).then(() => sendResponse({ ok: true }));
      return true;
    }

    return false;
  }
);

chrome.commands?.onCommand.addListener((command) => {
  void (async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const type = command === 'toggle-mode' ? 'TOGGLE_MODE' : 'TOGGLE_TRANSLATE';
    chrome.tabs.sendMessage(tab.id, { type }).catch(() => {
      // Ignore tabs without content script (e.g. chrome:// pages)
    });
  })();
});
