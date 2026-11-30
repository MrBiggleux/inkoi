// Le moteur de démonstration déplace une image entre le contenu d'une ligne et sa couverture
// comme le cœur : mêmes cas (`crates/inkoi-core/tests/fixtures/row_image_cases.json`), lus aussi
// par `row_image.rs`.
import { getSchema } from '@tiptap/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import { isAttachmentId } from '../attachmentId';
import { applyRowImageMove, IMAGE_PARENTS } from './demoRowImage';
import type { RowImageMove } from './index';

const FIXTURE = resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/row_image_cases.json');
const {
  cases,
  image_parents: imageParents,
  attachment_ids: attachmentIds,
} = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
  image_parents: Record<string, number>;
  attachment_ids: [string, boolean][];
  cases: {
    name: string;
    row: Record<string, unknown>;
    content: unknown;
    move: RowImageMove;
    row_after?: Record<string, unknown>;
    content_after?: unknown;
    error?: string;
  }[];
};

describe('déplacement d’une image, moteur de démonstration', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const run = () => applyRowImageMove(c.row, c.content, c.move, 'b/r1');
    if (c.error) {
      expect(run).toThrow(expect.objectContaining({ code: c.error }) as Error);
      return;
    }
    const { row, content } = run();
    expect(row).toEqual(c.row_after);
    expect(content).toEqual(c.content_after);
  });
});

describe('ce que la suite partagée tient d’accord', () => {
  it('les blocs où une image peut entrer sont ceux du schéma de l’éditeur', () => {
    // Tirés du schéma : pour chaque bloc, la première place où une image est acceptée.
    const schema = getSchema(documentExtensions('page', true));
    const image = schema.nodes.image;
    const fromSchema: Record<string, number> = {};
    for (const [name, type] of Object.entries(schema.nodes)) {
      if (type.contentMatch.matchType(image)) fromSchema[name] = 0;
      else if (
        Object.values(schema.nodes).some((child) =>
          type.contentMatch.matchType(child)?.matchType(image),
        )
      )
        fromSchema[name] = 1;
    }
    expect(imageParents).toEqual(fromSchema);
    expect(IMAGE_PARENTS).toEqual(fromSchema);
  });

  it('les identifiants de pièces jointes sont reconnus comme dans le cœur', () => {
    for (const [id, ok] of attachmentIds) expect([id, isAttachmentId(id)]).toEqual([id, ok]);
  });
});
