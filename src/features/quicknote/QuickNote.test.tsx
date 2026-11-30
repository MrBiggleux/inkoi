// Note rapide (#298) et pièces jointes (M2.2) : les enregistrements du brouillon sont dits au
// cœur dès que la fenêtre s'ouvre et à chaque changement de leur liste, sinon ils paraîtraient
// orphelins dans Réglages › Données.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { backend } from '@/lib/backend';
import { useLanguageStore } from '@/store/language';
import { DRAFT_FILES_KEY, DRAFT_KEY } from './draftFiles';
import { QuickNote } from './QuickNote';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => localStorage.removeItem(DRAFT_KEY));

describe('note rapide', () => {
  it('dit au cœur les enregistrements de son brouillon', async () => {
    useLanguageStore.setState({ language: 'fr' });
    await backend.setSetting(DRAFT_FILES_KEY, []);
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        title: '',
        text: 'Idée',
        target: null,
        audio: [{ id: 'memo.webm', name: 'memo.webm', mime: 'audio/webm', size: 1 }],
      }),
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<QuickNote onClose={() => {}} onSaved={() => {}} />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(await backend.getSetting(DRAFT_FILES_KEY)).toEqual(['memo.webm']);
    act(() => root.unmount());
    host.remove();
  });
});
