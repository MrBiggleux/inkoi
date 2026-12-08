// Écritures du `Y.Doc` faites à l'ouverture d'une page (#635) : vrai `DocumentEditor`, vrai moteur
// de démonstration, amorcé comme le cœur. Une page amorcée par le cœur depuis un contenu qui ne
// finit pas par un paragraphe (page de bienvenue, modèle, import) en reçoit un vide à l'ouverture
// (`trailingNode`), écrit dans le `Y.Doc` pendant le montage de l'éditeur. Cette écriture doit
// partir avec la première modification : sans elle, le moteur (comme le cœur) refuse les suivantes
// du même client, qui en dépendent, et une réouverture les laisse en attente.
import { getSchema, type Editor, type JSONContent } from '@tiptap/core';
import { prosemirrorJSONToYXmlFragment } from '@tiptap/y-tiptap';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { pageEditor } from '@/features/editor/activeEditor';
import { DocumentEditor } from '@/features/editor/DocumentEditor';
import { FRAGMENT, fromBase64, toBase64, yDocToJson } from '@/features/editor/collab';
import { documentExtensions } from '@/features/editor/extensions';
import { setTextPaint } from '@/features/editor/paint';
import { paragraph, settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { BackendError, isEngineError } from '@/lib/backend/errors';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';

// i18n-ignore : contenu d'essai, jamais affiché par l'application.
const heading = {
  type: 'heading',
  attrs: { level: 2 },
  content: [{ type: 'text', text: 'Titre' }],
};
const endsWithRule: JSONContent = {
  type: 'doc',
  content: [heading, paragraph('Texte'), { type: 'horizontalRule' }],
};
const endsWithParagraph: JSONContent = {
  type: 'doc',
  content: [heading, paragraph('Texte'), paragraph('Fin')],
};

/** État Yjs tel que le cœur l'amorce depuis un contenu (`ydoc::seed`), en base64. */
function seeded(content: JSONContent): string {
  const doc = new Y.Doc();
  const schema = getSchema(documentExtensions('page', true));
  prosemirrorJSONToYXmlFragment(schema, content, doc.getXmlFragment(FRAGMENT));
  return toBase64(Y.encodeStateAsUpdate(doc));
}

/** Rejoue un état et des mises à jour dans un `Y.Doc` neuf, comme le cœur ou une réouverture. */
function replay(updates: string[]): Y.Doc {
  const doc = new Y.Doc();
  updates.forEach((u) => Y.applyUpdate(doc, fromBase64(u)));
  return doc;
}

/** Ce qui reste en attente dans un `Y.Doc` (dépendance manquante). */
const waiting = (doc: Y.Doc) => doc.store.pendingStructs !== null || doc.store.pendingDs !== null;

/** Clients des structures d'une mise à jour. */
const clientsOf = (update: string) =>
  new Set(Y.decodeUpdate(fromBase64(update)).structs.map((s) => s.id.client));

let cleanup = () => {};
const teardown: (() => void)[] = [];
afterEach(() => {
  cleanup();
  teardown.splice(0).forEach((undo) => undo());
  vi.restoreAllMocks();
});

/**
 * Une page du moteur de démonstration, amorcée en Yjs depuis `content` comme le fait le cœur (son
 * `saveDoc` refuse comme lui une mise à jour dont il manque une dépendance). Chaque appel de
 * `saveDoc` est relevé : `saved` (gardé), `refused` (`docUpdateIncomplete`), `failed` (autre
 * échec) ; `errors` reçoit les messages d'erreur affichés, `unhandled` les rejets que rien ne
 * rattrape.
 */
async function engine(content: JSONContent) {
  const created = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Bienvenue dans Inkoi', icon: null },
    null,
  );
  await backend.updatePage(created.id, { content });
  const seed = seeded(content);
  await backend.saveDoc(created.id, seed, content);
  const page = await backend.getPage(created.id);
  useWorkspace.setState({ pages: await backend.listPages(), currentId: page.id });
  const saved: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const merged: string[] = [];
  const real = backend.saveDoc;
  vi.spyOn(backend, 'saveDoc').mockImplementation(async function (id, update, json) {
    try {
      const summary = await real.call(backend, id, update, json);
      saved.push(update);
      return summary;
    } catch (error) {
      const refusal = isEngineError(error) && error.code === 'docUpdateIncomplete';
      (refusal ? refused : failed).push(update);
      throw error;
    }
  });
  // Une fusion (page réécrite hors de l'éditeur) n'a pas lieu ici : elle serait vue.
  vi.spyOn(backend, 'mergeDocUpdate').mockImplementation(async (id, update) => {
    merged.push(update);
    throw new BackendError('readOnlyContent', id);
  });
  const errors: string[] = [];
  useToasts.setState({ toasts: [] });
  const unsubscribe = useToasts.subscribe((state, previous) => {
    for (const t of state.toasts)
      if (t.kind === 'error' && !previous.toasts.includes(t)) errors.push(t.message);
  });
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', note);
  teardown.push(unsubscribe, () => process.off('unhandledRejection', note));
  /** Ce que garde le moteur pour la page : l'amorce et chaque mise à jour gardée. */
  const stored = async () => (await backend.getDocState(page.id)).updates;
  /** Un enregistrement nominal : tout ce qui est parti a été gardé, sans message ni rejet. */
  const clean = () => {
    expect(refused).toEqual([]);
    expect(failed).toEqual([]);
    expect(errors).toEqual([]);
    expect(unhandled).toEqual([]);
  };
  return { page, seed, stored, saved, refused, failed, merged, errors, unhandled, clean };
}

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

const headingOf = (json: JSONContent) => json.content?.[0];
const sunsetOn = (node: JSONContent | undefined) =>
  JSON.stringify(node?.content?.[0]?.marks ?? []).includes('"gradient":"sunset"');

/** Pose le dégradé `sunset` sur le titre. */
async function paintHeading(editor: Editor) {
  await act(async () => {
    editor.commands.setTextSelection({ from: 1, to: 1 + 'Titre'.length });
    setTextPaint(editor, 'text', 'sunset');
  });
}

/** Tape `text` à la fin du titre. */
async function typeInHeading(editor: Editor, text: string) {
  await act(async () => {
    const end = 1 + (editor.state.doc.firstChild?.content.size ?? 0);
    editor.chain().insertContentAt(end, text).run();
  });
}

/** Le prochain `saveDoc` répond comme s'il avait gardé la mise à jour, sans la garder. */
function loseNextSave() {
  vi.mocked(backend.saveDoc).mockImplementationOnce(async (id) =>
    useWorkspace.getState().pages.find((p) => p.id === id)!,
  );
}

describe('écritures faites à l’ouverture (#635)', () => {
  it('un dégradé posé sur le titre d’une page qui finit par un trait est là à la réouverture', async () => {
    const { page, stored, saved, clean } = await engine(endsWithRule);
    const first = await mount(page);
    expect(first.editor.state.doc.lastChild?.type.name).toBe('paragraph');
    await paintHeading(first.editor);
    await settle(700);
    await first.close();
    expect(saved.length).toBeGreaterThan(0);
    clean();
    // Ce que garde le moteur s'intègre en entier : rien en attente, le titre a son dégradé.
    const doc = replay(await stored());
    expect(waiting(doc)).toBe(false);
    expect(sunsetOn(headingOf(yDocToJson(doc)))).toBe(true);
    // La page rouverte le montre.
    const again = await mount(page);
    expect(sunsetOn(headingOf(again.editor.getJSON()))).toBe(true);
  });

  it('du texte tapé dans une telle page est là à la réouverture', async () => {
    const { page, stored, clean } = await engine(endsWithRule);
    const first = await mount(page);
    await typeInHeading(first.editor, ' tapé');
    await settle(700);
    await first.close();
    clean();
    const doc = replay(await stored());
    expect(waiting(doc)).toBe(false);
    expect(JSON.stringify(headingOf(yDocToJson(doc)))).toContain('Titre tapé');
    const again = await mount(page);
    expect(JSON.stringify(headingOf(again.editor.getJSON()))).toContain('Titre tapé');
  });

  it('le premier enregistrement ne porte que les écritures de l’éditeur, pas l’état lu', async () => {
    const { page, seed, saved, clean } = await engine(endsWithRule);
    const first = await mount(page);
    await paintHeading(first.editor);
    await settle(700);
    await first.close();
    clean();
    // L'état lu à l'ouverture (`LOADED`) vient d'un autre client, celui du cœur : il n'y est pas.
    const [loaded] = [...clientsOf(seed)];
    const clients = clientsOf(saved[0]);
    expect(clients.size).toBe(1);
    expect(clients.has(loaded)).toBe(false);
  });

  it('une page qui finit par un paragraphe garde aussi sa modification', async () => {
    const { page, stored, clean } = await engine(endsWithParagraph);
    const first = await mount(page);
    await paintHeading(first.editor);
    await settle(700);
    await first.close();
    clean();
    const doc = replay(await stored());
    expect(waiting(doc)).toBe(false);
    expect(sunsetOn(headingOf(yDocToJson(doc)))).toBe(true);
  });

  it('ouvrir puis fermer une page sans la modifier n’enregistre rien', async () => {
    const { page, saved, merged, clean } = await engine(endsWithRule);
    const before = (await backend.getPage(page.id)).updatedAt;
    const first = await mount(page);
    // Le paragraphe ajouté à l'ouverture est dans l'éditeur, pas chez le moteur.
    expect(first.editor.state.doc.lastChild?.type.name).toBe('paragraph');
    await settle(700);
    await first.close();
    await settle(700);
    expect(saved).toEqual([]);
    expect(merged).toEqual([]);
    clean();
    expect((await backend.getPage(page.id)).updatedAt).toBe(before);
  });

  it('après un enregistrement perdu, la modification refusée renvoie tout ce que le moteur n’a pas', async () => {
    const { page, stored, saved, refused, errors, unhandled } = await engine(endsWithParagraph);
    const opened = await mount(page);
    // Le premier enregistrement se perd sans que l'éditeur le sache.
    loseNextSave();
    await paintHeading(opened.editor);
    await settle(700);
    expect(saved).toEqual([]);
    // La suivante en dépend : refusée, puis remplacée par tout ce qui manque au moteur.
    await typeInHeading(opened.editor, ' tapé');
    await settle(1400);
    await opened.close();
    expect(refused).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(errors).toEqual([]);
    expect(unhandled).toEqual([]);
    const doc = replay(await stored());
    expect(waiting(doc)).toBe(false);
    const title = headingOf(yDocToJson(doc));
    expect(sunsetOn(title)).toBe(true);
    expect(JSON.stringify(title)).toContain('tapé');
  });

  it('deux enregistrements perdus dans la même ouverture : chaque frappe est gardée', async () => {
    const { page, stored, saved, refused, errors, unhandled } = await engine(endsWithParagraph);
    const opened = await mount(page);
    loseNextSave();
    await paintHeading(opened.editor);
    await settle(700);
    await typeInHeading(opened.editor, ' un');
    await settle(1400);
    // Le renvoi a abouti : une autre perte dans la même ouverture a droit au sien.
    loseNextSave();
    await typeInHeading(opened.editor, ' deux');
    await settle(700);
    await typeInHeading(opened.editor, ' trois');
    await settle(1400);
    await opened.close();
    expect(refused).toHaveLength(2);
    expect(saved).toHaveLength(2);
    expect(errors).toEqual([]);
    expect(unhandled).toEqual([]);
    const doc = replay(await stored());
    expect(waiting(doc)).toBe(false);
    const title = headingOf(yDocToJson(doc));
    expect(sunsetOn(title)).toBe(true);
    expect(JSON.stringify(title)).toMatch(/un.*deux.*trois/);
    const again = await mount(page);
    expect(JSON.stringify(headingOf(again.editor.getJSON()))).toMatch(/un.*deux.*trois/);
  });

  it('dernier enregistrement en échec, puis fermeture : la modification arrive au moteur', async () => {
    const { page, stored, saved, failed, errors, unhandled } = await engine(endsWithParagraph);
    const opened = await mount(page);
    vi.mocked(backend.saveDoc).mockImplementationOnce(async () => {
      throw new BackendError('database', undefined, 'base occupée');
    });
    await paintHeading(opened.editor);
    await settle(700);
    // L'échec est dit ; la page se ferme avant la nouvelle tentative, qui part avec la fermeture.
    expect(errors).toHaveLength(1);
    expect(saved).toEqual([]);
    await opened.close();
    await settle(50);
    expect(failed).toEqual([]);
    expect(saved).toHaveLength(1);
    expect(unhandled).toEqual([]);
    const doc = replay(await stored());
    expect(waiting(doc)).toBe(false);
    expect(sunsetOn(headingOf(yDocToJson(doc)))).toBe(true);
  });

  it('rouverte plusieurs fois, la page garde chaque modification', async () => {
    const { page, stored, clean } = await engine(endsWithRule);
    for (const word of [' un', ' deux', ' trois']) {
      const opened = await mount(page);
      await act(async () => {
        opened.editor
          .chain()
          .insertContentAt(opened.editor.state.doc.content.size - 1, word)
          .run();
      });
      await settle(700);
      await opened.close();
    }
    clean();
    const doc = replay(await stored());
    expect(waiting(doc)).toBe(false);
    expect(JSON.stringify(yDocToJson(doc))).toMatch(/un.*deux.*trois/);
  });
});
