import type { TranslationItem } from '@/shared/types';

export function createBatches(
  items: TranslationItem[],
  maxChars = 1800,
  maxItems = 12
): TranslationItem[][] {
  if (items.length === 0) return [];
  const batches: TranslationItem[][] = [];
  let current: TranslationItem[] = [];
  let currentChars = 0;

  for (const item of items) {
    const len = item.text.length;
    const wouldExceedCount = current.length >= maxItems;
    const wouldExceedChars = current.length > 0 && currentChars + len > maxChars;

    if (wouldExceedCount || wouldExceedChars) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }

    current.push(item);
    currentChars += len;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}
