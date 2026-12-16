// Vue « Pièces jointes » (M2.2) : lecture à l'ouverture, filtres, détail et lien qui ouvre la
// page ou la ligne, clavier et focus, journal verrouillé (ni nom ni aperçu), erreur.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      attachmentInventory: vi.fn(),
      setAttachmentsAside: vi.fn(),
      restoreAttachments: vi.fn(async () => 1),
      attachmentUrl: vi.fn(async (id: string) => `blob:${id}`),
    },
  };
});

vi.mock('@/bestiaire/confirm', () => ({ askConfirm: vi.fn(async () => true) }));

import { askConfirm } from '@/bestiaire/confirm';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type { AttachmentInventory, AttachmentUse, PageSummary } from '@/lib/types';
import { useJournalLock } from '@/store/journalLock';
import { useLanguageStore } from '@/store/language';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import AttachmentsDialog from './AttachmentsDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const inventory = vi.mocked(backend.attachmentInventory);
const setAside = vi.mocked(backend.setAttachmentsAside);
const confirm = vi.mocked(askConfirm);

const entry = (id: string, over: Partial<AttachmentUse> = {}): AttachmentUse => ({
  id,
  name: null,
  size: 4_000,
  modified: '2026-11-30T10:00:00Z',
  status: 'cited',
  cited: 1,
  kept: 0,
  citations: [],
  aside: null,
  ...over,
});

const FILES: AttachmentUse[] = [
  entry('photo.png', {
    name: 'Plage',
    citations: [
      {
        place: 'page',
        pageId: 'doc',
        rowId: null,
        title: 'Voyage',
        pageKind: 'document',
        journal: false,
      },
    ],
  }),
  entry('devis.pdf', {
    name: 'Devis cuisine.pdf',
    modified: '2026-11-29T10:00:00Z',
    citations: [
      {
        place: 'row',
        pageId: 'base',
        rowId: 'r1',
        title: 'Cuisine',
        pageKind: 'database',
        journal: false,
      },
    ],
  }),
  entry('ancien.png', {
    modified: '2026-11-28T10:00:00Z',
    status: 'kept',
    cited: 0,
    kept: 2,
    citations: [
      {
        place: 'version',
        pageId: 'doc',
        rowId: null,
        title: 'Voyage',
        pageKind: 'document',
        journal: false,
      },
      {
        place: 'trash',
        pageId: 'gone',
        rowId: null,
        title: 'Brouillon',
        pageKind: 'document',
        journal: false,
      },
    ],
  }),
  entry('perdu.png', { modified: '2026-11-27T10:00:00Z', status: 'orphan', cited: 0 }),
];

const inv = (files: AttachmentUse[]): AttachmentInventory => ({
  files,
  unread: 0,
  unreadable: [],
  foreign: 0,
  orphanAfterDays: 7,
  asideDays: 30,
});

let host: HTMLDivElement;
let unmount: () => void;
const onClose = vi.fn();
const restore: (() => void)[] = [];

/** jsdom ne calcule aucune mise en page : la liste reçoit une hauteur pour se dessiner. */
function layout() {
  for (const key of ['offsetHeight', 'offsetWidth', 'clientHeight'] as const) {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key);
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => 600 });
    restore.push(() => before && Object.defineProperty(HTMLElement.prototype, key, before));
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

async function show(result: AttachmentInventory | Error = inv(FILES)) {
  if (result instanceof Error) inventory.mockRejectedValue(result);
  else inventory.mockResolvedValue(result);
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<AttachmentsDialog onClose={onClose} />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T & HTMLElement>(selector)!;
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const names = () => all('.attachments-item .attachments-name').map((n) => n.textContent);
const text = (el: Element) => el.textContent!.replace(/\u202f|\u00a0/g, ' ');
const click = (el: HTMLElement) => act(async () => el.click());
const key = (el: HTMLElement, name: string) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });

beforeEach(() => {
  useLanguageStore.setState({ language: 'fr' });
  layout();
  useWorkspace.setState({
    pages: [
      { id: 'doc', title: 'Voyage', kind: 'document' },
      { id: 'base', title: 'Travaux', kind: 'database' },
    ] as PageSummary[],
  });
  useJournalLock.setState({ status: { enabled: false, unlocked: false, sealed: 0 } });
});

afterEach(() => {
  unmount();
  host.remove();
  restore.splice(0).forEach((undo) => undo());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  inventory.mockReset();
  setAside.mockReset();
  vi.mocked(backend.restoreAttachments).mockClear();
  confirm.mockReset();
  confirm.mockResolvedValue(true);
  onClose.mockReset();
});

describe('vue des pièces jointes', () => {
  it('lit la base à l’ouverture, puis donne le focus à la recherche', async () => {
    let answer!: (value: AttachmentInventory) => void;
    inventory.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    await act(async () => root.render(<AttachmentsDialog onClose={onClose} />));
    expect(q('.attachments-body [role="status"]').textContent).toBe('Lecture de la base…');
    await act(async () => answer(inv(FILES)));
    expect(q('.attachments-body [role="status"]').textContent).toBe('');
    expect(document.activeElement).toBe(q('.attachments-controls input'));
    expect(text(q('.attachments-summary'))).toBe('4 pièces jointes, 16 ko');
    expect(names()).toEqual(['Plage', 'Devis cuisine.pdf', 'ancien.png', 'perdu.png']);
    expect(all('.attachments-status').map((s) => s.textContent)).toEqual([
      '1 citation',
      '1 citation',
      'Gardée',
      'Orpheline',
    ]);
    // Seul un journal verrouillé fait paraître des inconnues.
    expect(all('.attachments-filters button').map((b) => b.textContent)).toEqual([
      'Toutes · 4',
      'Orphelines · 1',
      'Gardées · 1',
    ]);
  });

  it('filtre les orphelines et les gardées', async () => {
    await show();
    await click(all('.attachments-filters button')[1]);
    expect(names()).toEqual(['perdu.png']);
    await click(all('.attachments-filters button')[2]);
    expect(names()).toEqual(['ancien.png']);
    expect(all('.attachments-filters button')[2].getAttribute('aria-pressed')).toBe('true');
  });

  it('détail : ce qui cite, ce qui garde ; la ligne s’ouvre, la corbeille non', async () => {
    await show();
    const open = vi.spyOn(useWorkspace.getState(), 'open').mockImplementation(() => {});
    useUiStore.setState({ settingsOpen: true });
    await click(all('.attachments-item')[2]);
    const detail = q('.attachments-detail');
    expect(document.activeElement?.textContent).toContain('Toutes les pièces jointes');
    expect(text(detail)).toContain(
      'Aucune page ni aucune ligne ne la cite, seulement une version, la corbeille, un contenu mis de côté ou l’état d’un document sans page (pas encore arrivée, ou supprimée) : elle n’est pas orpheline.',
    );
    const items = all('.attachments-citation');
    expect(items.map((i) => text(i.querySelector('.attachments-meta')!))).toEqual([
      'Version',
      'Corbeille',
    ]);
    // La version d'une page encore là s'ouvre ; la branche à la corbeille, non.
    expect(items.map((i) => !!i.querySelector('button'))).toEqual([true, false]);

    // Retour : le focus revient au fichier ouvert.
    await click(q('.attachments-detail > .btn'));
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement).toBe(all('.attachments-item')[2]);

    await click(all('.attachments-item')[1]);
    const row = q('.attachments-citation');
    expect(text(row)).toContain('Cuisine');
    expect(text(row)).toContain('Ligne de « Travaux »');
    await click(row.querySelector('button')!);
    expect(open).toHaveBeenCalledWith('base', 'r1');
    expect(onClose).toHaveBeenCalled();
    expect(useUiStore.getState().settingsOpen).toBe(false);
  });

  it('se parcourt au clavier : une seule ligne dans l’ordre de tabulation, flèches, Début, Fin', async () => {
    await show();
    const rows = () => all('.attachments-item');
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);
    rows()[0].focus();
    await key(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1]);
    await key(rows()[1], 'End');
    expect(document.activeElement).toBe(rows()[3]);
    await key(rows()[3], 'Home');
    expect(document.activeElement).toBe(rows()[0]);
    await key(rows()[0], 'ArrowUp');
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('journal verrouillé : une note, le filtre des inconnues, ni nom ni aperçu', async () => {
    await show({
      ...inv([]),
      unread: 2,
      files: [
        entry('confidence.m4a', { status: 'unknown', cited: 0 }),
        entry('photo-secrete.jpg', { status: 'unknown', cited: 0 }),
        FILES[0],
      ],
    });
    expect(text(q('.attachments-note'))).toBe(
      'Le journal est verrouillé : 2 éléments scellés n’ont pas été lus. Ce que rien d’autre ne cite est dit inconnu, sans nom ni aperçu.',
    );
    expect(all('.attachments-filters button').map((b) => b.textContent)).toContain('Inconnues · 2');
    const unknown = all('.attachments-item')[1];
    expect(unknown.textContent).toContain('Inconnue');
    expect(unknown.querySelector('img')).toBeNull();
    // Une image citée par une page garde son aperçu.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(all('.attachments-item')[2].querySelector('img')?.getAttribute('src')).toBe(
      'blob:photo.png',
    );
  });

  it('relit tout quand le journal se verrouille', async () => {
    useJournalLock.setState({ status: { enabled: true, unlocked: true, sealed: 1 } });
    await show();
    expect(inventory).toHaveBeenCalledTimes(1);
    inventory.mockResolvedValue({
      ...inv([entry('x.png', { status: 'unknown', cited: 0 })]),
      unread: 1,
    });
    await act(async () =>
      useJournalLock.setState({ status: { enabled: true, unlocked: false, sealed: 1 } }),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(inventory).toHaveBeenCalledTimes(2);
    expect(names()).toEqual(['x.png']);
  });

  it('dit pourquoi la lecture a échoué et la refait', async () => {
    await show(new BackendError('io', undefined, 'dossier illisible'));
    expect(text(q('.attachments-failed'))).toContain('Lecture impossible');
    inventory.mockResolvedValue(inv(FILES));
    await click(q('.attachments-failed button'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(names()).toHaveLength(4);
  });

  it('garde le focus et une ligne tabulable quand la liste défile à la molette', async () => {
    const many = Array.from({ length: 200 }, (_, n) =>
      entry(`f${String(n).padStart(3, '0')}.png`, {
        modified: `2026-11-${String(30 - (n % 28)).padStart(2, '0')}T10:00:00Z`,
      }),
    );
    await show(inv(many));
    const first = all('.attachments-item')[0];
    first.focus();
    await act(async () => first.dispatchEvent(new FocusEvent('focus')));
    const scroller = q('.attachments-scroll');
    await act(async () => {
      scroller.scrollTop = 9000;
      scroller.dispatchEvent(new Event('scroll'));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    // La ligne qui a le focus est toujours dessinée, et c'est elle que Tab trouve.
    expect(document.activeElement).toBe(first);
    expect(first.isConnected).toBe(true);
    expect(all('.attachments-item').filter((r) => r.tabIndex === 0)).toEqual([first]);
  });

  it('pendant la relecture au verrouillage, le focus reste dans la fenêtre, puis va à la recherche', async () => {
    useJournalLock.setState({ status: { enabled: true, unlocked: true, sealed: 1 } });
    await show();
    all('.attachments-item')[1].focus();
    let answer!: (value: AttachmentInventory) => void;
    inventory.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await act(async () =>
      useJournalLock.setState({ status: { enabled: true, unlocked: false, sealed: 1 } }),
    );
    expect(document.activeElement).toBe(q('.attachments-body'));
    await act(async () =>
      answer({ ...inv([entry('x.png', { status: 'unknown', cited: 0 })]), unread: 1 }),
    );
    expect(document.activeElement).toBe(q('.attachments-controls input'));
  });

  it('une inconnue, journal verrouillé : pas d’aperçu dans le détail non plus', async () => {
    await show({
      ...inv([entry('photo-secrete.jpg', { status: 'unknown', cited: 0 })]),
      unread: 1,
    });
    await click(all('.attachments-item')[0]);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(q('.attachments-detail img')).toBeNull();
    expect(text(q('.attachments-detail'))).toContain('peut-être une entrée du journal verrouillé');
  });

  it('une branche à la corbeille ne s’ouvre pas, même si sa page est connue', async () => {
    useWorkspace.setState({
      pages: [
        { id: 'doc', title: 'Voyage', kind: 'document' },
        { id: 'gone', title: 'Brouillon', kind: 'document' },
      ] as PageSummary[],
    });
    await show();
    await click(all('.attachments-item')[2]);
    const trash = all('.attachments-citation')[1];
    expect(text(trash)).toContain('Corbeille');
    expect(trash.querySelector('button')).toBeNull();
  });

  it('récente, brouillon, réglage, sources abîmées et fichiers étrangers sont dits', async () => {
    await show({
      ...inv([
        entry('neuf.png', { status: 'recent', cited: 0 }),
        entry('son.webm', {
          citations: [
            {
              place: 'draft',
              pageId: null,
              rowId: 'quickNote.draftFiles',
              title: 'quickNote.draftFiles',
              pageKind: null,
              journal: false,
            },
            {
              place: 'settings',
              pageId: null,
              rowId: 'ui.themes',
              title: 'ui.themes',
              pageKind: null,
              journal: false,
            },
          ],
          cited: 2,
        }),
      ]),
      unreadable: [
        { place: 'version', pageId: 'doc', title: 'Voyage', reason: 'morceau illisible' },
        // Bibliothèque des décors d'un autre appareil pas encore lue (#665).
        {
          place: 'settings',
          pageId: '',
          title: 'decor.library',
          reason: 'bibliothèque des décors de 1 appareil(s) pas encore lue',
        },
      ],
      foreign: 2,
    });
    expect(all('.attachments-filters button').map((b) => b.textContent)).toContain('Récentes · 1');
    expect(all('.attachments-status')[0].textContent).toBe('Récente');
    const notes = text(q('.attachments-body'));
    expect(notes).toContain('2 sources abîmées n’ont pas pu être lues');
    expect(notes).toContain('Version « Voyage »');
    expect(notes).toContain('Bibliothèque des décors du coffre, pas encore lue');
    expect(notes).not.toContain('decor.library');
    expect(notes).toContain('2 fichiers du dossier ne sont pas des pièces jointes');
    expect(notes).not.toContain('Rien n’est supprimé');
    await click(all('.attachments-item')[0]);
    expect(text(q('.attachments-detail'))).toContain('elle a moins de 7 jours');
    await click(q('.attachments-detail > .btn'));
    await click(all('.attachments-item')[1]);
    expect(all('.attachments-citation .attachments-name').map((n) => text(n).trim())).toEqual([
      'Brouillon de la note rapide',
      'Un réglage de l’application',
    ]);
  });

  it('revient à « Toutes » quand le filtre choisi n’a plus de fichier après une relecture', async () => {
    useJournalLock.setState({ status: { enabled: true, unlocked: false, sealed: 1 } });
    await show({ ...inv([entry('neuf.png', { status: 'recent', cited: 0 }), FILES[0]]) });
    await click(
      all('.attachments-filters button').find((b) => b.textContent?.startsWith('Récentes'))!,
    );
    expect(names()).toEqual(['neuf.png']);
    inventory.mockResolvedValue(inv(FILES));
    await act(async () =>
      useJournalLock.setState({ status: { enabled: true, unlocked: true, sealed: 1 } }),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(names()).toHaveLength(4);
    const pressed = all('.attachments-filters button').filter(
      (b) => b.getAttribute('aria-pressed') === 'true',
    );
    expect(pressed.map((b) => b.textContent)).toEqual(['Toutes · 4']);
  });

  it('dit le total et la place de chaque ligne au lecteur d’écran', async () => {
    await show();
    const items = all('.attachments-row');
    expect(
      items.map((i) => [i.getAttribute('aria-posinset'), i.getAttribute('aria-setsize')]),
    ).toEqual([
      ['1', '4'],
      ['2', '4'],
      ['3', '4'],
      ['4', '4'],
    ]);
  });

  it('une inconnue n’a pas d’aperçu tant qu’une source abîmée n’a pas été lue, journal ouvert compris', async () => {
    await show({
      ...inv([entry('photo.jpg', { status: 'unknown', cited: 0 })]),
      unreadable: [{ place: 'page', pageId: 'e', title: '', reason: 'chiffré illisible' }],
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(all('.attachments-item')[0].querySelector('img')).toBeNull();
  });

  it('la ligne qui prend le focus devient celle que Tab trouve', async () => {
    await show();
    await act(async () => all('.attachments-item')[2].focus());
    expect(all('.attachments-item').map((r) => r.tabIndex)).toEqual([-1, -1, 0, -1]);
  });

  it('dit au cœur les enregistrements du brouillon de la note rapide avant de lire', async () => {
    localStorage.setItem(
      'notylus-quick-note-draft',
      JSON.stringify({
        title: '',
        text: '',
        target: null,
        audio: [{ id: 'son.webm', name: 'son.webm', mime: 'audio/webm', size: 1 }],
      }),
    );
    await show();
    expect(await backend.getSetting('quickNote.draftFiles')).toEqual(['son.webm']);
    localStorage.removeItem('notylus-quick-note-draft');
  });

  // ----------------------------------------------------------------------------------------
  // Nettoyage (M2.3)

  const filter = (label: string) =>
    all('.attachments-filters button').find((b) => b.textContent!.startsWith(label))!;
  const boxes = () => all('.attachments-check input');

  it('choisit des orphelines, confirme, les met de côté et relit', async () => {
    const lost = entry('vieux.png', { status: 'orphan', cited: 0, size: 2_048 });
    await show(inv([...FILES, lost]));
    // Des cases dans le filtre « Orphelines » seulement, une par ligne.
    expect(boxes()).toHaveLength(0);
    await click(filter('Orphelines'));
    expect(boxes()).toHaveLength(2);
    expect(text(q('.attachments-picked'))).toMatch(/^0 choisie sur 2, /);
    expect(q<HTMLButtonElement>('.attachments-selection .btn.primary').disabled).toBe(true);
    await click(boxes().find((b) => b.getAttribute('aria-label') === 'Choisir « perdu.png »')!);
    expect(text(q('.attachments-picked'))).toMatch(/^1 choisie sur 2, /);
    const parked = { at: '2026-12-01T10:00:00Z', until: '2027-01-08T10:00:00Z', received: false };
    inventory.mockResolvedValue(
      inv([...FILES.map((f) => (f.id === 'perdu.png' ? { ...f, aside: parked } : f)), lost]),
    );
    setAside.mockResolvedValue({
      ids: ['perdu.png'],
      bytes: 4_000,
      until: '2027-01-08T10:00:00Z',
      refused: [],
    });
    const reads = inventory.mock.calls.length;
    await click(q('.attachments-selection .btn.primary'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(confirm).toHaveBeenCalledTimes(1);
    const asked = confirm.mock.calls[0][0];
    expect(asked.title).toBe('Mettre de côté 1 pièce jointe ?');
    expect(asked.message).toMatch(/30 jours/);
    expect(setAside).toHaveBeenCalledWith(['perdu.png']);
    expect(inventory.mock.calls.length).toBe(reads + 1);
    expect(text(q('.attachments-body [role="status"]'))).toBe(
      '1 pièce jointe mise de côté : 4 ko rendus le 8 janvier 2027.',
    );
    // La vue montre ce qui vient d'être mis de côté, et le focus est dans la recherche.
    expect(filter('Mises de côté').getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual(['perdu.png']);
    expect(document.activeElement).toBe(q('.attachments-controls input'));
  });

  it('ne met rien de côté sans confirmation', async () => {
    confirm.mockResolvedValue(false);
    await show();
    await click(filter('Orphelines'));
    await click(q('.attachments-select-all input'));
    await click(q('.attachments-selection .btn.primary'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(setAside).not.toHaveBeenCalled();
  });

  it('tout choisir, puis dire ce que le cœur a refusé', async () => {
    const lost = entry('vieux.png', { status: 'orphan', cited: 0 });
    await show(inv([...FILES, lost]));
    await click(filter('Orphelines'));
    await click(q('.attachments-select-all input'));
    expect(boxes().every((b) => (b as HTMLInputElement).checked)).toBe(true);
    setAside.mockResolvedValue({
      ids: ['perdu.png'],
      bytes: 4_000,
      until: '2027-01-08T10:00:00Z',
      refused: ['vieux.png'],
    });
    await click(q('.attachments-selection .btn.primary'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(setAside).toHaveBeenCalledWith(['perdu.png', 'vieux.png']);
    expect(text(q('.attachments-body [role="status"]'))).toMatch(
      /1 n’est plus orpheline : elle reste\.$/,
    );
  });

  it('un choix qui n’est plus orphelin après une relecture ne compte plus', async () => {
    await show();
    await click(filter('Orphelines'));
    await click(boxes()[0]);
    expect(text(q('.attachments-picked'))).toMatch(/^1 choisie/);
    // Citée entre-temps : le journal s'ouvre, la vue relit.
    inventory.mockResolvedValue(
      inv([
        ...FILES.map((f) =>
          f.id === 'perdu.png' ? { ...f, status: 'cited' as const, cited: 1 } : f,
        ),
        entry('autre.png', { status: 'orphan', cited: 0 }),
      ]),
    );
    await act(async () =>
      useJournalLock.setState({ status: { enabled: true, unlocked: true, sealed: 0 } }),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(text(q('.attachments-picked'))).toMatch(/^0 choisie sur 1, /);
    expect(boxes().map((b) => (b as HTMLInputElement).checked)).toEqual([false]);
  });

  it('montre une mise de côté, sa date de retrait, et la remet', async () => {
    const aside = { at: '2026-12-01T10:00:00Z', until: '2026-12-31T10:00:00Z', received: true };
    const parked = entry('esquisse.svg', { status: 'orphan', cited: 0, aside });
    await show(inv([...FILES, parked]));
    await click(filter('Mises de côté'));
    expect(names()).toEqual(['esquisse.svg']);
    expect(text(q('.attachments-item .attachments-meta'))).toMatch(/retrait le 31 déc\. 2026$/);
    expect(q('.attachments-item .attachments-status').textContent).toBe('Mise de côté');
    // Pas de case : elle est déjà mise de côté.
    expect(boxes()).toHaveLength(0);
    await click(q('.attachments-item'));
    expect(text(q('.attachments-aside .hint'))).toMatch(
      /après un retrait fait sur un autre appareil.*le 31 décembre 2026/,
    );
    inventory.mockResolvedValue(inv([...FILES, { ...parked, aside: null }]));
    await click(q('.attachments-aside .btn'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(backend.restoreAttachments).toHaveBeenCalledWith(['esquisse.svg']);
    expect(document.querySelector('.attachments-aside')).toBeNull();
    // Le détail revient, et le focus avec lui sur le bouton du retour.
    expect(document.activeElement).toBe(q('.attachments-detail > .btn'));
  });

  it('une mise de côté de nouveau citée dit qu’elle restera', async () => {
    const aside = { at: '2026-12-01T10:00:00Z', until: '2026-12-31T10:00:00Z', received: false };
    await show(inv([entry('revenue.png', { aside })]));
    await click(q('.attachments-item'));
    expect(q('.attachments-status').textContent).toBe('1 citation');
    expect(text(q('.attachments-aside .hint'))).toBe(
      'Mise de côté, mais de nouveau citée : elle restera.',
    );
  });

  // Relecture de la PR 543 (sonde 4) : une phrase par statut pour une mise de côté.
  it.each([
    ['cited', 1, 0, /^Mise de côté, mais de nouveau citée : elle restera\.$/],
    ['kept', 0, 1, /gardée depuis par une version.*elle restera\.$/],
    ['unknown', 0, 0, /Une source n’a pas pu être lue.*attend que tout se relise/],
    ['recent', 0, 0, /moins de 7 jours.*elle attend ce délai/],
    ['orphan', 0, 0, /^Mise de côté le .*retirée pour de bon le 31 décembre 2026/],
  ] as const)('une mise de côté « %s » le dit', async (status, cited, kept, expected) => {
    const aside = { at: '2026-12-01T10:00:00Z', until: '2026-12-31T10:00:00Z', received: false };
    await show(inv([entry('photo.png', { status, cited, kept, aside })]));
    // La date du retrait n'est dans la liste que pour une orpheline.
    const meta = text(q('.attachments-item .attachments-meta'));
    expect(/retrait le/.test(meta)).toBe(status === 'orphan');
    await click(q('.attachments-item'));
    expect(text(q('.attachments-aside .hint'))).toMatch(expected);
    expect(document.querySelectorAll('.attachments-detail > .hint')).toHaveLength(0);
    const facts = text(q('.attachments-facts'));
    expect(facts.includes('Retrait')).toBe(status === 'orphan');
  });

  it('un retrait reçu dit que « Remettre » ne vaut que pour cet appareil', async () => {
    const aside = { at: '2026-12-01T10:00:00Z', until: '2026-12-31T10:00:00Z', received: true };
    await show(inv([entry('photo.png', { status: 'orphan', cited: 0, aside })]));
    await click(q('.attachments-item'));
    expect(text(q('.attachments-aside .hint'))).toMatch(
      /« Remettre » la garde sur cet appareil seulement\.$/,
    );
  });

  it('la confirmation dit que les autres appareils suivront', async () => {
    await show();
    await click(filter('Orphelines'));
    await click(q('.attachments-select-all input'));
    confirm.mockResolvedValue(false);
    await click(q('.attachments-selection .btn.primary'));
    expect(confirm.mock.calls[0][0].message).toMatch(
      /Les autres appareils la mettront de côté à leur tour, sauf là où une page la cite\./,
    );
  });
});
