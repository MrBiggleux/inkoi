// Menu de « [[ » (ADR 0021 §5) avec un moteur qui met du temps à répondre : les pages, connues de
// l'interface, s'affichent tout de suite ; les lignes, lues dans le cœur, s'y ajoutent à
// l'arrivée. Relecture de la PR 508, point 2.
import { Editor } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let searchDelay = 40;

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      rowLabels: vi.fn(async (rows: unknown[]) => rows.map(() => ({ title: 'Sido', icon: '🦊' }))),
      searchRows: vi.fn(async () => {
        await new Promise((done) => setTimeout(done, searchDelay));
        return [{ pageId: 'B', rowId: 'r1', title: 'Sido', icon: '🦊' }];
      }),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { resetRowLabels } from '@/store/rowLabels';
import { useTabs } from '@/store/tabs';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { documentExtensions } from './extensions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ne mesure rien : ProseMirror fait défiler jusqu'à la sélection après Entrée
// (`scrollToSelection`), avec des rectangles vides, comme dans `imageUpload.test.tsx`.
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;

const summary = (id: string, kind: PageSummary['kind'], title: string) =>
  ({
    id,
    kind,
    title,
    icon: null,
    parentId: null,
    position: 1,
    updatedAt: 'jour-1',
  }) as PageSummary;
const pages = [
  summary('B', 'database', 'Lectures'),
  summary('D', 'document', 'Notes'),
  summary('S', 'document', 'Sirius'),
];
const wait = (ms: number) => act(async () => new Promise<void>((done) => setTimeout(done, ms)));

let host: HTMLElement;
let editor: Editor;
let unmount: () => void;

async function mount() {
  editor = new Editor({
    extensions: documentExtensions('D'),
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  });
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<EditorContent editor={editor} />));
  await wait(10);
}

/** Tape `text` comme au clavier : une transaction par caractère, la suggestion suit chacune. */
async function type(text: string) {
  for (const char of text) {
    await act(async () => {
      editor.commands.insertContent(char);
    });
  }
  await wait(0);
}

const press = (key: string) =>
  act(async () => {
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
  });

const options = () =>
  [...document.querySelectorAll<HTMLElement>('.slash-menu [role="option"]')].map((option) => ({
    title: option.querySelector('strong')?.textContent ?? '',
    selected: option.getAttribute('aria-selected') === 'true',
  }));
const inline = () =>
  (editor.getJSON().content?.[0].content ?? []) as {
    type?: string;
    attrs?: Record<string, unknown>;
  }[];

beforeEach(() => {
  // jsdom ne fait pas défiler : le menu garde le choix visible par `scrollIntoView`.
  Element.prototype.scrollIntoView ??= () => {};
  searchDelay = 40;
  resetRowLabels();
  vi.mocked(backend.searchRows).mockClear();
  useWorkspace.setState({ pages, currentId: 'D', currentRowId: null });
  useTabs.setState({ tabs: [{ pageId: 'D' }], closed: [], ready: true });
  useUiStore.setState({ openRow: null, view: 'page' });
});
afterEach(() => {
  unmount?.();
  host?.remove();
  editor?.destroy();
  document.querySelectorAll('.slash-anchor').forEach((el) => el.remove());
});

describe('« [[ » pendant que le cœur cherche les lignes', () => {
  it('montre les pages tout de suite, sans « Aucune page »', async () => {
    await mount();
    await act(async () => {
      editor.commands.focus();
    });
    await type('[[si');
    // Le cœur n'a pas encore répondu.
    expect(document.querySelector('.slash-empty')).toBeNull();
    expect(options().map((o) => o.title)).toEqual(['Sirius', 'Créer « si »']);
    expect(options()[0].selected).toBe(true);
    // Les lignes arrivent, avant « Créer ».
    await wait(80);
    expect(options().map((o) => o.title)).toEqual(['Sirius', 'Sido', 'Créer « si »']);
    // Le cœur choisit les lignes : l'interface en demande autant qu'elle en montre.
    expect(vi.mocked(backend.searchRows)).toHaveBeenLastCalledWith('si', 5);
  });

  it('Entrée choisit la page pendant l’attente, sans saut de ligne', async () => {
    await mount();
    await act(async () => {
      editor.commands.focus();
    });
    await type('[[si');
    await press('Enter');
    await wait(80);
    expect(editor.getJSON().content).toHaveLength(1);
    expect(inline()[0]).toMatchObject({ type: 'pageMention', attrs: { pageId: 'S' } });
    expect(inline()[0].attrs?.rowId ?? null).toBeNull();
  });

  it('la ligne choisie au clavier devient une mention de la ligne', async () => {
    await mount();
    await act(async () => {
      editor.commands.focus();
    });
    await type('[[si');
    await wait(80);
    await press('ArrowDown');
    await press('Enter');
    await wait(20);
    expect(inline()[0]).toMatchObject({
      type: 'pageMention',
      attrs: { pageId: 'B', rowId: 'r1', title: 'Sido' },
    });
  });

  it('le choix fait au clavier pendant l’attente reste le même à l’arrivée des lignes', async () => {
    await mount();
    await act(async () => {
      editor.commands.focus();
    });
    await type('[[si');
    await press('ArrowDown');
    expect(options().find((o) => o.selected)?.title).toBe('Créer « si »');
    await wait(80);
    expect(options().map((o) => o.title)).toContain('Sido');
    expect(options().find((o) => o.selected)?.title).toBe('Créer « si »');
  });
});
