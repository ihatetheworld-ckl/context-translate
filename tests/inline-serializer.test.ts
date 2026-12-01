import { describe, expect, it } from 'vitest';
import {
  buildTranslatedFragment,
  serializeElement,
} from '@/content/dom/inline-serializer';
import { TranslationRenderer } from '@/content/dom/renderer';

describe('inline-serializer & lossless renderer', () => {
  it('serializes plain paragraph and restores identically after bilingual and replace modes', () => {
    document.body.innerHTML = `<p id="target">Hello world, this is a test paragraph.</p>`;
    const p = document.getElementById('target') as HTMLElement;
    const originalHtml = p.outerHTML;

    const serialized = serializeElement(p);
    expect(serialized).not.toBeNull();
    expect(serialized!.serializedText).toBe('Hello world, this is a test paragraph.');

    const renderer = new TranslationRenderer(document);
    renderer.registerBlock(p, serialized!);

    // Bilingual mode
    renderer.renderTranslation(p, '你好世界，这是一个测试段落。', 'bilingual');
    expect(p.querySelector('ct-trans')?.textContent).toBe('你好世界，这是一个测试段落。');
    expect(p.firstChild?.nodeValue).toBe('Hello world, this is a test paragraph.');

    // Switch to replace mode
    renderer.switchMode('replace');
    expect(p.querySelector('ct-trans')).toBeNull();
    expect(p.textContent).toBe('你好世界，这是一个测试段落。');

    // Restore back to original
    renderer.restoreAll();
    expect(p.outerHTML).toBe(originalHtml);
    expect(document.querySelectorAll('ct-trans').length).toBe(0);
  });

  it('preserves inline links, bold tags, and atomic code elements across modes', () => {
    document.body.innerHTML = `<p id="doc">Read the <a id="ref-link" href="https://example.com" target="_blank">official <strong>guide</strong></a> and run <code>npm install</code> now.</p>`;
    const p = document.getElementById('doc') as HTMLElement;
    const linkEl = document.getElementById('ref-link') as HTMLAnchorElement;
    const originalText = p.textContent;
    const originalHref = linkEl.href;

    const serialized = serializeElement(p);
    expect(serialized).not.toBeNull();
    expect(serialized!.serializedText).toBe(
      'Read the <t0>official <t1>guide</t1></t0> and run <c0/> now.'
    );

    const renderer = new TranslationRenderer(document);
    renderer.registerBlock(p, serialized!);

    const translated = '请阅读<t0>官方<t1>指南</t1></t0>并立即运行 <c0/>。';
    renderer.renderTranslation(p, translated, 'bilingual');

    const ctTrans = p.querySelector('ct-trans')!;
    expect(ctTrans).not.toBeNull();
    const clonedLink = ctTrans.querySelector('a') as HTMLAnchorElement;
    expect(clonedLink).not.toBeNull();
    expect(clonedLink.href).toBe(originalHref);
    expect(clonedLink.getAttribute('id')).toBeNull(); // no duplicate ID
    expect(ctTrans.querySelector('code')?.textContent).toBe('npm install');

    // Switch to replace mode: original element references & href stay intact
    renderer.switchMode('replace');
    expect(document.getElementById('ref-link')).toBe(linkEl);
    expect(linkEl.href).toBe(originalHref);
    expect(p.querySelector('code')?.textContent).toBe('npm install');

    // Restore all
    renderer.restoreAll();
    expect(p.textContent).toBe(originalText);
    expect(document.getElementById('ref-link')).toBe(linkEl);
  });

  it('gracefully handles malformed or missing placeholder tags without leaking raw tokens', () => {
    document.body.innerHTML = `<p id="p1">Check <a href="/docs">docs</a> carefully.</p>`;
    const p = document.getElementById('p1') as HTMLElement;
    const serialized = serializeElement(p)!;

    // LLM output with unbalanced/missing closing tag and unknown tag
    const frag = buildTranslatedFragment('请仔细查看 <t0>文档 和 <t9>未知</t9> 内容。', serialized, document);
    const container = document.createElement('div');
    container.appendChild(frag);
    expect(container.textContent).toContain('请仔细查看');
    expect(container.textContent).not.toContain('<t0>');
    expect(container.textContent).not.toContain('<t9>');
  });

  it('parses whitespace-padded placeholder tags emitted by some LLMs', () => {
    document.body.innerHTML = `<p id="p2">Read the <a href="https://example.com">official guide</a> and run <code>npm install</code> now.</p>`;
    const p = document.getElementById('p2') as HTMLElement;
    const serialized = serializeElement(p)!;

    const frag = buildTranslatedFragment(
      '阅读< t0 >官方指南</ t0 >并立即运行< c0/>。',
      serialized,
      document
    );
    const container = document.createElement('div');
    container.appendChild(frag);
    expect(container.querySelector('a')?.textContent).toBe('官方指南');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    expect(container.querySelector('code')?.textContent).toBe('npm install');
  });
});
