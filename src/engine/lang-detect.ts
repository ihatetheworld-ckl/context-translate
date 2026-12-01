import { isSameLanguageFamily, normalizeLangCode } from '@/shared/languages';

interface ChromeLanguageDetectorInstance {
  detect(input: string): Promise<Array<{ detectedLanguage: string; confidence: number }>>;
}

interface ChromeLanguageDetectorConstructor {
  availability?: () => Promise<string>;
  create?: () => Promise<ChromeLanguageDetectorInstance>;
}

const ENGLISH_STOPWORDS = new Set([
  'the',
  'and',
  'is',
  'are',
  'was',
  'were',
  'to',
  'of',
  'in',
  'for',
  'on',
  'with',
  'that',
  'this',
  'it',
  'as',
  'at',
  'by',
  'from',
  'or',
  'an',
  'be',
  'you',
  'we',
  'they',
  'can',
  'will',
  'have',
  'has',
  'not',
  'but',
  'if',
  'your',
  'our',
  'how',
  'what',
  'when',
  'where',
  'why',
  'use',
  'using',
]);

let detectorPromise: Promise<ChromeLanguageDetectorInstance | null> | null = null;

async function getChromeLanguageDetector(): Promise<ChromeLanguageDetectorInstance | null> {
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    try {
      const globalObj = globalThis as unknown as {
        LanguageDetector?: ChromeLanguageDetectorConstructor;
      };
      const api = globalObj.LanguageDetector;
      if (!api?.create) return null;
      if (api.availability) {
        const status = await api.availability();
        if (status === 'unavailable') return null;
      }
      return await api.create();
    } catch {
      return null;
    }
  })();
  return detectorPromise;
}

export function stripNonLinguisticTokens(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ScriptStats {
  cjk: number;
  kana: number;
  hangul: number;
  cyrillic: number;
  arabic: number;
  latin: number;
  totalLetters: number;
}

export function analyzeScripts(text: string): ScriptStats {
  let cjk = 0;
  let kana = 0;
  let hangul = 0;
  let cyrillic = 0;
  let arabic = 0;
  let latin = 0;

  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x20000 && code <= 0x2a6df)
    ) {
      cjk++;
    } else if (
      (code >= 0x3040 && code <= 0x309f) ||
      (code >= 0x30a0 && code <= 0x30ff) ||
      (code >= 0x31f0 && code <= 0x31ff)
    ) {
      kana++;
    } else if (
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x1100 && code <= 0x11ff)
    ) {
      hangul++;
    } else if (code >= 0x0400 && code <= 0x04ff) {
      cyrillic++;
    } else if (code >= 0x0600 && code <= 0x06ff) {
      arabic++;
    } else if (
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0x00c0 && code <= 0x024f)
    ) {
      latin++;
    }
  }

  return {
    cjk,
    kana,
    hangul,
    cyrillic,
    arabic,
    latin,
    totalLetters: cjk + kana + hangul + cyrillic + arabic + latin,
  };
}

export function detectLanguageHeuristic(text: string): { lang: string; confidence: number } {
  const cleaned = stripNonLinguisticTokens(text);
  if (!cleaned) return { lang: 'unknown', confidence: 0 };

  const stats = analyzeScripts(cleaned);
  if (stats.totalLetters < 3) {
    return { lang: 'unknown', confidence: 0 };
  }

  const total = stats.totalLetters;

  if (stats.kana >= 2 || (stats.kana > 0 && stats.kana + stats.cjk > total * 0.3)) {
    return { lang: 'ja', confidence: Math.min(0.98, 0.7 + stats.kana / total) };
  }
  if (stats.hangul >= 2 && stats.hangul / total > 0.25) {
    return { lang: 'ko', confidence: Math.min(0.98, 0.65 + stats.hangul / total) };
  }
  if (stats.cyrillic / total > 0.4) {
    return { lang: 'ru', confidence: stats.cyrillic / total };
  }
  if (stats.arabic / total > 0.4) {
    return { lang: 'ar', confidence: stats.arabic / total };
  }

  // Chinese vs English (handle mixed technical prose carefully)
  if (stats.cjk > 0) {
    const cjkRatio = stats.cjk / total;
    // If CJK chars take a meaningful share (>= 25% of letters, or >= 3 chars when dominant)
    if (cjkRatio >= 0.25 || (stats.cjk >= 3 && stats.latin === 0)) {
      return { lang: 'zh-CN', confidence: Math.min(0.98, 0.6 + cjkRatio * 0.38) };
    }
  }

  if (stats.latin / total >= 0.5) {
    const words = cleaned.toLowerCase().match(/[a-z']+/g) ?? [];
    let enHits = 0;
    for (const w of words) {
      if (ENGLISH_STOPWORDS.has(w)) enHits++;
    }
    const hasDiacritics = /[\u00c0-\u024f]/.test(cleaned);
    if (words.length <= 3 && !hasDiacritics) {
      return { lang: 'en', confidence: 0.7 };
    }
    if (!hasDiacritics && (enHits > 0 || words.length >= 1)) {
      const conf = Math.min(0.96, 0.65 + Math.min(0.3, (enHits / Math.max(1, words.length)) * 0.9));
      return { lang: 'en', confidence: conf };
    }
    return { lang: hasDiacritics ? 'latin-other' : 'en', confidence: 0.55 };
  }

  return { lang: 'unknown', confidence: 0 };
}

export async function detectLanguage(
  text: string
): Promise<{ lang: string; confidence: number }> {
  const heuristic = detectLanguageHeuristic(text);
  const cleaned = stripNonLinguisticTokens(text);
  if (cleaned.length < 12) {
    return heuristic;
  }

  const detector = await getChromeLanguageDetector();
  if (!detector) {
    return heuristic;
  }

  try {
    const results = await detector.detect(cleaned.slice(0, 1000));
    const top = results?.[0];
    if (top && top.detectedLanguage && top.detectedLanguage !== 'und' && top.confidence >= 0.5) {
      return {
        lang: normalizeLangCode(top.detectedLanguage),
        confidence: top.confidence,
      };
    }
  } catch {
    // fall back to heuristic
  }
  return heuristic;
}

export async function needsTranslation(
  text: string,
  targetLang: string,
  sourceLang: string
): Promise<boolean> {
  const cleaned = stripNonLinguisticTokens(text);
  if (cleaned.length < 2) return false;

  const stats = analyzeScripts(cleaned);
  if (stats.totalLetters < 2) return false;

  const normalizedTarget = normalizeLangCode(targetLang);

  // If user explicitly chose a source language different from target, allow unless it's clearly already target
  const detected = await detectLanguage(cleaned);
  if (detected.lang === 'unknown') return false;

  if (isSameLanguageFamily(detected.lang, normalizedTarget)) {
    return false;
  }

  if (sourceLang !== 'auto') {
    const normSource = normalizeLangCode(sourceLang);
    if (isSameLanguageFamily(normSource, normalizedTarget)) {
      return false;
    }
  }

  return true;
}
