// Pages touchées par #635, réparées par le cœur (#638) : l'état comblé, fabriqué par le cœur
// (suite partagée `ygaps_repair.json`, écrite par `crates/inkoi-core/src/ygaps.rs`), relu par Yjs
// et par le vrai `DocumentEditor`. Le moteur de démonstration ne reproduit pas l'état du cœur :
// c'est cet état-là qu'on lui donne à garder, tel quel.
import type { Editor, JSONContent } from '@tiptap/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { pageEditor } from '@/features/editor/activeEditor';
import { DocumentEditor } from '@/features/editor/DocumentEditor';
import { fromBase64, normalizePm, toBase64, yDocToJson } from '@/features/editor/collab';
import { setTextPaint } from '@/features/editor/paint';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import { sync } from '@/test/twoDevices';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';

const FIXTURE = resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/ygaps_repair.json');

interface Repair {
  /** Client Yjs de l'éditeur d'avant #637 dont l'horloge 0 s'est perdue. */
  client: number;
  /** Comblement fabriqué par le cœur (`ygaps::fill_update`), en base64. */
  fill: string;
  /** La page touchée telle que le cœur la garde : état et mises à jour en attente. */
  before: string;
  /** Contenu JSON qu'avait écrit l'éditeur (il portait la modification). */
  content: JSONContent;
  /** L'état réparé par le cœur. */
  after: string;
  /** Le document que yrs dérive de l'état réparé. */
  json: JSONContent;
}

const repair = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Repair;

const load = (...updates: string[]) => {
  const doc = new Y.Doc();
  updates.forEach((u) => Y.applyUpdate(doc, fromBase64(u)));
  return doc;
};
/** Ce qui reste en attente dans un `Y.Doc` (dépendance manquante). */
const waiting = (doc: Y.Doc) => doc.store.pendingStructs !== null || doc.store.pendingDs !== null;
const titleOf = (json: JSONContent) => JSON.stringify(json.content?.[0]);
/** Texte du titre, marques à part. */
const titleText = (json: JSONContent) =>
  (json.content?.[0]?.content ?? []).map((node) => node.text ?? '').join('');
const blocksOf = (json: JSONContent) => (json.content ?? []).map((block) => block.type);

/** Comblement écrit par l'éditeur, octet par octet : `01 01 <client> 00 00 01 00`. */
function fillOf(client: number): Uint8Array {
  const varuint: number[] = [];
  let rest = client;
  while (rest > 0x7f) {
    varuint.push((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 128);
  }
  varuint.push(rest);
  return new Uint8Array([1, 1, ...varuint, 0, 0, 1, 0]);
}

describe('page touchée par #635, réparée par le cœur (#638) : Yjs', () => {
  it('avant : Yjs laisse en attente tout ce qu’a écrit le client touché', () => {
    const doc = load(repair.before);
    expect(waiting(doc)).toBe(true);
    expect(titleText(yDocToJson(doc))).toBe('Titre');
    // Le contenu de la page, lui, portait la modification.
    expect(titleText(repair.content)).toBe('Titre changé');
  });

  it('après : plus rien n’attend, Yjs et yrs donnent le même document', () => {
    const doc = load(repair.after);
    expect(waiting(doc)).toBe(false);
    expect(normalizePm(yDocToJson(doc))).toEqual(normalizePm(repair.json));
    expect(titleText(yDocToJson(doc))).toBe('Titre changé');
    // Aucun bloc ajouté : le contenu de l'éditeur, sans le paragraphe vide perdu à l'ouverture.
    expect(blocksOf(yDocToJson(doc))).toEqual(blocksOf(repair.content).slice(0, -1));
    expect(repair.content.content?.at(-1)).toEqual({ type: 'paragraph' });
  });

  it('le comblement a les mêmes octets ici et dans le cœur', () => {
    expect(toBase64(fillOf(repair.client))).toBe(repair.fill);
    // Appliqué par Yjs à la page touchée, il donne l'état du cœur.
    const doc = load(repair.before, repair.fill);
    expect(waiting(doc)).toBe(false);
    expect(Y.equalSnapshots(Y.snapshot(doc), Y.snapshot(load(repair.after)))).toBe(true);
  });

  it('deux appareils convergent, dans les deux ordres, comblement reçu deux fois compris', () => {
    // Le comblement avant ce qui attendait, après, deux fois.
    const orders = [
      load(repair.fill, repair.before),
      load(repair.before, repair.fill),
      load(repair.before, repair.fill, repair.fill),
    ];
    for (const doc of orders) {
      expect(waiting(doc)).toBe(false);
      expect(normalizePm(yDocToJson(doc))).toEqual(normalizePm(repair.json));
    }
    // L'un a réparé, l'autre pas encore : il reçoit le comblement par la synchronisation.
    const [repaired, touched] = [load(repair.after), load(repair.before)];
    sync(repaired, touched);
    expect(waiting(touched)).toBe(false);
    expect(normalizePm(yDocToJson(touched))).toEqual(normalizePm(repair.json));
    // Les deux ont réparé chacun de leur côté : mêmes octets, rien ne change.
    const [one, two] = [load(repair.before, repair.fill), load(repair.before, repair.fill)];
    const before = Y.encodeStateAsUpdate(one);
    expect(sync(one, two)).toBe(1);
    expect(Y.encodeStateAsUpdate(one)).toEqual(before);
  });
});

let cleanup = () => {};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Monte l'éditeur de la page ; rend de quoi le fermer. */
async function mount(page: Awaited<ReturnType<typeof backend.getPage>>) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  await act(async () => root.render(<DocumentEditor page={page} />));
  await settle(20);
  const editor = pageEditor();
  if (!editor) throw new Error('éditeur absent'); // i18n-ignore : essai
  const close = async () => {
    await act(async () => root.unmount());
    host.remove();
    cleanup = () => {};
  };
  return { editor, close };
}

async function paintHeading(editor: Editor) {
  await act(async () => {
    editor.commands.setTextSelection({ from: 1, to: 1 + 'Titre'.length });
    setTextPaint(editor, 'text', 'sunset');
  });
}

describe('page réparée par le cœur, rouverte par le vrai DocumentEditor (#638)', () => {
  it('montre ce que portait le contenu, et la modification suivante est gardée sans refus', async () => {
    // La page telle que le cœur l'a laissée : son état réparé et le contenu qu'il en dérive.
    const created = await backend.createPage(
      { kind: 'document', parentId: null, title: 'Réparée', icon: null },
      null,
    );
    await backend.updatePage(created.id, { content: repair.json });
    await backend.saveDoc(created.id, repair.after, repair.json);
    expect((await backend.getDocState(created.id)).updates).toEqual([repair.after]);
    const page = await backend.getPage(created.id);
    useWorkspace.setState({ pages: await backend.listPages(), currentId: page.id });

    const saved: string[] = [];
    const refused: string[] = [];
    const real = backend.saveDoc;
    vi.spyOn(backend, 'saveDoc').mockImplementation(async function (id, update, json) {
      try {
        const summary = await real.call(backend, id, update, json);
        saved.push(update);
        return summary;
      } catch (error) {
        if (isEngineError(error) && error.code === 'docUpdateIncomplete') refused.push(update);
        throw error;
      }
    });
    useToasts.setState({ toasts: [] });

    // Rouverte : le titre porte la modification qui attendait, comme le contenu de la page.
    const first = await mount(page);
    expect(titleText(first.editor.getJSON())).toBe('Titre changé');
    await paintHeading(first.editor);
    await settle(700);
    await first.close();
    expect(saved.length).toBeGreaterThan(0);
    expect(refused).toEqual([]);
    expect(useToasts.getState().toasts.filter((t) => t.kind === 'error')).toEqual([]);

    // Ce que garde le moteur s'intègre en entier, et la page rouverte montre les deux.
    const doc = load(...(await backend.getDocState(page.id)).updates);
    expect(waiting(doc)).toBe(false);
    const again = await mount(page);
    expect(titleText(again.editor.getJSON())).toBe('Titre changé');
    expect(titleOf(again.editor.getJSON())).toContain('"gradient":"sunset"');
  });
});
