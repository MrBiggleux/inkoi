import { describe, expect, it } from 'vitest';
import { readEnex } from './demoEnex';

const ENEX = `<?xml version="1.0" encoding="UTF-8"?>
<en-export><note><title>Courses</title><created>20261015T083000Z</created>
<content><![CDATA[<en-note><h1>Samedi</h1><div><en-todo checked="true"/>Farine</div><div><en-todo/>Œufs</div><ul><li>Gâteau</li></ul><div>Fin</div></en-note>]]></content></note></en-export>`;

describe('import Evernote (démo)', () => {
  it('convertit titres, cases à cocher et listes, sans doublon au second import', () => {
    const first = readEnex(ENEX, new Set());
    expect(first.pages).toHaveLength(1);
    const content = first.pages[0].content as { content: { type: string; content?: unknown[] }[] };
    expect(content.content.map((b) => b.type)).toEqual([
      'heading',
      'taskList',
      'bulletList',
      'paragraph',
    ]);
    expect(JSON.stringify(content)).toContain('"checked":true');
    const again = readEnex(ENEX, new Set([first.pages[0].id]));
    expect(again.pages).toHaveLength(0);
    expect(again.report.skipped).toBe(1);
  });
});
