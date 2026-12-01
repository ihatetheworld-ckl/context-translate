import { CHROME_UI_ATTR, STYLE_TAG_ID } from './constants';
import {
  applyInPlaceReplacement,
  buildTranslatedFragment,
  restoreInPlaceText,
  type SerializedBlock,
} from './inline-serializer';
import type { DisplayMode } from '@/shared/types';

export type BlockLayoutKind = 'block' | 'inline';

export interface BlockRecord {
  id: string;
  element: HTMLElement;
  serialized: SerializedBlock;
  layoutKind: BlockLayoutKind;
  translatedText?: string;
  transElement?: HTMLElement;
  status: 'pending' | 'loading' | 'translated' | 'error';
  errorText?: string;
}

const SCOPED_CSS = `
ct-trans {
  font-family: inherit;
  font-size: inherit;
  font-weight: inherit;
  letter-spacing: inherit;
  color: inherit;
  unicode-bidi: isolate;
}
ct-trans[data-ct-layout="block"] {
  display: block;
  margin-top: 0.34em;
  margin-bottom: 0.14em;
  line-height: 1.62;
  opacity: 0.88;
  padding-left: 0.6em;
  border-left: 2px solid color-mix(in srgb, currentColor 22%, transparent);
}
ct-trans[data-ct-layout="inline"] {
  display: inline;
  margin-left: 0.35em;
  opacity: 0.86;
}
ct-trans[data-ct-state="loading"] {
  opacity: 0.55;
  font-size: 0.88em;
}
ct-trans[data-ct-state="error"] {
  opacity: 0.72;
  font-size: 0.85em;
  border-left-color: #ef4444;
}
`;

export function ensureStylesInjected(root: Document | ShadowRoot): void {
  if (root instanceof Document) {
    if (root.getElementById(STYLE_TAG_ID)) return;
    const style = root.createElement('style');
    style.id = STYLE_TAG_ID;
    style.textContent = SCOPED_CSS;
    (root.head || root.documentElement).appendChild(style);
    return;
  }

  if (!root.querySelector(`#${STYLE_TAG_ID}`)) {
    const style = root.ownerDocument.createElement('style');
    style.id = STYLE_TAG_ID;
    style.textContent = SCOPED_CSS;
    root.appendChild(style);
  }
}

function detectLayoutKind(el: HTMLElement): BlockLayoutKind {
  const tag = el.tagName.toLowerCase();
  if (tag === 'a' || tag === 'button' || tag === 'label' || tag === 'th') {
    return 'inline';
  }
  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const style = window.getComputedStyle(el);
    const display = style.display || '';
    if (
      display === 'flex' ||
      display === 'inline-flex' ||
      display === 'grid' ||
      display === 'inline-grid' ||
      display.startsWith('inline')
    ) {
      return 'inline';
    }
    const parentStyle = el.parentElement ? window.getComputedStyle(el.parentElement) : null;
    if (
      parentStyle &&
      (parentStyle.display === 'flex' || parentStyle.display === 'inline-flex') &&
      el.children.length > 0
    ) {
      return 'inline';
    }
  }
  return 'block';
}

export class TranslationRenderer {
  private records = new Map<HTMLElement, BlockRecord>();
  private originalTextStore = new WeakMap<Text, string>();
  private nextId = 1;
  private currentMode: DisplayMode = 'bilingual';
  public isMutating = false;

  constructor(private doc: Document = document) {}

  private withMutationGuard(fn: () => void): void {
    this.isMutating = true;
    try {
      fn();
    } finally {
      this.isMutating = false;
    }
  }

  getMode(): DisplayMode {
    return this.currentMode;
  }

  getRecord(el: HTMLElement): BlockRecord | undefined {
    return this.records.get(el);
  }

  getAllRecords(): BlockRecord[] {
    return Array.from(this.records.values());
  }

  registerBlock(el: HTMLElement, serialized: SerializedBlock): BlockRecord {
    const existing = this.records.get(el);
    if (existing) return existing;

    const record: BlockRecord = {
      id: `b${this.nextId++}`,
      element: el,
      serialized,
      layoutKind: detectLayoutKind(el),
      status: 'pending',
    };
    this.records.set(el, record);
    return record;
  }

  private ensureRootStylesForElement(el: HTMLElement): void {
    const rootNode = el.getRootNode();
    if (rootNode instanceof ShadowRoot) {
      ensureStylesInjected(rootNode);
    } else {
      ensureStylesInjected(this.doc);
    }
  }

  private getOrCreateTransElement(record: BlockRecord): HTMLElement {
    if (record.transElement && record.transElement.isConnected) {
      return record.transElement;
    }
    this.ensureRootStylesForElement(record.element);

    const transEl = this.doc.createElement('ct-trans');
    transEl.setAttribute(CHROME_UI_ATTR, 'translation');
    transEl.setAttribute('data-ct-layout', record.layoutKind);
    transEl.setAttribute('translate', 'no');
    transEl.className = 'notranslate';

    // In compact/inline flex parents, append inside the element safely or right after text
    record.element.appendChild(transEl);
    record.transElement = transEl;
    return transEl;
  }

  renderLoading(el: HTMLElement): void {
    const record = this.records.get(el);
    if (!record || record.status === 'translated') return;
    record.status = 'loading';

    if (this.currentMode === 'bilingual') {
      this.withMutationGuard(() => {
        const transEl = this.getOrCreateTransElement(record);
        transEl.setAttribute('data-ct-state', 'loading');
        transEl.textContent = record.layoutKind === 'inline' ? ' …' : '翻译中…';
      });
    }
  }

  renderError(el: HTMLElement, message: string): void {
    const record = this.records.get(el);
    if (!record) return;
    record.status = 'error';
    record.errorText = message;

    if (this.currentMode === 'bilingual') {
      this.withMutationGuard(() => {
        const transEl = this.getOrCreateTransElement(record);
        transEl.setAttribute('data-ct-state', 'error');
        transEl.textContent = `翻译失败`;
        transEl.title = message;
      });
    }
  }

  renderTranslation(
    el: HTMLElement,
    translatedText: string,
    mode: DisplayMode = this.currentMode
  ): void {
    const record = this.records.get(el);
    if (!record) return;

    this.currentMode = mode;
    record.translatedText = translatedText;
    record.status = 'translated';
    record.errorText = undefined;

    this.applyRecordMode(record, mode);
  }

  private applyRecordMode(record: BlockRecord, mode: DisplayMode): void {
    if (record.translatedText === undefined) return;
    const translatedText = record.translatedText;

    this.withMutationGuard(() => {
      if (mode === 'bilingual') {
        // Restore any previous in-place replacement first
        restoreInPlaceText(record.serialized, this.originalTextStore);

        const transEl = this.getOrCreateTransElement(record);
        transEl.setAttribute('data-ct-state', 'done');
        transEl.removeAttribute('title');
        while (transEl.firstChild) {
          transEl.removeChild(transEl.firstChild);
        }
        const fragment = buildTranslatedFragment(translatedText, record.serialized, this.doc);
        transEl.appendChild(fragment);
      } else {
        // Pure replacement mode: remove bilingual wrapper node first, then update text nodes in-place
        if (record.transElement && record.transElement.parentNode) {
          record.transElement.parentNode.removeChild(record.transElement);
        }
        record.transElement = undefined;
        applyInPlaceReplacement(translatedText, record.serialized, this.originalTextStore);
      }
    });
  }

  switchMode(newMode: DisplayMode): void {
    if (this.currentMode === newMode) return;
    this.currentMode = newMode;

    for (const record of this.records.values()) {
      if (record.status === 'translated' && record.translatedText !== undefined) {
        this.applyRecordMode(record, newMode);
      } else if (record.status === 'loading' && newMode === 'replace') {
        this.withMutationGuard(() => {
          if (record.transElement?.parentNode) {
            record.transElement.parentNode.removeChild(record.transElement);
          }
          record.transElement = undefined;
        });
      } else if (record.status === 'loading' && newMode === 'bilingual') {
        this.renderLoading(record.element);
      }
    }
  }

  restoreAll(): void {
    this.withMutationGuard(() => {
      for (const record of this.records.values()) {
        if (record.transElement && record.transElement.parentNode) {
          record.transElement.parentNode.removeChild(record.transElement);
        }
        record.transElement = undefined;
        restoreInPlaceText(record.serialized, this.originalTextStore);
      }
      // Also sweep any orphaned ct-trans tags just in case
      for (const node of Array.from(this.doc.querySelectorAll('ct-trans'))) {
        node.parentNode?.removeChild(node);
      }
    });

    this.records.clear();
  }
}
