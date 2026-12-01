import { getLanguageEnglishName } from '@/shared/languages';
import type { GlossaryEntry, PageContext, TranslationItem, TranslationStyle } from '@/shared/types';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

const STYLE_INSTRUCTIONS: Record<TranslationStyle, string> = {
  natural:
    'Translate idiomatically and naturally so it reads like native writing in the target language. Adapt sentence structure and word choice to fit the website context rather than translating word-by-word.',
  technical:
    'Use accurate domain and software/technical terminology. Keep widely accepted technical terms, identifiers, API names, and acronyms (e.g., API, SDK, Props, Hook, DOM, PR, CI/CD) in their original form when that is more natural in the target language.',
  concise:
    'Produce crisp, clear, and concise translations suited for UI labels, headings, and fast reading without adding verbosity.',
};

export function buildTranslationMessages(
  items: TranslationItem[],
  context: PageContext,
  options: {
    sourceLang: string;
    targetLang: string;
    style: TranslationStyle;
    glossary: GlossaryEntry[];
  }
): ChatMessage[] {
  const targetName = getLanguageEnglishName(options.targetLang);
  const sourceInstruction =
    options.sourceLang === 'auto'
      ? 'Automatically detect each segment’s source language.'
      : `Source language is ${getLanguageEnglishName(options.sourceLang)}.`;

  const contextLines = [
    `Domain: ${context.domain}`,
    context.title ? `Page Title: ${context.title}` : '',
    context.description ? `Description: ${context.description}` : '',
    context.headings.length > 0 ? `Key Headings: ${context.headings.slice(0, 4).join(' | ')}` : '',
  ].filter(Boolean);

  const glossaryLines = options.glossary
    .filter((g) => g.source.trim() && g.target.trim())
    .slice(0, 40)
    .map((g) => `- "${g.source.trim()}" -> "${g.target.trim()}"`);

  const systemPrompt = [
    `You are an expert website translator. Translate web content into ${targetName}.`,
    sourceInstruction,
    STYLE_INSTRUCTIONS[options.style],
    '',
    'Page Context (for disambiguation and tone):',
    ...contextLines,
    ...(glossaryLines.length > 0 ? ['', 'Required Glossary:', ...glossaryLines] : []),
    '',
    'Strict Rules:',
    '1. Preserve inline placeholders EXACTLY as written: <t0>...</t0>, <t1>...</t1>, <c0/>, <c1/>, etc. Keep the exact tag numbers and self-closing slashes; translate the text inside <tN>...</tN> naturally in the right grammatical position.',
    '2. Never translate brand names, code identifiers, URLs, file paths, or CLI commands unless already translated by convention.',
    '3. Output strictly as NDJSON / JSON Lines: ONE valid JSON object per line in the format {"id":"<id>","t":"<translated text>"} matching the exact input id order.',
    '4. Do NOT wrap output in markdown code fences, do NOT output explanations, and do NOT omit any item.',
  ].join('\n');

  const userContent = JSON.stringify({ items });

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
}
