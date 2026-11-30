// Mention et bloc « page » vers une ligne de base (ADR 0021 §5) : icône et titre de la ligne lus
// dans le cœur sans charger sa base, ouverture de la ligne, ligne supprimée, lien copié puis collé,
// lignes proposées par « [[ ».
import { Editor, generateHTML, generateJSON } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const labels: Record<string, { title: string; icon?: string } | null> = {};

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      rowLabels: vi.fn(async (rows: { pageId: string; rowId: string }[]) =>
        rows.map(({ pageId, rowId }) => labels[`${pageId}/${rowId}`] ?? null),
      ),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { copyRowLink } from '@/app/pageLink';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { resetRowLabels } from '@/store/rowLabels';
import { useTabs } from '@/store/tabs';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { documentExtensions } from './extensions';
import { rowChoices } from './rowChoices';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string, kind: PageSummary['kind'], title: string, icon: string | null) =>
  ({ id, kind, title, icon, parentId: null, position: 1, updatedAt: 'jour-1' }) as PageSummary;
const pages = [summary('B', 'database', 'Lectures', '📚'), summary('D', 'document', 'Notes', null)];

const rowMention = (rowId: string, title = '') => ({
  type: 'pageMention',
  attrs: { pageId: 'B', rowId, title },
});
const doc = (...nodes: unknown[]) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: nodes }],
});
const settle = () => act(async () => new Promise<void>((done) => setTimeout(done, 20)));

let host: HTMLElement;
let editor: Editor;
let unmount: () => void;

async function mount(content: unknown) {
  editor = new Editor({ extensions: documentExtensions('D'), content: content as object });
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<EditorContent editor={editor} />));
  await settle();
}
const chips = () => [...host.querySelectorAll<HTMLElement>('.page-chip')];
const mentions = () =>
  (
    (editor.getJSON().content?.[0].content ?? []) as {
      type?: string;
      attrs?: Record<string, unknown>;
    }[]
  ).filter((node) => node.type === 'pageMention');

beforeEach(() => {
  for (const key of Object.keys(labels)) delete labels[key];
  Object.assign(labels, {
    'B/r1': { title: 'Sido', icon: '🦊' },
    'B/r2': { title: '' },
  });
  resetRowLabels();
  vi.mocked(backend.rowLabels).mockClear();
  useWorkspace.setState({ pages, currentId: 'D', currentRowId: null });
  useTabs.setState({ tabs: [{ pageId: 'D' }], closed: [], ready: true });
  useUiStore.setState({ openRow: null, view: 'page' });
});
afterEach(() => {
  unmount?.();
  host?.remove();
  editor?.destroy();
});

describe('mention d’une ligne de base', () => {
  it('montre l’icône et le titre de la ligne, lus en un seul appel pour tout le document', async () => {
    await mount(
      doc(rowMention('r1'), rowMention('r2'), {
        type: 'pageMention',
        attrs: { pageId: 'B', title: '' },
      }),
    );
    const [first, second, base] = chips();
    expect(first.textContent).toBe('🦊Sido');
    // Sans icône : celle de sa base, comme dans les onglets ; sans titre : « Sans titre ».
    expect(second.textContent).toBe('📚Sans titre');
    expect(base.textContent).toBe('📚Lectures');
    // La bulle dit aussi le geste du nouvel onglet (#518).
    expect(first.title).toBe('Ouvrir « Sido » · Ctrl+clic / Ctrl+Entrée : dans un nouvel onglet');
    expect(backend.rowLabels).toHaveBeenCalledTimes(1);
    const asked = vi.mocked(backend.rowLabels).mock.calls[0][0].map((row) => row.rowId);
    expect(asked.sort()).toEqual(['r1', 'r2']);
    // Le titre de la ligne est gardé dans le document : exports, et mention d'une ligne supprimée.
    expect(mentions().map((m) => m.attrs?.title)).toEqual(['Sido', '', 'Lectures']);
  });

  it('un clic ouvre la ligne sur sa base, Entrée aussi', async () => {
    await mount(doc(rowMention('r1')));
    await act(async () => chips()[0].click());
    expect(useWorkspace.getState().currentId).toBe('B');
    expect(useUiStore.getState().openRow).toEqual({ pageId: 'B', rowId: 'r1' });

    await act(async () => useWorkspace.getState().open('D'));
    expect(useUiStore.getState().openRow).toBeNull();
    await act(async () => {
      chips()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(useUiStore.getState().openRow).toEqual({ pageId: 'B', rowId: 'r1' });
  });

  it('une ligne supprimée laisse une mention lisible, qui ne mène nulle part', async () => {
    await mount(doc(rowMention('partie', 'Ancien titre'), rowMention('inconnue')));
    const [kept, bare] = chips();
    expect(kept.classList.contains('missing')).toBe(true);
    expect(kept.textContent).toBe('Ancien titre');
    expect(kept.title).toBe('Cette ligne a été supprimée');
    expect(bare.textContent).toBe('Ligne supprimée');
    await act(async () => kept.click());
    expect(useWorkspace.getState().currentId).toBe('D');
    expect(useUiStore.getState().openRow).toBeNull();
    // Le titre gardé n'est pas effacé par la disparition de la ligne.
    expect(mentions()[0].attrs?.title).toBe('Ancien titre');
  });

  it('une base supprimée emporte ses lignes : la mention reste lisible', async () => {
    useWorkspace.setState({ pages: pages.filter((p) => p.id !== 'B') });
    await mount(doc(rowMention('r1', 'Sido')));
    expect(chips()[0].classList.contains('missing')).toBe(true);
    expect(chips()[0].textContent).toBe('Sido');
    expect(backend.rowLabels).not.toHaveBeenCalled();
  });

  it('suit la ligne renommée ou supprimée dès que sa base change', async () => {
    await mount(doc(rowMention('r1')));
    expect(chips()[0].textContent).toBe('🦊Sido');
    labels['B/r1'] = { title: 'Sido, relu' };
    await act(async () =>
      useWorkspace.setState({
        pages: pages.map((p) => (p.id === 'B' ? { ...p, updatedAt: 'jour-2' } : p)),
      }),
    );
    await settle();
    expect(chips()[0].textContent).toBe('📚Sido, relu');
    expect(backend.rowLabels).toHaveBeenCalledTimes(2);
    labels['B/r1'] = null;
    await act(async () =>
      useWorkspace.setState({
        pages: pages.map((p) => (p.id === 'B' ? { ...p, updatedAt: 'jour-3' } : p)),
      }),
    );
    await settle();
    expect(chips()[0].classList.contains('missing')).toBe(true);
    expect(chips()[0].textContent).toBe('Sido, relu');
  });
});

describe('nouvel onglet depuis une mention (#518)', () => {
  const pageMention = (pageId: string) => ({ type: 'pageMention', attrs: { pageId, title: '' } });
  const tabs = () =>
    useTabs.getState().tabs.map((tab) => (tab.rowId ? `${tab.pageId}/${tab.rowId}` : tab.pageId));
  const key = (target: Element, init: KeyboardEventInit) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
    });

  it('mention d’une page : Entrée l’ouvre ici, Ctrl / ⌘ + Entrée dans un nouvel onglet', async () => {
    useWorkspace.setState({ pages: [...pages, summary('E', 'document', 'Essai', null)] });
    await mount(doc(pageMention('B'), { type: 'text', text: ' ' }, pageMention('E')));
    await key(chips()[1], { key: 'Enter', ctrlKey: true });
    expect(tabs()).toEqual(['D', 'E']);
    expect(useWorkspace.getState().currentId).toBe('E');
    await act(async () => useWorkspace.getState().open('D'));
    await key(chips()[0], { key: 'Enter' });
    expect(useWorkspace.getState().currentId).toBe('B');
    expect(tabs()).toEqual(['B', 'E']);
  });

  it('mention d’une ligne : Ctrl / ⌘ + clic, la ligne en pleine page dans un nouvel onglet', async () => {
    await mount(doc(rowMention('r1')));
    await act(async () => {
      chips()[0].dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
    });
    expect(tabs()).toEqual(['D', 'B/r1']);
    expect(useWorkspace.getState().currentRowId).toBe('r1');
    expect(useUiStore.getState().openRow).toBeNull();
  });
});

describe('bloc « page » vers une ligne', () => {
  it('affiche la ligne, même réglé en carte, et l’ouvre', async () => {
    await mount({
      type: 'doc',
      content: [
        { type: 'pageLink', attrs: { pageId: 'B', rowId: 'r1', title: '', display: 'card' } },
      ],
    });
    const chip = host.querySelector<HTMLElement>('.page-link-block .page-chip.block')!;
    expect(chip.textContent).toBe('🦊Sido');
    expect(host.querySelector('.page-card')).toBeNull();
    await act(async () => chip.click());
    expect(useUiStore.getState().openRow).toEqual({ pageId: 'B', rowId: 'r1' });
  });
});

describe('lien d’une ligne, copié puis collé', () => {
  const extensions = documentExtensions('D');

  it('la mention porte sa ligne dans le HTML, et la retrouve à la lecture', () => {
    const html = generateHTML(doc(rowMention('r1', 'Sido')) as object, extensions);
    expect(html).toContain('data-page-mention="B"');
    expect(html).toContain('data-row="r1"');
    const [paragraph] = generateJSON(html, extensions).content;
    expect(paragraph.content[0]).toMatchObject({
      type: 'pageMention',
      attrs: { pageId: 'B', rowId: 'r1', title: 'Sido' },
    });
    // Une mention de page, comme avant : aucune ligne.
    const page = generateHTML(
      doc({ type: 'pageMention', attrs: { pageId: 'B', title: 'Lectures' } }) as object,
      extensions,
    );
    expect(page).not.toContain('data-row');
    expect(generateJSON(page, extensions).content[0].content[0].attrs.rowId).toBeNull();
  });

  it('« Copier le lien » pose une mention de la ligne dans le presse-papiers', async () => {
    const written: Record<string, Blob>[] = [];
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(public items: Record<string, Blob>) {
          written.push(items);
        }
      },
    );
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: vi.fn(async () => undefined), writeText: vi.fn(async () => undefined) },
    });
    await copyRowLink('B', 'r"1', 'Sido & Chéri');
    await copyRowLink('B', 'r2', '');
    vi.unstubAllGlobals();
    const html = await written[0]['text/html'].text();
    expect(html).toBe('<span data-page-mention="B" data-row="r&quot;1">Sido &amp; Chéri</span>');
    expect(await written[0]['text/plain'].text()).toBe('Sido & Chéri');
    // Collé dans un document : une mention de la ligne.
    const pasted = generateJSON(html, extensions).content[0].content[0];
    expect(pasted.attrs).toMatchObject({ pageId: 'B', rowId: 'r"1', title: 'Sido & Chéri' });
    // Ligne sans titre : le lien dit « Sans titre ».
    expect(await written[1]['text/plain'].text()).toBe('Sans titre');
  });
});

describe('lignes proposées par « [[ »', () => {
  const hit = (rowId: string, title: string, icon?: string) => ({
    pageId: 'B',
    rowId,
    title,
    ...(icon ? { icon } : {}),
  });

  it('met en forme les lignes choisies par le cœur, sans doublon, cinq au plus', () => {
    // Le cœur a déjà choisi les lignes dont le titre porte ce qui est tapé (`search_rows`).
    const hits = [
      hit('r1', 'Sido', '🦊'),
      hit('r2', ''),
      hit('r1', 'Sido'),
      ...[3, 4, 5, 6, 7, 8].map((n) => hit(`r${n}`, `Sidonie ${n}`)),
    ];
    const choices = rowChoices(hits, pages);
    expect(choices.map((c) => c.title)).toEqual([
      'Sido',
      'Sans titre',
      'Sidonie 3',
      'Sidonie 4',
      'Sidonie 5',
    ]);
    expect(choices[0]).toMatchObject({
      key: 'B/r1',
      pageId: 'B',
      rowId: 'r1',
      rowTitle: 'Sido',
      hint: 'Lectures',
      group: 'Lignes',
    });
    expect(choices[1]).toMatchObject({ rowId: 'r2', rowTitle: '' });
  });
});
