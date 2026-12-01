import { detectLanguage } from '@/engine/lang-detect';
import { toChromeTranslatorCode } from '@/shared/languages';
import type { TranslationItem } from '@/shared/types';

interface ChromeTranslatorInstance {
  translate(input: string): Promise<string>;
}

interface ChromeTranslatorConstructor {
  availability?: (opts: {
    sourceLanguage: string;
    targetLanguage: string;
  }) => Promise<'available' | 'readily' | 'downloadable' | 'downloading' | 'unavailable'>;
  create?: (opts: {
    sourceLanguage: string;
    targetLanguage: string;
  }) => Promise<ChromeTranslatorInstance>;
}

const translatorCache = new Map<string, Promise<ChromeTranslatorInstance | null>>();

function getTranslatorApi(): ChromeTranslatorConstructor | undefined {
  return (globalThis as unknown as { Translator?: ChromeTranslatorConstructor }).Translator;
}

export async function isChromeTranslatorAvailable(
  sourceLang: string,
  targetLang: string
): Promise<'readily' | 'downloadable' | 'unavailable'> {
  const api = getTranslatorApi();
  if (!api?.availability || !api?.create) return 'unavailable';
  const src = toChromeTranslatorCode(sourceLang === 'auto' ? 'en' : sourceLang);
  const tgt = toChromeTranslatorCode(targetLang);
  if (src === tgt) return 'unavailable';

  try {
    const status = await api.availability({
      sourceLanguage: src,
      targetLanguage: tgt,
    });
    if (status === 'available' || status === 'readily') return 'readily';
    if (status === 'downloadable' || status === 'downloading') return 'downloadable';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

async function getTranslatorInstance(
  sourceLang: string,
  targetLang: string
): Promise<ChromeTranslatorInstance | null> {
  const api = getTranslatorApi();
  if (!api?.create) return null;

  const src = toChromeTranslatorCode(sourceLang);
  const tgt = toChromeTranslatorCode(targetLang);
  if (src === tgt) return null;

  const cacheKey = `${src}->${tgt}`;
  const existing = translatorCache.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    try {
      if (api.availability) {
        const status = await api.availability({
          sourceLanguage: src,
          targetLanguage: tgt,
        });
        if (status === 'unavailable') return null;
      }
      return await api.create!({
        sourceLanguage: src,
        targetLanguage: tgt,
      });
    } catch {
      return null;
    }
  })();

  translatorCache.set(cacheKey, promise);
  return promise;
}

/**
 * Protects <tN>...</tN> and <cN/> placeholders when translating with Chrome's
 * plain-text Translator API by translating plain segments cleanly and preserving tags.
 */
async function translateWithTagPreservation(
  text: string,
  translator: ChromeTranslatorInstance
): Promise<string> {
  // Fast path: no inline tags
  if (!/<t\d+>|<\/t\d+>|<c\d+\/>/.test(text)) {
    return translator.translate(text);
  }

  // Replace inline tags with numeric bracket tokens that NMT preserves reliably
  const tokenMap = new Map<string, string>();
  let idx = 0;
  const tokenized = text.replace(/<\/?t\d+>|<c\d+\/>/g, (match) => {
    const token = `[[CT_${idx++}]]`;
    tokenMap.set(token, match);
    return ` ${token} `;
  });

  const translated = await translator.translate(tokenized);
  let restored = translated;
  let allRestored = true;
  for (const [token, orig] of tokenMap.entries()) {
    if (restored.includes(token)) {
      restored = restored.replace(token, orig);
    } else {
      allRestored = false;
    }
  }

  if (allRestored) {
    return restored.replace(/\s+(<\/t\d+>)/g, '$1').replace(/(<t\d+>)\s+/g, '$1').trim();
  }

  // Safe fallback: strip tags and translate pure text if NMT dropped a marker
  const plain = text.replace(/<\/?t\d+>|<c\d+\/>/g, '');
  return translator.translate(plain);
}

export async function translateWithChromeBuiltin(params: {
  items: TranslationItem[];
  sourceLang: string;
  targetLang: string;
  signal?: AbortSignal;
  onItem: (id: string, translatedText: string) => void;
}): Promise<void> {
  const { items, sourceLang, targetLang, signal, onItem } = params;
  if (!getTranslatorApi()?.create) {
    throw new Error('当前浏览器不支持 Chrome 内置 Translator API（需要桌面端 Chrome 138+）。');
  }

  for (const item of items) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    let resolvedSource = sourceLang;
    if (resolvedSource === 'auto') {
      const detected = await detectLanguage(item.text);
      resolvedSource = detected.lang === 'unknown' ? 'en' : detected.lang;
    }

    const translator = await getTranslatorInstance(resolvedSource, targetLang);
    if (!translator) {
      throw new Error(
        `Chrome 内置翻译暂不支持 ${resolvedSource} -> ${targetLang} 语对，请改用 LLM 接口或切换语言。`
      );
    }

    const translated = await translateWithTagPreservation(item.text, translator);
    if (!signal?.aborted) {
      onItem(item.id, translated);
    }
  }
}
