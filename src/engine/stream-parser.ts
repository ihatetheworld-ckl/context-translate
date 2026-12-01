export interface ParsedTranslationLine {
  id: string;
  t: string;
}

function isFenceLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('```');
}

function tryParseItemObject(raw: string): ParsedTranslationLine | null {
  const trimmed = raw.trim().replace(/,$/, '');
  if (!trimmed || trimmed === '[' || trimmed === ']' || isFenceLine(trimmed)) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'id' in parsed &&
      't' in parsed &&
      typeof (parsed as { id: unknown }).id === 'string' &&
      typeof (parsed as { t: unknown }).t === 'string'
    ) {
      return {
        id: (parsed as { id: string }).id,
        t: (parsed as { t: string }).t,
      };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Stateful incremental JSONL parser for streamed LLM responses.
 * Emits items line-by-line as soon as each newline-delimited JSON object arrives.
 */
export class JsonlStreamParser {
  private buffer = '';
  private fullText = '';
  private emittedIds = new Set<string>();

  feed(chunk: string): ParsedTranslationLine[] {
    if (!chunk) return [];
    this.buffer += chunk;
    this.fullText += chunk;

    const results: ParsedTranslationLine[] = [];
    let newlineIndex = this.buffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      const item = tryParseItemObject(line);
      if (item && !this.emittedIds.has(item.id)) {
        this.emittedIds.add(item.id);
        results.push(item);
      }
      newlineIndex = this.buffer.indexOf('\n');
    }
    return results;
  }

  flush(): ParsedTranslationLine[] {
    const results: ParsedTranslationLine[] = [];

    if (this.buffer.trim()) {
      const trailing = tryParseItemObject(this.buffer);
      if (trailing && !this.emittedIds.has(trailing.id)) {
        this.emittedIds.add(trailing.id);
        results.push(trailing);
        this.buffer = '';
        return results;
      }
    }

    // Fallback: if the model returned a single JSON array or `{ items: [...] }` instead of JSONL
    const cleanedFull = this.fullText
      .replace(/^```(?:json|jsonl|ndjson)?\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();

    if (cleanedFull.startsWith('[') || cleanedFull.startsWith('{')) {
      try {
        const parsed = JSON.parse(cleanedFull) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : parsed &&
              typeof parsed === 'object' &&
              'items' in parsed &&
              Array.isArray((parsed as { items: unknown }).items)
            ? (parsed as { items: unknown[] }).items
            : null;

        if (arr) {
          for (const entry of arr) {
            if (
              entry &&
              typeof entry === 'object' &&
              'id' in entry &&
              't' in entry &&
              typeof (entry as { id: unknown }).id === 'string' &&
              typeof (entry as { t: unknown }).t === 'string'
            ) {
              const id = (entry as { id: string }).id;
              if (!this.emittedIds.has(id)) {
                this.emittedIds.add(id);
                results.push({ id, t: (entry as { t: string }).t });
              }
            }
          }
        }
      } catch {
        // ignore unparseable trailing fallback
      }
    }

    this.buffer = '';
    return results;
  }
}
