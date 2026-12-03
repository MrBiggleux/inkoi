// Le moteur de démonstration déplace une image entre le contenu d'une ligne et sa couverture
// comme le cœur : mêmes cas (`crates/inkoi-core/tests/fixtures/row_image_cases.json`), lus aussi
// par `row_image.rs`.
import { getSchema } from '@tiptap/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { imageOfPageCover } from '@/features/cover/pageImageMove';
import { imageOfCover } from '@/features/database/rowImageMove';
import { documentExtensions } from '@/features/editor/extensions';
import type { PageCover } from '@/lib/types';
import { isAttachmentId } from '../attachmentId';
import * as Y from 'yjs';
import { demoDocJson, editDemoDoc } from './demoLighten';
import {
  applyPageImageMove,
  applyRowImageMove,
  IMAGE_PARENTS,
  lightenGesture,
  pageUndoBlock,
  rowUndoBlock,
  type Alias,
  type ContentEdit,
} from './demoRowImage';
import type { PageImageMove, RowImageMove } from './index';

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
    aliases?: Alias[];
    put?: string | null;
    twins?: number;
    row_after?: Record<string, unknown>;
    content_after?: unknown;
    error?: string;
  }[];
};

/** Bloc image de ces attributs, comme l'interface le range dans `put.node` ; `null` sans image. */
const blockOf = (attrs: Record<string, unknown> | null) =>
  attrs ? { type: 'image', attrs } : null;

describe('déplacement d’une image, moteur de démonstration', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const run = () => applyRowImageMove(c.row, c.content, c.move, 'b/r1', c.aliases ?? []);
    if (c.error) {
      expect(run).toThrow(expect.objectContaining({ code: c.error }) as Error);
      return;
    }
    const { row, content, put, twins } = run();
    expect(row).toEqual(c.row_after);
    expect(content).toEqual(c.content_after);
    // Le bloc annoncé comme entré est celui qui l'est vraiment.
    expect(put).toBe(c.put ?? null);
    // Doubles du bloc qu'« Annuler » remettrait, comptés sur le contenu écrit.
    expect(twins).toBe(c.twins ?? 0);
    // Ce bloc, tel que l'interface le construit pour « Annuler » (`imageOfCover`), est celui que
    // le moteur a compté : la règle de ce qu'une image garde existe des deux côtés.
    expect(blockOf(imageOfCover(row))).toEqual(rowUndoBlock(row));
  });
});

const PAGE_FIXTURE = resolve(
  process.cwd(),
  'crates/inkoi-core/tests/fixtures/page_image_cases.json',
);
const { cases: pageCases } = JSON.parse(readFileSync(PAGE_FIXTURE, 'utf8')) as {
  cases: {
    name: string;
    cover: Record<string, unknown> | null;
    content: unknown;
    move: PageImageMove;
    aliases?: Alias[];
    cover_after?: Record<string, unknown> | null;
    content_after?: unknown;
    edits?: ContentEdit[];
    put?: string | null;
    twins?: number;
    error?: string;
  }[];
};

/** Document Yjs d'un contenu sans texte mis en forme, comme l'écrit `y-tiptap` (blocs et textes). */
function seedDoc(content: unknown): Y.Doc {
  type Block = { type: string; attrs?: Record<string, unknown>; content?: Block[]; text?: string };
  const build = (node: Block): Y.XmlElement | Y.XmlText => {
    if (node.type === 'text') return new Y.XmlText(node.text ?? '');
    const element = new Y.XmlElement(node.type);
    for (const [key, value] of Object.entries(node.attrs ?? {}))
      if (value !== null) element.setAttribute(key, value as string);
    if (node.content?.length) element.insert(0, node.content.map(build));
    return element;
  };
  const ydoc = new Y.Doc();
  ydoc.getXmlFragment('default').insert(0, ((content as Block).content ?? []).map(build));
  return ydoc;
}

describe('déplacement d’une image d’une page ordinaire, moteur de démonstration', () => {
  it.each(pageCases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const run = () => applyPageImageMove(c.cover, c.content, c.move, 'page', c.aliases ?? []);
    if (c.error) {
      expect(run).toThrow(expect.objectContaining({ code: c.error }) as Error);
      return;
    }
    const { cover, content, edits, put, twins } = run();
    expect(cover).toEqual(c.cover_after);
    expect(content).toEqual(c.content_after);
    expect(edits).toEqual(c.edits);
    // Le bloc annoncé comme entré est celui qui l'est vraiment.
    expect(put).toBe(c.put ?? null);
    // Doubles du bloc qu'« Annuler » remettrait, comptés sur le contenu écrit.
    expect(twins).toBe(c.twins ?? 0);
    // Ce bloc, tel que l'interface le construit pour « Annuler » (`imageOfPageCover`), est celui
    // que le moteur a compté.
    expect(blockOf(imageOfPageCover(cover as PageCover | null))).toEqual(pageUndoBlock(cover));
    // Les mêmes changements, appliqués à l'état Yjs du document, donnent le même contenu.
    const ydoc = seedDoc(c.content);
    editDemoDoc(ydoc, edits);
    expect(demoDocJson(ydoc)).toEqual(c.content_after);
  });

  it('une image intégrée sort d’abord en pièce jointe : couverture et bloc qui entre', () => {
    const DATA = 'data:image/png;base64,iVBORw0KGgo=';
    const ID = '9b1c2d3e-4f50-4a61-8b72-c3d4e5f60718.png';
    const attach = (source: string) => (source === DATA ? ID : null);
    // Vers la couverture : elle cite la pièce jointe, et le geste dit ce qu'il a renommé.
    const toCover = lightenGesture(DATA, { take: { value: DATA, path: [0] } }, attach, 'p');
    expect(toCover).toMatchObject({ cover: ID, aliases: [[DATA, ID]] });
    // Vers le contenu : le bloc cite la pièce jointe et ne garde pas de `src`.
    const node = { type: 'image', attrs: { src: DATA, caption: 'Phare' } };
    const toContent = lightenGesture(null, { put: { node, path: [0] } }, attach, 'p');
    expect(toContent.move.put?.node).toEqual({
      type: 'image',
      attrs: { caption: 'Phare', attachment: ID },
    });
    expect(toContent.aliases).toEqual([[DATA, ID]]);
    // Une image qui ne se convertit pas : jamais en couverture ; dans le contenu, telle quelle.
    const broken = 'data:image/png;base64,@@@';
    expect(() => lightenGesture(broken, {}, attach, 'p')).toThrow(
      expect.objectContaining({ code: 'imageNotAttachable' }) as Error,
    );
    const kept = { type: 'image', attrs: { src: broken } };
    expect(
      lightenGesture(null, { put: { node: kept, path: [0] } }, attach, 'p').move.put?.node,
    ).toBe(kept);
    // Rien à sortir : une pièce jointe, une adresse `https:`.
    expect(lightenGesture(ID, {}, attach, 'p')).toEqual({ cover: ID, move: {}, aliases: [] });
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
