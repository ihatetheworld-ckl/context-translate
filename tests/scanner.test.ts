import { describe, expect, it } from 'vitest';
import { scanTranslatableBlocks } from '@/content/dom/scanner';

describe('DOM scanner', () => {
  it('skips code, pre, script, style, textarea, notranslate, and contenteditable blocks', () => {
    document.body.innerHTML = `
      <main>
        <p id="valid-p">This is a valid article paragraph for translation.</p>
        <pre><code>const hello = "world";</code></pre>
        <script>console.log("ignore me");</script>
        <style>.foo { color: red; }</style>
        <textarea>Editable user input text</textarea>
        <p translate="no">Do not translate this brand name</p>
        <p class="notranslate">Keep this text untouched</p>
        <div contenteditable="true">User is typing here</div>
      </main>
    `;

    const blocks = scanTranslatableBlocks(document);
    expect(blocks.map((el) => el.id)).toEqual(['valid-p']);
  });

  it('does not double-scan nested container and leaf blocks', () => {
    document.body.innerHTML = `
      <article id="outer">
        <h2 id="title">Section Heading</h2>
        <p id="body">Detailed paragraph inside the article section.</p>
      </article>
    `;

    const blocks = scanTranslatableBlocks(document);
    expect(blocks.map((el) => el.id)).toEqual(['title', 'body']);
  });

  it('penetrates Open Shadow DOM and finds translatable blocks inside', () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const host = document.getElementById('host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowP = document.createElement('p');
    shadowP.id = 'shadow-p';
    shadowP.textContent = 'Content inside an open shadow root component.';
    shadow.appendChild(shadowP);

    const blocks = scanTranslatableBlocks(document);
    expect(blocks.map((el) => el.id)).toEqual(['shadow-p']);
  });
});
