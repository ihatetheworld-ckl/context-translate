import {
  ATOMIC_INLINE_TAGS,
  BLOCK_TAGS,
  CHROME_UI_ATTR,
  PROMPT_ROOT_ID,
  SKIP_TAGS,
  TRANSLATABLE_INLINE_TAGS,
} from './constants';

export function isSkippedElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag)) return true;
  if (el.id === PROMPT_ROOT_ID) return true;
  if (el.hasAttribute(CHROME_UI_ATTR)) return true;
  if (el.getAttribute('translate') === 'no') return true;
  if (el.classList.contains('notranslate')) return true;
  const ce = el.getAttribute('contenteditable');
  if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
  return false;
}

export function isElementVisible(el: Element): boolean {
  if ((el as HTMLElement).hidden) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;

  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    if (style.opacity === '0') {
      return false;
    }
  }

  return true;
}

function isInlineOnlyTag(tag: string): boolean {
  return TRANSLATABLE_INLINE_TAGS.has(tag) || ATOMIC_INLINE_TAGS.has(tag);
}

function hasDirectTranslatableText(el: Element): boolean {
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const val = child.nodeValue?.trim() ?? '';
      if (val && /\p{L}/u.test(val)) return true;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const childEl = child as Element;
      const tag = childEl.tagName.toLowerCase();
      if (!isSkippedElement(childEl) && isInlineOnlyTag(tag) && !ATOMIC_INLINE_TAGS.has(tag)) {
        if (hasDirectTranslatableText(childEl)) return true;
      }
    }
  }
  return false;
}

function hasTranslatableBlockDescendant(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    if (isSkippedElement(child) || !isElementVisible(child)) continue;
    const tag = child.tagName.toLowerCase();
    // Skip inline elements unless they are block-styled
    if (isInlineOnlyTag(tag)) {
      if (hasTranslatableBlockDescendant(child)) return true;
      continue;
    }
    if (BLOCK_TAGS.has(tag) || child.shadowRoot) {
      if (hasAnyTranslatableContent(child)) return true;
    } else if (hasTranslatableBlockDescendant(child)) {
      return true;
    }
  }
  return false;
}

function hasAnyTranslatableContent(el: Element): boolean {
  if (hasDirectTranslatableText(el)) return true;
  if (el.shadowRoot) return true;
  for (const child of Array.from(el.children)) {
    if (!isSkippedElement(child) && hasAnyTranslatableContent(child)) {
      return true;
    }
  }
  return false;
}

function isSemanticLeafBlock(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (!BLOCK_TAGS.has(tag) && el.parentElement) {
    // Allow custom elements or non-standard block containers if they act as blocks
    const display =
      typeof window !== 'undefined' && window.getComputedStyle
        ? window.getComputedStyle(el).display
        : '';
    if (!display || display.startsWith('inline')) {
      return false;
    }
  }

  // If element is <a> or <button> inside a paragraph/heading/li, keep it inline inside parent block
  if ((tag === 'a' || tag === 'button') && el.parentElement) {
    const parentTag = el.parentElement.tagName.toLowerCase();
    if (
      ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'td', 'th', 'dd', 'dt', 'figcaption', 'summary'].includes(
        parentTag
      )
    ) {
      return false;
    }
  }

  if (!hasDirectTranslatableText(el)) return false;
  if (hasTranslatableBlockDescendant(el)) return false;
  return true;
}

/**
 * Recursively scans a Document, ShadowRoot, or Element for leaf semantic blocks,
 * penetrating Open Shadow DOM and avoiding double-translating nested containers.
 */
export function scanTranslatableBlocks(root: Document | ShadowRoot | Element): HTMLElement[] {
  const results: HTMLElement[] = [];
  const visited = new Set<HTMLElement>();

  const startNode: Element | ShadowRoot | null =
    root instanceof Document ? root.body : root;
  if (!startNode) return results;

  function visit(node: Element | ShadowRoot) {
    if (node instanceof Element) {
      if (isSkippedElement(node) || !isElementVisible(node)) {
        return;
      }

      if (node instanceof HTMLElement && isSemanticLeafBlock(node)) {
        if (!visited.has(node)) {
          visited.add(node);
          results.push(node);
        }
        // Still inspect open shadow root inside if present
        if (node.shadowRoot) {
          visit(node.shadowRoot);
        }
        return;
      }

      if (node.shadowRoot) {
        visit(node.shadowRoot);
      }
    }

    for (const child of Array.from(node.children)) {
      visit(child);
    }
  }

  visit(startNode);
  return results;
}
