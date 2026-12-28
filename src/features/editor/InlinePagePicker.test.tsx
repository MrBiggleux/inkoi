// Choix d'une page dans un bloc (citation, graphique de base) et pages citables (#21).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { mountEditor, press, type, unmountEditors } from '@/test/editorHost';
import { InlinePagePicker } from './InlinePagePicker';

const page = (id: string, day: number, kind = 'document') =>
  ({ id, kind, title: id, icon: null, updatedAt: `2026-12-0${day}T08:00:00.000Z` }) as PageSummary;
const names = () =>
  [...document.querySelectorAll('.block-ref-choice-text')].map((e) => e.textContent);

let unmount = () => {};
afterEach(() => {
  unmount();
  unmount = () => {};
  unmountEditors();
  useLibrary.setState({ metas: new Map() });
});

describe('choix d’une page', () => {
  const render = async (accept: (p: PageSummary) => boolean, onPick = vi.fn()) => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    unmount = () => {
      act(() => root.unmount());
      host.remove();
    };
    await act(async () =>
      root.render(
        <InlinePagePicker accept={accept} label="" none="" onPick={onPick} onCancel={() => {}} />,
      ),
    );
    return onPick;
  };

  it('propose les pages acceptées, les plus récentes d’abord ; Entrée prend la première', async () => {
    useWorkspace.setState({
      pages: [page('Ancienne', 1), page('Base', 4, 'database'), page('Récente', 3)],
    });
    const onPick = await render((p) => p.kind === 'document');
    expect(names()).toEqual(['Récente', 'Ancienne']);
    await press('Enter');
    expect(onPick).toHaveBeenCalledExactlyOnceWith('Récente');
  });

  it('cherche sans tenir compte des accents', async () => {
    useWorkspace.setState({ pages: [page('Été', 1), page('Hiver', 2)] });
    const onPick = await render(() => true);
    await type(document.activeElement, 'ete');
    expect(names()).toEqual(['Été']);
    await press('Enter');
    expect(onPick).toHaveBeenCalledWith('Été');
  });
});

it('citation : ni la page en cours, ni une entrée de journal verrouillé, ni une base', async () => {
  useWorkspace.setState({
    pages: [page('Ici', 1), page('Journal', 2), page('Base', 3, 'database'), page('Notes', 4)],
  });
  useLibrary.setState({
    metas: new Map([['Journal', { appearance: { journal: { locked: true } } } as PageMeta]]),
  });
  await mountEditor([{ type: 'blockRef', attrs: { mode: 'quote' } }], { pageId: 'Ici' });
  expect(names()).toEqual(['Notes']);
});
