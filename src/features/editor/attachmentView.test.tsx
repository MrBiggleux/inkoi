// Pièce jointe : dispositions (menu du bloc, onglet Format), aperçu en fenêtre, note vocale, encart,
// lecture seule, lecture des fichiers à l'écran seulement, et appareil resté sur une version d'avant.
import { Editor, type AnyExtension, type JSONContent } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { NodeSelection } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

vi.mock('@/lib/pdfThumbnail', () => ({
  knownPdfThumbnail: () => null,
  pdfThumbnail: vi.fn(async () => 'data:image/jpeg;base64,AA=='),
}));

import { useMenu, type MenuEntry } from '@/bestiaire/contextMenu';
import { docBlocks } from '@/features/export/prosemirror';
import { FormatPanel } from '@/features/panels/FormatPanel';
import { attachmentLayoutOf } from '@/lib/attachmentLayout';
import { backend } from '@/lib/backend';
import { pdfThumbnail } from '@/lib/pdfThumbnail';
import { activateEditor } from './activeEditor';
import { setAttachmentLayout } from './attachmentLayout';
import { FRAGMENT, yDocToJson } from './collab';
import { documentExtensions } from './extensions';
import { AttachmentBlock } from './media';

const p = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const file = (name: string, mime: string, attrs: object = {}): JSONContent => ({
  type: 'attachment',
  attrs: { id: `0000.${name.split('.').pop()}`, name, mime, size: 1234, ...attrs },
});
const pdf = (attrs?: object) => file('plan.pdf', 'application/pdf', attrs);
const zip = (attrs?: object) => file('photos.zip', 'application/zip', attrs);
const sound = (attrs?: object) => file('note.webm', 'audio/webm', attrs);
const csv = (attrs?: object) => file('budget.csv', 'text/csv', attrs);

const cleanups: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom ne calcule aucune géométrie : ProseMirror en demande pour montrer la sélection.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  vi.spyOn(backend, 'attachmentUrl').mockImplementation(async (id) => `blob:${id}`);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('mois;prévu')),
  );
  vi.mocked(pdfThumbnail).mockClear();
});
afterEach(() => {
  act(() => useMenu.getState().hide());
  cleanups.splice(0).forEach((fn) => fn());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(content: JSONContent, panel = false) {
  const editor = new Editor({ extensions: documentExtensions('page', false), content });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const release = activateEditor(editor);
  cleanups.push(() => {
    act(() => root.unmount());
    release();
    editor.destroy();
    host.remove();
  });
  await act(async () =>
    root.render(
      <>
        <EditorContent editor={editor} />
        {panel && <FormatPanel />}
      </>,
    ),
  );
  await settle();
  return { editor, host };
}
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 30)));
const click = async (element: Element | null) => {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
};
const press = async (key: string) => {
  await act(
    async () =>
      void (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      ),
  );
  await settle();
};
const dialog = () => document.querySelector('[role=dialog].attachment-preview');
const layoutClass = (host: HTMLElement) =>
  /layout-(\w+)/.exec(host.querySelector('.attachment')!.className)![1];
const menu = async (host: HTMLElement) => {
  await click(host.querySelector('.attachment-menu'));
  return (useMenu.getState().menu?.items ?? []).filter(Boolean) as (MenuEntry | string)[];
};
const labels = (items: (MenuEntry | string)[]) =>
  items.map((item) => (typeof item === 'string' ? item : item.label));
const entry = (items: (MenuEntry | string)[], label: string) =>
  items.find((item): item is MenuEntry => typeof item === 'object' && item.label === label)!;

describe('pièce jointe : dispositions', () => {
  it('le menu change l’attribut, sans remplacer le bloc ni sa sélection ; Annuler le rend', async () => {
    const { editor, host } = await mount(doc(p('Avant'), pdf(), p('Après')));
    expect(layoutClass(host)).toBe('player');
    act(() => void editor.commands.setNodeSelection(7));
    const items = await menu(host);
    expect(labels(items)).toEqual([
      'Aperçu',
      'Ouvrir',
      'Enregistrer sous…',
      '#Disposition',
      'Ligne',
      'Carte',
      'Lecteur',
    ]);
    await act(async () => entry(items, 'Carte').onClick!());
    expect(layoutClass(host)).toBe('card');
    expect(editor.state.doc.nodeAt(7)!.attrs.layout).toBe('card');
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    await act(async () => void editor.commands.undo());
    expect(layoutClass(host)).toBe('player');
  });

  it('un fichier sans lecteur n’offre pas « Lecteur » ni d’aperçu ; ses actions restent', async () => {
    const { host } = await mount(doc(zip()));
    expect(layoutClass(host)).toBe('row');
    expect(labels(await menu(host))).toEqual([
      'Ouvrir',
      'Enregistrer sous…',
      '#Disposition',
      'Ligne',
      'Carte',
    ]);
    await click(host.querySelector('.attachment-icon'));
    expect(dialog()).toBeNull();
  });

  it('onglet Format : mêmes dispositions que le menu, rien en lecture seule', async () => {
    const { editor, host } = await mount(doc(pdf(), p('Après')), true);
    await act(async () => void editor.commands.setNodeSelection(0));
    const tools = () =>
      [...host.querySelectorAll<HTMLElement>('.format-tool.with-text')].filter((b) =>
        ['Ligne', 'Carte', 'Lecteur'].includes(b.textContent!),
      );
    expect(tools().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
    await click(tools()[0]);
    expect(layoutClass(host)).toBe('row');
    await act(async () => editor.setEditable(false));
    expect(tools()).toEqual([]);
  });

  it('dans un encart : toujours une liste, sans disposition, avec l’aperçu', async () => {
    const { host } = await mount(
      doc({ type: 'fileBox', content: [csv({ layout: 'card' }), zip()] }, p('Après')),
    );
    expect(host.querySelectorAll('.file-box-item')).toHaveLength(2);
    expect(host.querySelector('.attachment, .attachment-menu')).toBeNull();
    await click(host.querySelector('.file-box-name'));
    expect(dialog()?.textContent).toContain('mois;prévu');
  });

  it('les exports ne dépendent pas de la disposition', () => {
    const exported = (layout: string | null) => docBlocks(doc(pdf({ layout }), csv({ layout })));
    expect(exported('card')).toEqual(exported(null));
    expect(exported('row')).toEqual(exported(null));
  });
});

describe('pièce jointe : aperçu en fenêtre', () => {
  it('clic sur la ligne, puis Échap : la fenêtre se ferme et le focus revient au bloc', async () => {
    const { host } = await mount(doc(csv(), p('Après')));
    const name = host.querySelector<HTMLElement>('button.attachment-name')!;
    act(() => name.focus());
    await click(host.querySelector('.attachment-icon'));
    expect(dialog()?.textContent).toContain('budget.csv');
    expect(dialog()?.textContent).toContain('mois;prévu');
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    await press('Escape');
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(document.activeElement).toBe(name);
  });

  it('au clavier : Tab mène au nom du bloc sélectionné, Entrée n’ajoute pas de ligne', async () => {
    const { editor, host } = await mount(doc(pdf({ layout: 'card' }), p('Après')));
    await act(async () => void editor.chain().setNodeSelection(0).focus().run());
    await settle();
    act(() => editor.view.dom.focus());
    await press('Tab');
    const name = host.querySelector<HTMLElement>('button.attachment-name')!;
    expect(document.activeElement).toBe(name);
    await press('Enter');
    expect(editor.state.doc.childCount).toBe(2);
    // jsdom ne transforme pas Entrée en clic sur un bouton ; le navigateur, si.
    await click(name);
    expect(dialog()?.querySelector('iframe')?.getAttribute('src')).toBe('blob:0000.pdf');
  });

  it('lecture seule : la disposition s’affiche, l’aperçu s’ouvre, pas de choix de disposition', async () => {
    const { editor, host } = await mount(doc(csv({ layout: 'card' }), p('Après')));
    await act(async () => editor.setEditable(false));
    expect(layoutClass(host)).toBe('card');
    expect(labels(await menu(host))).toEqual(['Aperçu', 'Ouvrir', 'Enregistrer sous…']);
    expect(setAttachmentLayout(editor, 0, 'row')).toBe(false);
    act(() => useMenu.getState().hide());
    act(() => (document.activeElement as HTMLElement).blur());
    await click(host.querySelector('.attachment-icon'));
    expect(dialog()).toBeTruthy();
    await press('Escape');
    await vi.waitFor(() => expect(dialog()).toBeNull());
    // L'éditeur ne prend pas le focus : il va au nom du fichier, pas à la page.
    expect(document.activeElement).toBe(host.querySelector('button.attachment-name'));
  });

  it.each([true, false])(
    'bloc disparu pendant l’aperçu (modifiable : %s) : focus au document',
    async (editable) => {
      const { editor, host } = await mount(doc(csv({ layout: 'card' }), p('Après')));
      await act(async () => editor.setEditable(editable));
      const name = host.querySelector<HTMLElement>('button.attachment-name')!;
      act(() => name.focus());
      await click(name);
      expect(dialog()).toBeTruthy();
      await act(async () => editor.view.dispatch(editor.state.tr.delete(0, 1)));
      await settle();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(editor.view.dom);
    },
  );
});

describe('pièce jointe : note vocale', () => {
  it.each([
    ['row', false],
    ['card', false],
    ['player', true],
    [null, true],
  ])(
    'disposition %s : « Transcrire » et l’état de la transcription sont là',
    async (layout, plays) => {
      const { host } = await mount(doc(sound({ layout }), p('Après')));
      const block = host.querySelector('.attachment')!;
      expect(block.textContent).toContain('Transcrire');
      expect(block.querySelector('.auto-transcribe-slot [role=status]')).toBeTruthy();
      expect(!!block.querySelector('.audio-player:not([hidden])')).toBe(plays);
      if (plays) return;
      await click(block.querySelector('button.attachment-name'));
      expect(dialog()?.querySelector('audio')).toBeTruthy();
    },
  );
});

describe('pièce jointe : son joué depuis sa transcription', () => {
  const transcript = {
    type: 'transcript',
    attrs: {
      attachmentId: '0000.webm',
      segments: [
        { start: 0, end: 2000, text: 'Bonjour' },
        { start: 2000, end: 4000, text: 'à tous' },
      ],
    },
  };
  /** À comparer par `toBe` : `toEqual` tient deux `<audio>` semblables pour le même. */
  const played: HTMLAudioElement[] = [];
  beforeEach(() => {
    played.length = 0;
    const proto = HTMLMediaElement.prototype;
    vi.spyOn(proto, 'pause').mockImplementation(() => undefined);
    vi.spyOn(proto, 'play').mockImplementation(async function (this: HTMLMediaElement) {
      played.push(this as HTMLAudioElement);
      this.dispatchEvent(new Event('play'));
    });
  });
  const line = (host: HTMLElement, nth: number) =>
    host.querySelectorAll<HTMLElement>('.transcript-lines button')[nth];
  /** Le son se charge, puis avance jusqu'à `time` : ce que fait le navigateur. */
  const plays = (audio: HTMLAudioElement, time?: number) =>
    act(async () => {
      if (time !== undefined) audio.currentTime = time;
      audio.dispatchEvent(new Event('timeupdate'));
    });
  const loads = (audio: HTMLAudioElement) => {
    let at = 0;
    Object.defineProperties(audio, {
      duration: { value: 4, configurable: true },
      currentTime: { get: () => at, set: (v: number) => (at = v), configurable: true },
    });
    return act(async () => void audio.dispatchEvent(new Event('loadedmetadata')));
  };

  it.each(['row', 'card', 'player'])(
    'disposition %s : la phrase se lit et se surligne',
    async (layout) => {
      const { host } = await mount(doc(sound({ layout }), transcript, p('Après')));
      const audio = host.querySelector('audio')!;
      const hidden = () => !!audio.closest('[hidden]');
      expect(hidden()).toBe(layout !== 'player');
      expect(audio.preload).toBe(layout === 'player' ? 'metadata' : 'none');
      await click(line(host, 1));
      expect(played).toHaveLength(1);
      expect(played[0]).toBe(audio);
      // Le lecteur paraît : de quoi arrêter le son.
      expect(hidden()).toBe(false);
      await loads(audio);
      expect(audio.currentTime).toBe(2);
      await plays(audio);
      expect(line(host, 1).className).toBe('active');
    },
  );

  it('le surlignage suit après un changement de disposition, dans les deux sens', async () => {
    const { editor, host } = await mount(doc(sound(), transcript, p('Après')));
    for (const layout of ['card', 'player', 'row'] as const) {
      await act(async () => void setAttachmentLayout(editor, 0, layout));
      const audio = host.querySelector('audio')!;
      await loads(audio);
      await plays(audio, 0.5);
      expect(line(host, 0).className).toBe('active');
      await plays(audio, 3);
      expect(line(host, 1).className).toBe('active');
    }
  });

  // Les deux ordres : les lecteurs ne s'enregistrent pas forcément dans l'ordre de la page.
  it.each([
    ['en ligne puis en lecteur', ['row', 'player']],
    ['en lecteur puis en ligne', ['player', 'row']],
  ])(
    'même son %s : le lecteur visible joue, la copie en ligne reste masquée',
    async (_, layouts) => {
      const copies = layouts.map((layout) => sound({ layout }));
      const { host } = await mount(doc(...copies, transcript, p('Après')));
      const quiet = host.querySelector<HTMLAudioElement>('.layout-row audio')!;
      const visible = host.querySelector<HTMLAudioElement>('.layout-player audio')!;
      await click(line(host, 1));
      expect(played).toHaveLength(1);
      expect(played[0]).toBe(visible);
      expect(quiet.paused).toBe(true);
      expect(quiet.closest('[hidden]')).toBeTruthy();
      await loads(visible);
      await plays(visible);
      expect(line(host, 1).className).toBe('active');
      // La copie, jouée ensuite, est suivie elle aussi.
      await loads(quiet);
      await plays(quiet, 0.5);
      expect(line(host, 0).className).toBe('active');
    },
  );

  it.each([0, 1])(
    'même son dans deux blocs : le bloc %i, qui joue déjà, est repris',
    async (nth) => {
      const { host } = await mount(doc(sound(), sound(), transcript, p('Après')));
      const playing = host.querySelectorAll('audio')[nth];
      Object.defineProperty(playing, 'paused', { value: false });
      await click(line(host, 1));
      expect(played).toHaveLength(1);
      expect(played[0]).toBe(playing);
    },
  );
});

describe('pièce jointe : fichiers lus à l’écran seulement', () => {
  it('cinquante PDF : aucun lu avant d’arriver à l’écran, en carte comme en lecteur', async () => {
    let show: (element: Element) => void = () => undefined;
    const watched = new Set<Element>();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(onChange: (entries: object[]) => void) {
          show = (target) => onChange([{ target, isIntersecting: true }]);
        }
        observe = (element: Element) => void watched.add(element);
        unobserve = (element: Element) => void watched.delete(element);
      },
    );
    const fifty = Array.from({ length: 50 }, (_, i) =>
      pdf({ id: `${i}.pdf`, layout: i % 2 ? 'card' : null }),
    );
    const { host } = await mount(doc(...fifty, p('Après')));
    expect(watched.size).toBe(50);
    expect(pdfThumbnail).not.toHaveBeenCalled();
    expect(host.querySelectorAll('iframe')).toHaveLength(0);
    await act(async () => show(host.querySelector('.attachment-thumb')!));
    await act(async () => show(host.querySelector('.attachment-pdf')!));
    await settle();
    expect(pdfThumbnail).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll('.attachment-thumb img')).toHaveLength(1);
    expect(host.querySelectorAll('iframe')).toHaveLength(1);
  });
});

describe('pièce jointe : appareil resté sur une version d’avant (Yjs)', () => {
  /** Nœud `attachment` tel qu'il était avant les dispositions : sans `layout`. */
  const Before = AttachmentBlock.extend({
    addAttributes() {
      const { layout: _, ...before } = (this.parent?.() ?? {}) as Record<string, unknown>;
      return before;
    },
  });
  const current = () => documentExtensions('page', true);
  const before = () => current().map((e) => (e.name === 'attachment' ? Before : e));
  const on = (ydoc: Y.Doc, extensions: AnyExtension[], errors: string[] = []) => {
    const editor = new Editor({
      extensions: [...extensions, Collaboration.configure({ document: ydoc, field: FRAGMENT })],
      enableContentCheck: true,
      onContentError: ({ error }) => errors.push(error.message),
    });
    cleanups.push(() => editor.destroy());
    return editor;
  };
  const first = (json: unknown) =>
    (json as JSONContent).content!.find((node) => node.type === 'attachment')!.attrs!;

  function received() {
    const recent = new Y.Doc();
    const up = on(recent, current());
    up.commands.setContent(doc(p('Avant'), pdf(), p('Après')));
    setAttachmentLayout(up, 7, 'card');
    const old = new Y.Doc();
    Y.applyUpdate(old, Y.encodeStateAsUpdate(recent));
    const errors: string[] = [];
    let written = 0;
    old.on('update', () => written++);
    const stale = on(old, before(), errors);
    return { old, stale, errors, written: () => written };
  }

  it('il ouvre la page sans erreur ni écriture, et taper à côté garde la disposition', () => {
    const { old, stale, errors, written } = received();
    expect(errors).toEqual([]);
    expect(written()).toBe(0);
    expect(first(stale.getJSON())).toMatchObject({ id: '0000.pdf', name: 'plan.pdf' });
    stale.commands.insertContentAt(3, 'x');
    expect(first(yDocToJson(old)).layout).toBe('card');
  });

  it('s’il insère un bloc juste avant, la disposition se perd, jamais le fichier', () => {
    const { old, stale } = received();
    stale.chain().setTextSelection(6).splitBlock().run();
    const kept = first(yDocToJson(old));
    expect(kept).toMatchObject({ id: '0000.pdf', name: 'plan.pdf', size: 1234 });
    expect(kept.layout ?? null).toBeNull();
    expect(attachmentLayoutOf(kept)).toBe('player');
  });
});
