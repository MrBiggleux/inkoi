// Corriger une transcription : vrai éditeur, moteur de démonstration.
import type { Editor } from '@tiptap/core';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageView } from '@/app/PageView';
import { pageEditor } from '@/features/editor/activeEditor';
import { freezePage } from '@/features/editor/editorFreeze';
import { paragraph, settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { flushPendingSaves } from '@/lib/hooks';
import { useAi } from '@/store/ai';
import { useWorkspace } from '@/store/workspace';

let id = '';
let main: HTMLElement;
let close = () => {};

beforeEach(async () => {
  id = (
    await backend.createPage({ kind: 'document', parentId: null, title: 'Note', icon: null }, null)
  ).id;
  const segments = ['Bonjour Camile', 'Merci.', 'À lundi'].map((text, i) => ({
    start: i * 1000,
    end: i * 1000 + 900,
    text,
  }));
  const attachmentId = await backend.saveAttachment(
    new Blob(['son'], { type: 'audio/webm' }),
    's.webm',
  );
  const transcript = { type: 'transcript', attrs: { attachmentId, language: 'fr', segments } };
  await backend.updatePage(id, {
    content: {
      type: 'doc',
      content: [
        transcript,
        paragraph('Suite'),
        { type: 'attachment', attrs: { id: attachmentId, name: 's.webm', mime: 'audio/webm' } },
      ],
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: null });
  main = document.body.appendChild(document.createElement('main'));
  main.className = 'main';
  const root = createRoot(main);
  close = () => {
    act(() => root.unmount());
    main.remove();
    close = () => {};
  };
  await act(async () => root.render(<PageView />));
  for (let i = 0; i < 100 && !pageEditor()?.isInitialized; i++) await settle(20);
  await settle(750);
  await act(async () => toggle().click());
});
afterEach(() => {
  close();
  vi.restoreAllMocks();
});

const toggle = () =>
  [...main.querySelectorAll<HTMLButtonElement>('.transcript-head button')].find((b) =>
    /Corriger|Terminer/.test(b.textContent ?? ''),
  )!;
const fields = () => [...main.querySelectorAll<HTMLTextAreaElement>('.transcript-field textarea')];
const type = (i: number, text: string) =>
  act(async () => {
    const field = fields()[i];
    field.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const times = () => [...main.querySelectorAll<HTMLButtonElement>('.transcript-lines button')];
/** Appui complet à la souris : le focus part si l'appui n'est pas retenu, comme dans un navigateur. */
const press = (button: HTMLElement) =>
  act(async () => {
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    if (button.dispatchEvent(down)) button.focus();
    button.click();
  });
const key = (name: string, init: KeyboardEventInit = {}) =>
  act(
    async () =>
      void document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }),
      ),
  );
const phrases = (content: unknown) =>
  (
    content as { content: { type: string; attrs: { segments: { text: string }[] } }[] }
  ).content[0].attrs.segments.map((s) => s.text);
const shown = () => phrases((pageEditor() as Editor).getJSON());
const stored = async () => phrases((await backend.getPage(id)).content);

it('un mot corrigé s’enregistre en passant à la phrase suivante, et un Annuler le rend', async () => {
  await type(0, 'Bonjour Camille');
  await key('Enter');
  expect(document.activeElement).toBe(fields()[1]);
  expect(shown()).toEqual(['Bonjour Camille', 'Merci.', 'À lundi']);
  await settle(750);
  expect((await stored())[0]).toBe('Bonjour Camille');
  await act(async () => void (pageEditor() as Editor).commands.undo());
  expect(shown()[0]).toBe('Bonjour Camile');
});

it('Échap abandonne la correction en cours, même vidée, et rend le focus au bouton', async () => {
  for (const text of ['Autre chose', '']) {
    await type(1, text);
    await key('Escape');
    expect(shown()).toEqual(['Bonjour Camile', 'Merci.', 'À lundi']);
    expect(fields()).toHaveLength(0);
    expect(document.activeElement).toBe(toggle());
    await act(async () => toggle().click());
  }
});

it('une phrase vidée n’est retirée qu’en terminant : la réécouter ne retire rien', async () => {
  const played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  await type(1, '');
  // Clic complet : un navigateur ne retire le focus qu'à un bouton qui laisse faire l'appui.
  await press(times()[1]);
  expect(played).toHaveBeenCalled();
  expect(fields()).toHaveLength(3);
  expect(shown()).toHaveLength(3);
  expect(document.activeElement).toBe(fields()[1]);
  await act(async () => fields()[1].blur());
  expect(shown()).toHaveLength(3);
  await act(async () => toggle().click());
  expect(shown()).toEqual(['Bonjour Camile', 'À lundi']);
  expect(document.activeElement).toBe(toggle());
});

it('la dernière phrase ne se retire pas', async () => {
  for (let i = 0; i < 3; i++) await type(i, '');
  await act(async () => toggle().click());
  expect(shown()).toEqual(['À lundi']);
});

it('Échap ferme la correction où que soit le focus dans le bloc', async () => {
  for (const at of [times()[1], toggle()]) {
    if (!fields().length) await act(async () => toggle().click());
    act(() => (at.isConnected ? at : times()[1]).focus());
    await key('Escape');
    expect(fields()).toHaveLength(0);
    expect(document.activeElement).toBe(toggle());
  }
});

it('Maj + Entrée remonte ; Entrée qui valide un accent ne change pas de phrase', async () => {
  act(() => fields()[1].focus());
  await key('Enter', { shiftKey: true });
  expect(document.activeElement).toBe(fields()[0]);
  // WebKit : la touche arrive après la composition, `keyCode` à 229 pour seul indice.
  await key('Enter', { keyCode: 229 } as KeyboardEventInit);
  expect(document.activeElement).toBe(fields()[0]);
});

it('phrase retirée ailleurs pendant la saisie : le texte va à la bonne phrase', async () => {
  await type(1, 'Merci bien.');
  await act(async () => {
    const editor = pageEditor() as Editor;
    const node = editor.state.doc.firstChild!;
    const segments = (node.attrs.segments as unknown[]).slice(1);
    editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, { ...node.attrs, segments }));
  });
  await key('Enter');
  expect(shown()).toEqual(['Merci bien.', 'À lundi']);
});

it('page en lecture seule : ni champ ni écriture, la correction en cours part ensuite', async () => {
  const editor = pageEditor() as Editor;
  await type(0, 'Bonjour Camille');
  const before = editor.state.doc;
  act(() => void editor.setEditable(false));
  expect(fields().every((field) => field.readOnly)).toBe(true);
  expect(main.textContent).toContain('lecture seule');
  await act(async () => fields()[0].blur());
  // L'IA qui écrit dans la page jette sa réponse si le document change.
  expect(editor.state.doc.eq(before)).toBe(true);
  expect(fields()[0].value).toBe('Bonjour Camille');
  act(() => void editor.setEditable(true));
  await settle(0);
  expect(shown()[0]).toBe('Bonjour Camille');
});

it('lecture seule, Échap : la correction gardée reste, et s’enregistre comme annoncé', async () => {
  const editor = pageEditor() as Editor;
  await type(0, 'Bonjour Camille');
  act(() => void editor.setEditable(false));
  act(() => times()[1].focus());
  await key('Escape');
  expect(fields()).toHaveLength(3);
  expect(document.activeElement).toBe(times()[1]);
  act(() => void editor.setEditable(true));
  await settle(0);
  expect(shown()[0]).toBe('Bonjour Camille');
});

it('lecture seule, rien en attente : Échap ferme, et le focus reste dans le bloc', async () => {
  const editor = pageEditor() as Editor;
  // Depuis un champ, Échap abandonne la correction de ce champ : plus rien n'attend.
  await type(0, 'Bonjour Camille');
  act(() => void editor.setEditable(false));
  await key('Escape');
  expect(fields()).toHaveLength(0);
  expect(main.querySelector('.transcript-block')!.contains(document.activeElement)).toBe(true);
  act(() => void editor.setEditable(true));
  await settle(0);
  expect(shown()[0]).toBe('Bonjour Camile');
});

it('gel bref de la page : la correction y entre, aucun avis de lecture seule', async () => {
  let frozen!: ReturnType<typeof freezePage>;
  act(() => void (frozen = freezePage(id)));
  expect(fields()[0].readOnly).toBe(true);
  expect(main.textContent).not.toContain('lecture seule');
  act(() => frozen.thaw());
  await settle(0);
});

it('toutes les phrases vidées, puis sortie du bloc : les champs restent, la dernière est rendue', async () => {
  for (let i = 0; i < 3; i++) await type(i, '');
  await act(async () => {
    fields()[2].blur();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  });
  expect(shown()).toEqual(['À lundi']);
  expect(fields().map((field) => field.value)).toEqual(['', '', 'À lundi']);
  await type(0, 'Bonjour');
  await act(async () => toggle().click());
  expect(shown()).toEqual(['Bonjour', 'À lundi']);
});

it('« Mettre en forme » part du document : absent tant que l’on corrige', async () => {
  act(() => useAi.setState({ config: { provider: 'openai' } as never }));
  const format = () => main.textContent!.includes('Mettre en forme');
  expect(format()).toBe(false);
  await act(async () => toggle().click());
  expect(format()).toBe(true);
  act(() => useAi.setState({ config: undefined }));
});

it('écrite sans quitter le champ, après dix secondes sans frappe', async () => {
  vi.useFakeTimers();
  try {
    await type(0, 'Bonjour Camille');
    act(() => void vi.advanceTimersByTime(9_000));
    expect(shown()[0]).toBe('Bonjour Camile');
    act(() => void vi.advanceTimersByTime(1_500));
    expect(shown()[0]).toBe('Bonjour Camille');
  } finally {
    vi.useRealTimers();
  }
  await key('Escape');
  expect(shown()[0]).toBe('Bonjour Camile');
});

it('collage sur plusieurs lignes : le champ garde sa valeur, donc son curseur ; écrit sur une', async () => {
  await type(0, 'Bonjour\nCamille');
  expect(fields()[0].value).toBe('Bonjour\nCamille');
  await key('Enter');
  expect(shown()[0]).toBe('Bonjour Camille');
});

it('phrase vidée puis page quittée sans quitter le champ : elle est retirée', async () => {
  const other = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Ailleurs', icon: null },
    null,
  );
  await type(1, '');
  await act(async () => useWorkspace.getState().open(other.id));
  await settle(50);
  expect(await stored()).toEqual(['Bonjour Camile', 'À lundi']);
});

it('un enregistrement en cours de route ne fait pas disparaître le champ que l’on retape', async () => {
  await type(1, '');
  const field = fields()[1];
  await act(async () => flushPendingSaves());
  // Synchronisation, autre note transcrite… : la phrase n'est pas retirée pour autant.
  expect(shown()).toHaveLength(3);
  expect(fields()[1]).toBe(field);
  await type(1, 'Merci à tous.');
  await key('Enter');
  expect(shown()).toEqual(['Bonjour Camile', 'Merci à tous.', 'À lundi']);
});

it('page quittée pendant la saisie : la correction est enregistrée', async () => {
  const other = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Ailleurs', icon: null },
    null,
  );
  await type(2, 'À mardi');
  await act(async () => useWorkspace.getState().open(other.id));
  await settle(50);
  expect((await stored())[2]).toBe('À mardi');
});
