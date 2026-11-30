// Quitter pendant le déplacement d'une image entre le contenu d'une fiche et sa couverture
// (relecture de la PR 541, cas S21) : vraie vue de la base (ligne en pleine page), vraie fiche,
// moteur de démonstration, écriture du cœur lente simulée **dans le moteur** (un espion posé sur
// `backend` contournerait la règle d'ordre des écritures). Pendant le geste, la vue retient ses
// enregistrements (`holdBase`) : un titre renommé à ce moment-là ne part qu'à la fin du geste.
// `prepareToQuit` doit l'attendre, comme la frappe dans la fiche.
import type { Editor, JSONContent } from '@tiptap/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageCoverAction } from '@/features/editor/imageCover';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { demoBackend } from '@/lib/backend/demo';
import type { Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { DatabaseView } from './DatabaseView';
import type { Row } from './model';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const at = '2026-11-20T08:00:00.000Z';
const text = (value: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const photo = { attachment: PHOTO, alt: 'Quais', caption: 'Au lever du jour', width: 60 };
const body = {
  type: 'doc',
  content: [text('Avant'), { type: 'image', attrs: photo }, text('Après')],
};

let id = '';
let host: HTMLDivElement;
let root: Root | null = null;

/** La base, puis la ligne `r1` en pleine page, telle que l'affiche `PageView`. */
async function mount() {
  const created = await backend.createPage(
    { kind: 'database', parentId: null, title: 'Carnet', icon: null },
    null,
  );
  id = created.id;
  await backend.updatePage(id, {
    content: {
      properties: [{ id: 't', name: 'Note', type: 'title' }],
      rows: [
        { id: 'r1', cells: { t: 'Club photo' }, createdAt: at, updatedAt: at, content: body },
        { id: 'r2', cells: { t: 'Potager' }, createdAt: at, updatedAt: at },
      ],
      views: [{ id: 'v', name: 'Tableau', type: 'table' }],
      activeViewId: 'v',
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: 'r1' });
  const page = (await backend.getPage(id)) as Page;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(<DatabaseView page={page} rowId="r1" />));
  // L'éditeur de la fiche est chargé à la demande, puis son contenu lu.
  for (let i = 0; i < 100 && !editor()?.isInitialized; i++) await settle(20);
  await settle(20);
}

const editor = () =>
  (host?.querySelector('.ProseMirror.row-content') as (HTMLElement & { editor?: Editor }) | null)
    ?.editor ?? null;

const imagePos = () => {
  let pos = -1;
  editor()!.state.doc.descendants((node, at) => {
    if (pos < 0 && node.type.name === 'image' && node.attrs.attachment === PHOTO) pos = at;
    return pos < 0;
  });
  return pos;
};

/** Écriture du cœur retenue jusqu'à `release` : une grosse base, l'écrivain pris ailleurs. */
function slowMove() {
  const control = { release: () => {} };
  const real = demoBackend.moveRowImage.bind(demoBackend);
  vi.spyOn(demoBackend, 'moveRowImage').mockImplementationOnce(
    (...args) =>
      new Promise((resolve, reject) => {
        control.release = () => void real(...args).then(resolve, reject);
      }),
  );
  return control;
}

/** Renomme la ligne par le titre de la pleine page, puis quitte le champ. */
async function setTitle(value: string) {
  const title = host.querySelector<HTMLTextAreaElement>('textarea.page-title')!;
  await act(async () => {
    title.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      title,
      value,
    );
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => title.blur());
}

/** Frappe dans la fiche, comme le fait une commande (le gel n'arrête pas les commandes). */
const typeInFiche = (value: string) =>
  act(async () => {
    editor()?.commands.insertContentAt(editor()!.state.doc.content.size, text(value));
  });

beforeEach(() => {
  useUiStore.setState({ openRow: null, view: 'page' });
  useToasts.setState({ toasts: [] });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  vi.restoreAllMocks();
});

describe('quitter pendant le déplacement d’une image (cas S21)', () => {
  // Juste après la saisie, l'enregistrement de la vue est encore dans la file des sauvegardes
  // retardées ; une seconde après, son délai est écoulé et il attend la fin du geste
  // (`heldUntilWritten`).
  it.each([
    ['tout de suite', 0],
    ['une fois le délai de la vue écoulé', 1000],
  ])(
    'quitté %s : le titre renommé et la frappe pendant le geste sont écrits avant la fin de prepareToQuit',
    async (_when, wait) => {
      const { prepareToQuit } = await import('@/app/beforeQuit');
      await mount();
      const slow = slowMove();
      await act(async () => {
        imageCoverAction(editor()!)!(imagePos());
      });
      await settle(10);
      await setTitle('Titre avant de quitter');
      await typeInFiche('frappe avant de quitter');
      await settle(wait);
      let quitDone = false;
      const quitting = prepareToQuit().then(() => {
        quitDone = true;
      });
      await settle(50);
      // Le geste n'est pas fini : la page ne répond pas encore au cœur.
      expect(quitDone).toBe(false);
      slow.release();
      await quitting;
      // L'application serait fermée ici : lu dans le moteur même.
      const page = await demoBackend.getPage(id);
      const row = (page.content as { rows: Row[] }).rows.find((r) => r.id === 'r1')!;
      expect(row.cells.t).toBe('Titre avant de quitter');
      expect(JSON.stringify(await demoBackend.getRowContent(id, 'r1'))).toContain(
        'frappe avant de quitter',
      );
    },
  );
});
