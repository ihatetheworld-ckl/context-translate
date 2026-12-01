import { createBatches } from '@/engine/batcher';
import { needsTranslation } from '@/engine/lang-detect';
import type { TranslationItem } from '@/shared/types';
import { CHROME_UI_ATTR, PROMPT_ROOT_ID } from './constants';
import { serializeElement } from './inline-serializer';
import type { BlockRecord, TranslationRenderer } from './renderer';
import { scanTranslatableBlocks } from './scanner';

export interface SchedulerCallbacks {
  onDispatchBatch: (
    items: TranslationItem[],
    recordsById: Map<string, BlockRecord>,
    signal: AbortSignal
  ) => Promise<void>;
  onProgress: (totalBlocks: number, translatedBlocks: number) => void;
}

export class ViewportScheduler {
  private intersectionObserver: IntersectionObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private mutationTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  private pendingVisibleQueue: BlockRecord[] = [];
  private queuedIds = new Set<string>();
  private dispatchedIds = new Set<string>();
  private observedElements = new WeakSet<HTMLElement>();
  private observedShadowRoots = new WeakSet<ShadowRoot>();

  private activeRequests = 0;
  private abortController: AbortController | null = null;
  private running = false;

  constructor(
    private doc: Document,
    private renderer: TranslationRenderer,
    private callbacks: SchedulerCallbacks,
    private options: {
      sourceLang: string;
      targetLang: string;
      concurrency: number;
    }
  ) {}

  updateOptions(opts: Partial<{ sourceLang: string; targetLang: string; concurrency: number }>): void {
    Object.assign(this.options, opts);
  }

  start(): void {
    this.stop();
    this.running = true;
    this.abortController = new AbortController();

    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          if (!this.running) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target as HTMLElement;
            const record = this.renderer.getRecord(el);
            if (!record) continue;
            this.intersectionObserver?.unobserve(el);
            this.enqueueRecord(record, entry.intersectionRatio > 0);
          }
        },
        {
          root: null,
          rootMargin: '450px 0px',
          threshold: [0, 0.01],
        }
      );
    }

    this.setupMutationObserver(this.doc.body);
    this.discoverBlocks(this.doc);
  }

  private setupMutationObserver(target: Node | null): void {
    if (!target || typeof MutationObserver === 'undefined') return;
    if (target instanceof ShadowRoot && this.observedShadowRoots.has(target)) return;
    if (target instanceof ShadowRoot) {
      this.observedShadowRoots.add(target);
    }

    const observer = new MutationObserver((mutations) => {
      if (!this.running || this.renderer.isMutating) return;
      let hasRelevantMutation = false;
      for (const m of mutations) {
        if (m.type !== 'childList' || m.addedNodes.length === 0) continue;
        for (const node of Array.from(m.addedNodes)) {
          if (node instanceof Element) {
            if (
              node.id === PROMPT_ROOT_ID ||
              node.tagName.toLowerCase() === 'ct-trans' ||
              node.hasAttribute(CHROME_UI_ATTR)
            ) {
              continue;
            }
            hasRelevantMutation = true;
            break;
          }
        }
        if (hasRelevantMutation) break;
      }
      if (!hasRelevantMutation) return;

      if (this.mutationTimer) clearTimeout(this.mutationTimer);
      this.mutationTimer = setTimeout(() => {
        if (this.running) {
          this.discoverBlocks(this.doc);
        }
      }, 260);
    });

    observer.observe(target, { childList: true, subtree: true });
    if (!this.mutationObserver) {
      this.mutationObserver = observer;
    }
  }

  private discoverBlocks(root: Document | ShadowRoot | Element): void {
    if (!this.running) return;
    const blocks = scanTranslatableBlocks(root);

    for (const el of blocks) {
      const rootNode = el.getRootNode();
      if (rootNode instanceof ShadowRoot) {
        this.setupMutationObserver(rootNode);
      }
      if (this.observedElements.has(el)) continue;
      this.observedElements.add(el);

      const serialized = serializeElement(el);
      if (!serialized) continue;

      const record = this.renderer.registerBlock(el, serialized);

      if (this.intersectionObserver) {
        this.intersectionObserver.observe(el);
      } else {
        this.enqueueRecord(record, true);
      }
    }

    this.reportProgress();
  }

  private enqueueRecord(record: BlockRecord, highPriority: boolean): void {
    if (this.queuedIds.has(record.id) || this.dispatchedIds.has(record.id)) {
      return;
    }
    this.queuedIds.add(record.id);
    if (highPriority) {
      this.pendingVisibleQueue.unshift(record);
    } else {
      this.pendingVisibleQueue.push(record);
    }

    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      void this.flushQueue();
    }, 35);
  }

  private async flushQueue(): Promise<void> {
    if (!this.running || this.pendingVisibleQueue.length === 0) return;

    const candidates = this.pendingVisibleQueue.splice(0, this.pendingVisibleQueue.length);
    const needed: BlockRecord[] = [];

    for (const record of candidates) {
      if (!this.running || !record.element.isConnected) continue;
      const shouldTranslate = await needsTranslation(
        record.serialized.plainText,
        this.options.targetLang,
        this.options.sourceLang
      );
      if (!shouldTranslate) {
        record.status = 'translated';
        record.translatedText = undefined;
        continue;
      }
      needed.push(record);
    }

    if (needed.length === 0) {
      this.reportProgress();
      return;
    }

    const items: TranslationItem[] = needed.map((r) => ({
      id: r.id,
      text: r.serialized.serializedText,
    }));
    const recordMap = new Map<string, BlockRecord>();
    for (const r of needed) {
      recordMap.set(r.id, r);
      this.dispatchedIds.add(r.id);
      this.renderer.renderLoading(r.element);
    }

    const batches = createBatches(items, 1800, 12);
    for (const batch of batches) {
      void this.runWithConcurrency(batch, recordMap);
    }
  }

  private async runWithConcurrency(
    batch: TranslationItem[],
    recordMap: Map<string, BlockRecord>
  ): Promise<void> {
    while (this.running && this.activeRequests >= Math.max(1, this.options.concurrency)) {
      await new Promise((r) => setTimeout(r, 40));
    }
    if (!this.running || !this.abortController) return;

    this.activeRequests++;
    try {
      await this.callbacks.onDispatchBatch(batch, recordMap, this.abortController.signal);
    } finally {
      this.activeRequests--;
      this.reportProgress();
    }
  }

  reportProgress(): void {
    const all = this.renderer.getAllRecords().filter((r) => r.translatedText !== undefined || r.status === 'loading' || r.status === 'error');
    const translated = all.filter((r) => r.status === 'translated').length;
    this.callbacks.onProgress(all.length, translated);
  }

  stop(): void {
    this.running = false;
    if (this.mutationTimer) {
      clearTimeout(this.mutationTimer);
      this.mutationTimer = null;
    }
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.abortController?.abort();
    this.abortController = null;
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.pendingVisibleQueue = [];
    this.queuedIds.clear();
    this.dispatchedIds.clear();
  }
}
