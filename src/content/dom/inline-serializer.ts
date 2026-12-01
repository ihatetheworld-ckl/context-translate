import {
  ATOMIC_INLINE_TAGS,
  CHROME_UI_ATTR,
  SKIP_TAGS,
  TRANSLATABLE_INLINE_TAGS,
} from './constants';

export interface SerializedBlock {
  element: HTMLElement;
  serializedText: string;
  plainText: string;
  tagMap: Map<number, HTMLElement>;
  atomicMap: Map<number, HTMLElement>;
  /** All original text nodes owned by this block (outside atomic elements), in DOM order. */
  textNodes: Text[];
  /** Text nodes grouped per <tN> tag index. */
  tagTextNodes: Map<number, Text[]>;
  /** Text nodes directly in the block (not inside a <tN> element). */
  rootTextNodes: Text[];
}

function isMeaningfulText(text: string): boolean {
  const withoutTags = text.replace(/<\/?t\d+>|<c\d+\/>/g, ' ').trim();
  if (!withoutTags) return false;
  // Require at least 2 alphanumeric/letter characters (supports CJK, Latin, etc.)
  const matches = withoutTags.match(/[\p{L}\p{N}]/gu);
  if (!matches || matches.length < 2) {
    // Single CJK character like "是" or "首页" might be short, allow >= 1 CJK char if it's a short UI label? Wait: plan says < 2 meaningful chars -> return null
    return false;
  }
  // Skip pure numbers / punctuation / version strings like "v1.2.3" or "2026-12-01"
  const letters = withoutTags.match(/\p{L}/gu);
  return Boolean(letters && letters.length >= 2);
}

function isAtomicElement(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (ATOMIC_INLINE_TAGS.has(tag)) return true;
  if (el.getAttribute('translate') === 'no' || el.classList.contains('notranslate')) {
    return true;
  }
  if (el.getAttribute('aria-hidden') === 'true') return true;
  return false;
}

function isInlineTranslatableElement(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (TRANSLATABLE_INLINE_TAGS.has(tag)) return true;
  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const display = window.getComputedStyle(el).display;
    if (display && display.startsWith('inline') && !SKIP_TAGS.has(tag)) {
      return true;
    }
  }
  return false;
}

export function serializeElement(el: HTMLElement): SerializedBlock | null {
  const tagMap = new Map<number, HTMLElement>();
  const atomicMap = new Map<number, HTMLElement>();
  const textNodes: Text[] = [];
  const tagTextNodes = new Map<number, Text[]>();
  const rootTextNodes: Text[] = [];

  let nextTagId = 0;
  let nextAtomicId = 0;
  let plainBuffer = '';

  function walk(node: Node, currentTagId: number | null): string {
    if (node.nodeType === Node.TEXT_NODE) {
      const textNode = node as Text;
      const val = textNode.nodeValue ?? '';
      if (!val.trim()) {
        // Preserve single space between inline elements if original had whitespace
        return val ? ' ' : '';
      }
      textNodes.push(textNode);
      if (currentTagId === null) {
        rootTextNodes.push(textNode);
      } else {
        const list = tagTextNodes.get(currentTagId) ?? [];
        list.push(textNode);
        tagTextNodes.set(currentTagId, list);
      }
      const normalized = val.replace(/\s+/g, ' ');
      plainBuffer += normalized;
      return normalized;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return '';
    }

    const childEl = node as HTMLElement;
    const tag = childEl.tagName.toLowerCase();

    if (childEl.hasAttribute(CHROME_UI_ATTR) || tag === 'ct-trans') {
      return '';
    }
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') {
      return '';
    }

    if (isAtomicElement(childEl)) {
      const atomicId = nextAtomicId++;
      atomicMap.set(atomicId, childEl);
      return `<c${atomicId}/>`;
    }

    if (isInlineTranslatableElement(childEl)) {
      const innerTextCheck = childEl.textContent?.trim() ?? '';
      if (!innerTextCheck && childEl.children.length === 0) {
        return '';
      }
      // If an inline element contains only an atomic element (e.g. <span><code>x</code></span>),
      // flatten or still wrap cleanly
      const tagId = nextTagId++;
      tagMap.set(tagId, childEl);
      let inner = '';
      for (const child of Array.from(childEl.childNodes)) {
        inner += walk(child, tagId);
      }
      if (!inner.trim()) {
        tagMap.delete(tagId);
        return '';
      }
      return `<t${tagId}>${inner}</t${tagId}>`;
    }

    // Fallback for unexpected inline/unknown element inside a leaf block
    let inner = '';
    for (const child of Array.from(childEl.childNodes)) {
      inner += walk(child, currentTagId);
    }
    return inner;
  }

  let rawSerialized = '';
  for (const child of Array.from(el.childNodes)) {
    rawSerialized += walk(child, null);
  }

  const serializedText = rawSerialized.replace(/\s+/g, ' ').trim();
  const plainText = plainBuffer.replace(/\s+/g, ' ').trim();

  if (!serializedText || !isMeaningfulText(serializedText)) {
    return null;
  }

  return {
    element: el,
    serializedText,
    plainText,
    tagMap,
    atomicMap,
    textNodes,
    tagTextNodes,
    rootTextNodes,
  };
}

type Token =
  | { kind: 'text'; value: string }
  | { kind: 'open'; id: number }
  | { kind: 'close'; id: number }
  | { kind: 'atomic'; id: number };

function tokenizeTranslated(input: string): Token[] {
  const tokens: Token[] = [];
  const regex = /<\s*t\s*(\d+)\s*>|<\s*\/\s*t\s*(\d+)\s*>|<\s*c\s*(\d+)\s*\/\s*>/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', value: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ kind: 'open', id: Number(match[1]) });
    } else if (match[2] !== undefined) {
      tokens.push({ kind: 'close', id: Number(match[2]) });
    } else if (match[3] !== undefined) {
      tokens.push({ kind: 'atomic', id: Number(match[3]) });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: 'text', value: input.slice(lastIndex) });
  }
  return tokens;
}

function cloneShellElement(orig: HTMLElement): HTMLElement {
  const cloned = orig.cloneNode(false) as HTMLElement;
  cloned.removeAttribute('id');
  return cloned;
}

function cloneAtomicElement(orig: HTMLElement): HTMLElement {
  const cloned = orig.cloneNode(true) as HTMLElement;
  cloned.removeAttribute('id');
  for (const el of Array.from(cloned.querySelectorAll('[id]'))) {
    el.removeAttribute('id');
  }
  return cloned;
}

/**
 * Builds a DOM DocumentFragment for bilingual mode strictly using createTextNode
 * and cloned tag shells (never innerHTML). Gracefully handles missing or mismatched tags.
 */
export function buildTranslatedFragment(
  translatedText: string,
  block: SerializedBlock,
  doc: Document = document
): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  const tokens = tokenizeTranslated(translatedText);
  const stack: Array<{ id: number; node: Node }> = [{ id: -1, node: fragment }];

  for (const tok of tokens) {
    const currentParent = stack[stack.length - 1].node;

    if (tok.kind === 'text') {
      if (tok.value) {
        currentParent.appendChild(doc.createTextNode(tok.value));
      }
      continue;
    }

    if (tok.kind === 'atomic') {
      const atomicOrig = block.atomicMap.get(tok.id);
      if (atomicOrig) {
        currentParent.appendChild(cloneAtomicElement(atomicOrig));
      }
      continue;
    }

    if (tok.kind === 'open') {
      const origEl = block.tagMap.get(tok.id);
      if (origEl) {
        const cloned = cloneShellElement(origEl);
        currentParent.appendChild(cloned);
        stack.push({ id: tok.id, node: cloned });
      }
      continue;
    }

    if (tok.kind === 'close') {
      // Pop back to matching open tag if present on stack
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].id === tok.id) {
          stack.length = i;
          break;
        }
      }
    }
  }

  return fragment;
}

/**
 * Extracts translated text segments for <tN> elements and outer root text
 * to update original Text nodes in-place without mutating element structure.
 */
function extractInPlaceSegments(translatedText: string): {
  tagTexts: Map<number, string>;
  rootParts: string[];
  plainFallback: string;
} {
  const tokens = tokenizeTranslated(translatedText);
  const tagTexts = new Map<number, string>();
  const rootParts: string[] = [];
  const openStack: number[] = [];
  let plainFallback = '';

  for (const tok of tokens) {
    if (tok.kind === 'open') {
      openStack.push(tok.id);
    } else if (tok.kind === 'close') {
      for (let i = openStack.length - 1; i >= 0; i--) {
        if (openStack[i] === tok.id) {
          openStack.splice(i, openStack.length - i);
          break;
        }
      }
    } else if (tok.kind === 'text') {
      plainFallback += tok.value;
      if (openStack.length > 0) {
        const activeId = openStack[openStack.length - 1];
        tagTexts.set(activeId, (tagTexts.get(activeId) ?? '') + tok.value);
      } else {
        rootParts.push(tok.value);
      }
    }
  }

  return { tagTexts, rootParts, plainFallback };
}

function saveOriginalTextOnce(
  nodes: Text[],
  originalTextStore: WeakMap<Text, string>
): void {
  for (const node of nodes) {
    if (!originalTextStore.has(node)) {
      originalTextStore.set(node, node.nodeValue ?? '');
    }
  }
}

function distributePartsToTextNodes(nodes: Text[], parts: string[]): void {
  if (nodes.length === 0) return;

  if (nodes.length === 1) {
    nodes[0].nodeValue = parts.join('');
    return;
  }

  if (parts.length === nodes.length) {
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].nodeValue = parts[i];
    }
    return;
  }

  // Fallback: place joined text in first node and clear remaining nodes
  nodes[0].nodeValue = parts.join('');
  for (let i = 1; i < nodes.length; i++) {
    nodes[i].nodeValue = '';
  }
}

/**
 * Replaces text in-place inside existing Text nodes, preserving every DOM element,
 * attribute, event listener, and framework fiber reference.
 */
export function applyInPlaceReplacement(
  translatedText: string,
  block: SerializedBlock,
  originalTextStore: WeakMap<Text, string>
): void {
  saveOriginalTextOnce(block.textNodes, originalTextStore);

  // Simple block with no translatable inline tags
  if (block.tagMap.size === 0) {
    const plain = translatedText
      .replace(/<\s*\/?\s*t\s*\d+\s*>|<\s*c\s*\d+\s*\/\s*>/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (block.textNodes.length > 0) {
      block.textNodes[0].nodeValue = plain;
      for (let i = 1; i < block.textNodes.length; i++) {
        block.textNodes[i].nodeValue = '';
      }
    }
    return;
  }

  const { tagTexts, rootParts, plainFallback } = extractInPlaceSegments(translatedText);

  // If the LLM dropped all inline tags, place plain text cleanly without losing content
  if (tagTexts.size === 0 && block.rootTextNodes.length > 0) {
    block.rootTextNodes[0].nodeValue = plainFallback.trim();
    for (let i = 1; i < block.rootTextNodes.length; i++) {
      block.rootTextNodes[i].nodeValue = '';
    }
    for (const nodes of block.tagTextNodes.values()) {
      for (const n of nodes) n.nodeValue = '';
    }
    return;
  }

  for (const [tagId, nodes] of block.tagTextNodes.entries()) {
    const newText = tagTexts.get(tagId);
    if (newText !== undefined) {
      distributePartsToTextNodes(nodes, [newText]);
    }
  }

  if (block.rootTextNodes.length > 0) {
    distributePartsToTextNodes(block.rootTextNodes, rootParts);
  }
}

export function restoreInPlaceText(
  block: SerializedBlock,
  originalTextStore: WeakMap<Text, string>
): void {
  for (const node of block.textNodes) {
    const orig = originalTextStore.get(node);
    if (orig !== undefined) {
      node.nodeValue = orig;
    }
  }
}
