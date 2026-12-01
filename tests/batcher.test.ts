import { describe, expect, it } from 'vitest';
import { createBatches } from '@/engine/batcher';
import type { TranslationItem } from '@/shared/types';

describe('createBatches', () => {
  it('respects maxChars and maxItems while preserving item order', () => {
    const items: TranslationItem[] = Array.from({ length: 7 }, (_, i) => ({
      id: `b${i}`,
      text: 'x'.repeat(50),
    }));

    const batches = createBatches(items, 120, 3);
    expect(batches.length).toBe(4);
    expect(batches.map((b) => b.map((x) => x.id))).toEqual([
      ['b0', 'b1'],
      ['b2', 'b3'],
      ['b4', 'b5'],
      ['b6'],
    ]);
  });

  it('keeps an oversized single item in its own batch without dropping it', () => {
    const items: TranslationItem[] = [
      { id: 'a', text: 'short' },
      { id: 'b', text: 'y'.repeat(500) },
      { id: 'c', text: 'end' },
    ];
    const batches = createBatches(items, 100, 10);
    expect(batches.map((b) => b.map((x) => x.id))).toEqual([['a'], ['b'], ['c']]);
  });
});
