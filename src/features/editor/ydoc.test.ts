import { getSchema, type JSONContent } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { docToHtml } from '@/features/export/html';
import { docToMarkdown } from '@/features/export/markdown';
import { SAMPLE_DOC } from '@/features/export/test-fixtures';
import { DOC_ATTRS, FRAGMENT, fromBase64, normalizePm, toBase64, yDocToJson } from './collab';
import { documentExtensions } from './extensions';

/**
 * Suite de cas partagée avec le cœur (`crates/inkoi-core/tests/ydoc_cases.rs`) : le cœur lit les
 * `Y.Doc` écrits ici par `y-tiptap`, l'éditeur lit les amorces écrites par `yrs`, et chacun en
 * dérive le même JSON. `INKOI_BLESS=1 npx vitest run src/features/editor/ydoc.test.ts` réécrit les
 * cas (puis `INKOI_BLESS=1 cargo test -p inkoi-core --test ydoc_cases` ajoute les amorces).
 */
const FIXTURE = resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/ydoc_cases.json');

interface Case {
  name: string;
  input: JSONContent;
  content?: JSONContent;
  yjs?: string;
  rustSeed?: string;
}

const text = (value: string, marks?: JSONContent['marks']): JSONContent =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });

const INPUTS: Case[] = [
  { name: 'vide', input: { type: 'doc', content: [{ type: 'paragraph' }] } },
  {
    name: 'titres et marques',
    input: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Réunion du 19 novembre')] },
        p(
          text('Texte '),
          text('gras et italique', [{ type: 'bold' }, { type: 'italic' }]),
          text(' puis '),
          text('lien', [{ type: 'link', attrs: { href: 'https://exemple.fr' } }]),
          text(' et '),
          text('surligné', [{ type: 'highlight', attrs: { color: '#ffe066' } }]),
          text(' 😀 é ç'),
        ),
        { type: 'paragraph', attrs: { background: 'blue' }, content: [text('fond coloré')] },
      ],
    },
  },
  {
    // Gras sur un appareil, code sur l'autre : Yjs garde les deux, le cœur et l'éditeur aussi.
    // L'éditeur ne montre que le code (`sharedContent.ts`), sans réécrire le document.
    name: 'marques fusionnées de deux appareils',
    input: {
      type: 'doc',
      content: [
        p(
          text('lancer '),
          text('npm test', [{ type: 'bold' }, { type: 'code' }]),
          text(' ou '),
          text('make', [{ type: 'code' }, { type: 'link', attrs: { href: 'https://exemple.fr' } }]),
        ),
      ],
    },
  },
  {
    name: 'mentions et tâches',
    input: {
      type: 'doc',
      content: [
        p(
          text('Voir '),
          { type: 'pageMention', attrs: { pageId: 'page-2', title: 'Projet' } },
          text(' avant '),
          {
            type: 'dateMention',
            attrs: { id: 'd1', date: '2026-11-20', time: '09:30', reminder: 15, done: false },
          },
          { type: 'hardBreak' },
          text('ligne suivante'),
        ),
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { checked: true }, content: [p(text('Fait'))] },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [
                p(text('À faire')),
                {
                  type: 'taskList',
                  content: [
                    {
                      type: 'taskItem',
                      attrs: { checked: false },
                      content: [p(text('Sous-tâche'))],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    name: 'notes de bas de page',
    input: {
      type: 'doc',
      content: [
        p(
          text('Une affirmation'),
          {
            type: 'footnote',
            attrs: {
              content: [
                text('Source : ', [{ type: 'italic' }]),
                { type: 'pageMention', attrs: { pageId: 'page-3', title: 'Bibliographie' } },
                { type: 'hardBreak' },
                text('p. 12'),
              ],
            },
          },
          text(' puis la suite.'),
        ),
      ],
    },
  },
  {
    name: 'blocs riches',
    input: {
      type: 'doc',
      attrs: { decorations: [{ id: 'deco-1', motif: 'feuille', x: 0.25, y: 0.5, scale: 1.5 }] },
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', attrs: { colwidth: [120] }, content: [p(text('Colonne'))] },
                { type: 'tableHeader', content: [p(text('Valeur'))] },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [p(text('a'))] },
                { type: 'tableCell', attrs: { align: 'right' }, content: [p(text('42'))] },
              ],
            },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'rust' },
          content: [text('fn main() {\n    println!("ok");\n}')],
        },
        { type: 'callout', attrs: { emoji: '💡', color: 'yellow' }, content: [p(text('Astuce'))] },
        {
          type: 'columns',
          attrs: { widths: [1, 2] },
          content: [
            { type: 'column', content: [p(text('gauche'))] },
            { type: 'column', content: [p(text('droite'))] },
          ],
        },
        {
          type: 'details',
          attrs: { open: true },
          content: [
            { type: 'detailsSummary', content: [text('Résumé')] },
            { type: 'detailsContent', content: [p(text('Détail'))] },
          ],
        },
        p(text('Formule '), { type: 'mathInline', attrs: { latex: 'e^{i\\pi}+1=0' } }),
        { type: 'image', attrs: { src: 'inkoi-attachment://abc.png', alt: 'Schéma', width: 480 } },
        {
          type: 'fileBox',
          attrs: { title: 'Contrats' },
          content: [
            {
              type: 'attachment',
              attrs: { id: 'bail.pdf', name: 'bail.pdf', mime: 'application/pdf', size: 1200 },
            },
          ],
        },
        { type: 'fileBox' },
        {
          type: 'drawing',
          attrs: {
            strokes: [
              {
                points: [
                  [0, 0, 0.5],
                  [10, 12.5, 0.7],
                ],
                color: 'ink',
                size: 2,
              },
            ],
            height: 240,
          },
        },
        { type: 'horizontalRule' },
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [{ type: 'listItem', content: [p(text('trois'))] }],
        },
      ],
    },
  },
  {
    // ADR 0020 : le nœud image cite une pièce jointe (`attachment`), sans adresse.
    name: 'image en pièce jointe',
    input: {
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: {
            attachment: '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.png',
            alt: 'Phare',
            caption: 'Le phare',
            width: 60,
            ratio: 0.625,
          },
        },
        p(text('Après l’image')),
      ],
    },
  },
  // Ligne de base citée (ADR 0021 §5) : `rowId` sur la mention et sur le bloc « page ».
  {
    name: 'mention et bloc vers une ligne',
    input: {
      type: 'doc',
      content: [
        p(
          text('Voir '),
          { type: 'pageMention', attrs: { pageId: 'base-1', rowId: 'ligne-1', title: 'Sido' } },
          text(' dans '),
          { type: 'pageMention', attrs: { pageId: 'base-1', title: 'Lectures' } },
        ),
        { type: 'pageLink', attrs: { pageId: 'base-1', rowId: 'ligne-2', title: 'Chéri' } },
      ],
    },
  },
  {
    // Exposant et indice (barre de la sélection), mêlés à d'autres marques et à un lien.
    name: 'exposant et indice',
    input: {
      type: 'doc',
      content: [
        p(
          text('E = mc'),
          text('2', [{ type: 'superscript' }]),
          text(', H'),
          text('2', [{ type: 'bold' }, { type: 'subscript' }]),
          text('O et '),
          text('note', [
            { type: 'link', attrs: { href: 'https://exemple.fr' } },
            { type: 'superscript' },
          ]),
        ),
      ],
    },
  },
];

const schema = getSchema(documentExtensions('page', true));

/** Document Yjs construit par l'éditeur (`y-tiptap`) depuis un JSON. */
function editorYDoc(content: JSONContent): Y.Doc {
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(schema, content, doc.getXmlFragment(FRAGMENT));
  const map = doc.getMap(DOC_ATTRS);
  for (const [key, value] of Object.entries(content.attrs ?? {})) {
    if (value !== null) map.set(key, value);
  }
  return doc;
}

/** Document ProseMirror lu par l'éditeur depuis un `Y.Doc`. */
function readByEditor(doc: Y.Doc): JSONContent {
  const node = yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(FRAGMENT), schema);
  const json = node.toJSON() as JSONContent;
  const attrs = doc.getMap(DOC_ATTRS).toJSON();
  return { ...json, attrs: { ...json.attrs, ...attrs } };
}

describe('documents en Yjs : cas partagés avec le cœur (#101)', () => {
  if (process.env.INKOI_BLESS) {
    it('réécrit les cas', () => {
      let previous: Case[] = [];
      try {
        previous = (JSON.parse(readFileSync(FIXTURE, 'utf8')) as { cases: Case[] }).cases;
      } catch {
        // Premier passage.
      }
      const cases = INPUTS.map((c) => {
        const content = Node.fromJSON(schema, c.input).toJSON() as JSONContent;
        const yjs = toBase64(Y.encodeStateAsUpdate(editorYDoc(content)));
        const kept = previous.find((p) => p.name === c.name);
        const same = JSON.stringify(kept?.content) === JSON.stringify(content);
        return {
          ...c,
          content,
          yjs,
          ...(same && kept?.rustSeed ? { rustSeed: kept.rustSeed } : {}),
        };
      });
      writeFileSync(FIXTURE, JSON.stringify({ cases }, null, 2) + '\n');
    });
    return;
  }

  const cases = (JSON.parse(readFileSync(FIXTURE, 'utf8')) as { cases: Case[] }).cases;

  it('les cas sont à jour', () => {
    expect(cases.map((c) => c.name)).toEqual(INPUTS.map((c) => c.name));
    for (const c of cases) {
      const input = INPUTS.find((i) => i.name === c.name)!.input;
      expect(c.content, c.name).toEqual(Node.fromJSON(schema, input).toJSON());
    }
  });

  it.each(cases.map((c) => [c.name, c] as const))(
    '%s : JSON dérivé = JSON de l’éditeur',
    (_, c) => {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, fromBase64(c.yjs!));
      expect(normalizePm(yDocToJson(doc))).toEqual(normalizePm(c.content));
      expect(normalizePm(readByEditor(doc))).toEqual(normalizePm(c.content));
    },
  );

  it.each(cases.map((c) => [c.name, c] as const))('%s : l’éditeur lit l’amorce du cœur', (_, c) => {
    expect(
      c.rustSeed,
      'amorce absente : INKOI_BLESS=1 cargo test -p inkoi-core --test ydoc_cases',
    ).toBeTruthy();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(c.rustSeed!));
    expect(normalizePm(readByEditor(doc))).toEqual(normalizePm(c.content));
    expect(normalizePm(yDocToJson(doc))).toEqual(normalizePm(c.content));
    // L'amorce du cœur et une modification de l'éditeur fusionnent.
    const edited = new Y.Doc();
    Y.applyUpdate(edited, fromBase64(c.rustSeed!));
    edited.getXmlFragment(FRAGMENT).insert(0, [new Y.XmlElement('paragraph')]);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(edited));
    expect(yDocToJson(doc).content).toHaveLength((c.content!.content ?? []).length + 1);
  });

  it.each(cases.map((c) => [c.name, c] as const))(
    '%s : exports identiques depuis le JSON dérivé du cœur',
    (_, c) => {
      // Ce que le cœur écrit après une fusion (attributs nuls absents) s'exporte comme le JSON
      // de l'éditeur : les exports ne changent pas (#101).
      const doc = new Y.Doc();
      Y.applyUpdate(doc, fromBase64(c.rustSeed ?? c.yjs!));
      const derived = yDocToJson(doc);
      expect(docToHtml('Titre', derived)).toBe(docToHtml('Titre', c.content));
      expect(docToMarkdown('Titre', derived)).toBe(docToMarkdown('Titre', c.content));
    },
  );

  it('exports identiques pour le document de référence des exports', () => {
    // Sans le bloc inconnu de ce document (il teste les exports, pas l'éditeur).
    const known = (SAMPLE_DOC.content ?? []).filter((n) => n.type in schema.nodes);
    const content = Node.fromJSON(schema, {
      ...SAMPLE_DOC,
      content: known,
    }).toJSON() as JSONContent;
    const derived = yDocToJson(editorYDoc(content));
    expect(docToHtml('Titre', derived)).toBe(docToHtml('Titre', content));
    expect(docToMarkdown('Titre', derived)).toBe(docToMarkdown('Titre', content));
  });

  it('aucune marque ne se superpose à elle-même (clés sans empreinte côté cœur)', () => {
    for (const mark of Object.values(schema.marks))
      expect(mark.excludes(mark), mark.name).toBe(true);
  });

  it('normalise comme le cœur', () => {
    expect(
      normalizePm({
        type: 'doc',
        attrs: { decorations: null },
        content: [
          { type: 'paragraph', attrs: { background: null }, content: [] },
          {
            type: 'text',
            text: 'a',
            marks: [
              { type: 'italic', attrs: {} },
              { type: 'bold' },
              { type: 'link', attrs: { href: 'x', target: null } },
            ],
          },
        ],
      }),
    ).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph' },
        {
          type: 'text',
          text: 'a',
          marks: [{ type: 'bold' }, { type: 'italic' }, { type: 'link', attrs: { href: 'x' } }],
        },
      ],
    });
  });
});
