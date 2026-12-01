import { describe, expect, it } from 'vitest';
import { detectLanguageHeuristic, needsTranslation } from '@/engine/lang-detect';
import { analyzePageForPrompt } from '@/content/dom/page-detector';

describe('language detection & page prompt threshold', () => {
  it('classifies English, Simplified Chinese, Japanese, Korean, and non-linguistic strings', () => {
    expect(detectLanguageHeuristic('React helps you build user interfaces out of components.').lang).toBe('en');
    expect(detectLanguageHeuristic('这是一个用于实时翻译网页的浏览器扩展。').lang).toBe('zh-CN');
    expect(detectLanguageHeuristic('これは日本語のテスト文章です。').lang).toBe('ja');
    expect(detectLanguageHeuristic('이것은 한국어 테스트 문장입니다.').lang).toBe('ko');
    expect(detectLanguageHeuristic('https://example.com/12345').lang).toBe('unknown');
    expect(detectLanguageHeuristic('2026-12-01').lang).toBe('unknown');
  });

  it('skips segments already in target language', async () => {
    expect(await needsTranslation('Hello world from Chrome', 'zh-CN', 'auto')).toBe(true);
    expect(await needsTranslation('这是一段简体中文正文内容', 'zh-CN', 'auto')).toBe(false);
    expect(await needsTranslation('这是一段简体中文正文内容', 'en', 'auto')).toBe(true);
    expect(await needsTranslation('Hello world from Chrome', 'en', 'auto')).toBe(false);
  });

  it('prompts when majority of page is foreign, and skips native or sparse pages', async () => {
    document.body.innerHTML = `
      <main>
        <h1>Introduction to Context-Aware Translation</h1>
        <p>Modern websites often rely on complex component trees and interactive elements that break easily when translated naively.</p>
        <p>By analyzing the surrounding context and preserving inline tags, we can achieve natural and accurate translations in real time.</p>
        <p>Scroll through long technical articles while keeping code snippets and hyperlinks completely functional.</p>
      </main>
    `;

    const enForZh = await analyzePageForPrompt(document, 'zh-CN', 0.6);
    expect(enForZh.shouldPrompt).toBe(true);
    expect(enForZh.detectedLang).toBe('en');
    expect(enForZh.foreignRatio).toBeGreaterThanOrEqual(0.6);

    const enForEn = await analyzePageForPrompt(document, 'en', 0.6);
    expect(enForEn.shouldPrompt).toBe(false);

    // Sparse page (< 120 chars) should not trigger prompt
    document.body.innerHTML = `<main><p>Sign in</p><p>Home</p></main>`;
    const sparse = await analyzePageForPrompt(document, 'zh-CN', 0.6);
    expect(sparse.shouldPrompt).toBe(false);
  });
});
