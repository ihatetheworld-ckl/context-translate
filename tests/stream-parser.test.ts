import { describe, expect, it } from 'vitest';
import { JsonlStreamParser } from '@/engine/stream-parser';

describe('JsonlStreamParser', () => {
  it('parses incremental chunks split mid-line and mid-unicode', () => {
    const parser = new JsonlStreamParser();
    const out1 = parser.feed('```jsonl\n{"id":"b1","t":"你好');
    expect(out1).toEqual([]);

    const out2 = parser.feed('世界"}\n{"id":"b2","t":"第二');
    expect(out2).toEqual([{ id: 'b1', t: '你好世界' }]);

    const out3 = parser.feed('行\\"引用\\""}\n```');
    expect(out3).toEqual([{ id: 'b2', t: '第二行"引用"' }]);

    expect(parser.flush()).toEqual([]);
  });

  it('handles trailing line without newline and JSON array fallback on flush', () => {
    const parser1 = new JsonlStreamParser();
    expect(parser1.feed('{"id":"b1","t":"单行无换行"}')).toEqual([]);
    expect(parser1.flush()).toEqual([{ id: 'b1', t: '单行无换行' }]);

    const parser2 = new JsonlStreamParser();
    parser2.feed('```json\n[{"id":"b1","t":"第一条"},{"id":"b2","t":"第二条"}]\n```');
    expect(parser2.flush()).toEqual([
      { id: 'b1', t: '第一条' },
      { id: 'b2', t: '第二条' },
    ]);
  });
});
