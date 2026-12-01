import { analyzeScripts, detectLanguage, stripNonLinguisticTokens } from '@/engine/lang-detect';
import { isSameLanguageFamily, normalizeLangCode } from '@/shared/languages';
import { scanTranslatableBlocks } from './scanner';

export interface PagePromptAnalysis {
  shouldPrompt: boolean;
  detectedLang: string;
  foreignRatio: number;
  sampleChars: number;
}

function isChromeRegion(el: Element): boolean {
  return Boolean(el.closest('nav, header, footer, aside'));
}

export async function analyzePageForPrompt(
  doc: Document,
  targetLang: string,
  threshold = 0.6
): Promise<PagePromptAnalysis> {
  const mainRoot =
    doc.querySelector('main, article, [role="main"]') || doc.body;

  if (!mainRoot) {
    return { shouldPrompt: false, detectedLang: 'unknown', foreignRatio: 0, sampleChars: 0 };
  }

  const allBlocks = scanTranslatableBlocks(mainRoot);
  let blocks = allBlocks.filter((el) => !isChromeRegion(el));
  if (blocks.length < 3) {
    blocks = allBlocks;
  }

  const sampledTexts: string[] = [];
  let totalChars = 0;

  for (const el of blocks) {
    const text = stripNonLinguisticTokens(el.textContent || '');
    if (text.length < 8) continue;
    sampledTexts.push(text);
    totalChars += text.length;
    if (sampledTexts.length >= 25 || totalChars >= 2400) break;
  }

  if (sampledTexts.length < 3 || totalChars < 120) {
    return {
      shouldPrompt: false,
      detectedLang: 'unknown',
      foreignRatio: 0,
      sampleChars: totalChars,
    };
  }

  const normTarget = normalizeLangCode(targetLang);
  let foreignLetters = 0;
  let totalLetters = 0;
  const langWeights = new Map<string, number>();

  for (const text of sampledTexts) {
    const stats = analyzeScripts(text);
    if (stats.totalLetters < 3) continue;

    const detected = await detectLanguage(text);
    if (detected.lang === 'unknown') continue;

    totalLetters += stats.totalLetters;
    const isTarget = isSameLanguageFamily(detected.lang, normTarget);
    if (!isTarget) {
      foreignLetters += stats.totalLetters;
      langWeights.set(detected.lang, (langWeights.get(detected.lang) ?? 0) + stats.totalLetters);
    }
  }

  if (totalLetters < 60) {
    return {
      shouldPrompt: false,
      detectedLang: 'unknown',
      foreignRatio: 0,
      sampleChars: totalChars,
    };
  }

  const foreignRatio = foreignLetters / totalLetters;
  let dominantForeignLang = 'unknown';
  let maxWeight = 0;
  for (const [lang, weight] of langWeights.entries()) {
    if (weight > maxWeight) {
      maxWeight = weight;
      dominantForeignLang = lang;
    }
  }

  const shouldPrompt =
    foreignRatio >= threshold &&
    dominantForeignLang !== 'unknown' &&
    !isSameLanguageFamily(dominantForeignLang, normTarget);

  return {
    shouldPrompt,
    detectedLang: dominantForeignLang,
    foreignRatio,
    sampleChars: totalChars,
  };
}
