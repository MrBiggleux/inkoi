// Fenêtre d'export d'un tableau blanc (lot W1.5) : ce qui s'exporte (tout le tableau, la
// sélection, un cadre), choisi sans bouton ni barre de plus ; les avis (PNG réduit, tableau qui
// attend son journal, tableau vide) ; l'export qui part avec le choix, et s'arrête si on ferme.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as attachments from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import { exportBoard } from '@/features/whiteboard/test-fixtures/exportBoard';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { forgetCanvasLimits } from './canvasLimit';
import { ExportDialog } from './ExportDialog';
import { makePage } from './test-fixtures';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  useToasts.setState({ toasts: [] });
  vi.spyOn(attachments, 'attachmentUrl').mockRejectedValue(new Error('absente'));
  // jsdom n'a pas de canevas : celui d'une WebView de 16 384 px de côté est simulé, pour que la
  // limite se mesure ; il ne peint rien d'autre (le PNG lui-même est essayé dans les navigateurs).
  forgetCanvasLimits();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const fits = this.width <= 16_384 && this.height <= 16_384;
    let pixel = [0, 0, 0, 0];
    return {
      save() {},
      restore() {},
      setTransform() {},
      clearRect() {},
      fillRect() {
        if (fits) pixel = [1, 2, 3, 255];
      },
      getImageData: () => ({ data: pixel }),
    } as unknown as CanvasRenderingContext2D;
  } as never);
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  forgetCanvasLimits();
  useActiveBoard.setState({ pageId: null, selection: [], settle: () => Promise.resolve() });
  document.querySelectorAll('.select-popover, [role="listbox"]').forEach((n) => n.remove());
});

async function open(content: unknown, { awaiting = false } = {}) {
  const page = makePage('whiteboard', content, 'Atelier');
  vi.spyOn(backend, 'getPage').mockResolvedValue(page);
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  await act(async () => root.render(<ExportDialog pageId={page.id} />));
  // Le moteur d'export se charge à la demande.
  for (let i = 0; i < 20 && !document.querySelector('.export-dialog .format-card'); i++)
    await act(async () => new Promise((r) => setTimeout(r, 10)));
  await act(async () => new Promise((r) => setTimeout(r, 30)));
  return document.querySelector('.export-dialog') as HTMLElement;
}

const notes = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll('.page-notice[role="note"]')].map((n) => n.textContent);
const trigger = (dialog: HTMLElement) => dialog.querySelector<HTMLButtonElement>('.select-trigger');

async function options(dialog: HTMLElement) {
  await act(async () => trigger(dialog)!.click());
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
}

describe('fenêtre d’export d’un tableau blanc', () => {
  it('un tableau sans cadre ni sélection : rien à choisir, aucune liste', async () => {
    const dialog = await open({
      items: [{ id: 'n', type: 'note', z: 'a', x: 0, y: 0, width: 200, height: 100, text: 'Idée' }],
    });
    expect(trigger(dialog)).toBeNull();
    expect(notes(dialog)).toEqual([]);
    const cards = [...dialog.querySelectorAll('.format-card strong')].map((s) => s.textContent);
    expect(cards).toEqual(['Image (PNG)', 'Image vectorielle (SVG)', 'PDF']);
    expect(dialog.textContent).toContain('Une page par cadre');
  });

  it('les cadres dans l’ordre du plan ; la sélection seulement s’il y en a une', async () => {
    useActiveBoard.setState({ pageId: 'p1', selection: ['s1', 'k1', 'parti'] });
    const dialog = await open(exportBoard('p.png'));
    const labels = (await options(dialog)).map((o) => o.textContent);
    // `parti` n'existe pas dans la page lue : il ne compte pas.
    expect(labels).toEqual([
      'Tout le tableau',
      'La sélection (2 éléments)',
      'Cadre : Atelier : idées & suite <1>',
      'Cadre sans titre 2',
    ]);
    expect(trigger(dialog)!.getAttribute('aria-label')).toBe('Ce qui s’exporte');
  });

  it('la sélection d’un autre tableau n’est pas proposée', async () => {
    useActiveBoard.setState({ pageId: 'autre', selection: ['s1'] });
    const dialog = await open(exportBoard('p.png'));
    const labels = (await options(dialog)).map((o) => o.textContent);
    expect(labels).not.toContain('La sélection (1 élément)');
  });

  it('PNG trop grand : la fenêtre dit qu’il sera réduit, échelle et taille comprises', async () => {
    const items = [
      ...exportBoard('p.png').items,
      {
        id: 'loin',
        type: 'note',
        z: 'z',
        x: 50_000,
        y: 50_000,
        width: 200,
        height: 200,
        text: 'Loin',
      },
    ];
    const dialog = await open({ items });
    const [note] = notes(dialog).map((n) => n?.replace(/[\u00a0\u202f]/g, ' '));
    expect(note).toMatch(
      /^Le PNG sera réduit au tableau à \d+ % au lieu de 200 % \([\d ]+ × [\d ]+ px\)/,
    );
    expect(note).toContain('64 millions de pixels');
    // Un cadre, lui, tient à 200 % : l'avis s'en va.
    const frame = (await options(dialog)).find((o) =>
      o.textContent?.startsWith('Cadre : Atelier'),
    )!;
    await act(async () => frame.click());
    expect(notes(dialog)).toEqual([]);
  });

  it('tableau qui attend son journal, tableau vide : dit avant l’export', async () => {
    const waiting = await open(exportBoard('p.png'), { awaiting: true });
    expect(notes(waiting)[0]).toMatch(/attend des changements venus d’un autre appareil/);
    act(() => root.unmount());
    root = createRoot(host);
    const empty = await open({ items: [] });
    expect(notes(empty)).toEqual(['Ce tableau est vide : l’export sera une feuille blanche.']);
  });

  it('l’export part avec ce qui est choisi, et dit les images qui manquent', async () => {
    const save = vi.spyOn(backend, 'saveFile').mockResolvedValue(true);
    const dialog = await open(exportBoard('p.png'));
    const frame = (await options(dialog)).find((o) => o.textContent === 'Cadre sans titre 2')!;
    await act(async () => frame.click());
    // Un cadre : le PDF n'a qu'une page, et sa carte le dit.
    const pdfCard = [...dialog.querySelectorAll<HTMLButtonElement>('.format-card')][2];
    expect(pdfCard.textContent).toContain('Une page, à sa taille');
    const svg = [...dialog.querySelectorAll<HTMLButtonElement>('.format-card')][1];
    await act(async () => svg.click());
    for (let i = 0; i < 50 && !save.mock.calls.length; i++)
      await act(async () => new Promise((r) => setTimeout(r, 10)));
    const [name, blob] = save.mock.calls[0];
    // Le nom dit ce qui s'exporte : trois cadres de suite ne proposent pas trois fois le même.
    expect(name).toBe('atelier-cadre-sans-titre-2.svg');
    const text = await blob.text();
    expect(text).toContain('objet:Classe');
    expect(text).not.toContain('Étape 1');
    const toasts = useToasts.getState().toasts.map((t) => t.message);
    expect(toasts).toContain(
      '2 images manquent : leurs pièces jointes sont introuvables ou illisibles. Leur place reste vide.',
    );
  });

  it('fermer la fenêtre pendant l’export l’arrête : rien n’est enregistré ni annoncé', async () => {
    const save = vi.spyOn(backend, 'saveFile').mockResolvedValue(true);
    // Témoin : sans fermer, le même export finit et s'enregistre dans ce délai.
    const witness = await open(exportBoard('p.png'));
    await act(async () =>
      [...witness.querySelectorAll<HTMLButtonElement>('.format-card')][1].click(),
    );
    for (let i = 0; i < 100 && !save.mock.calls.length; i++)
      await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(save).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    save.mockClear();
    useToasts.setState({ toasts: [] });
    root = createRoot(host);
    const dialog = await open(exportBoard('p.png'));
    const svg = [...dialog.querySelectorAll<HTMLButtonElement>('.format-card')][1];
    await act(async () => {
      svg.click();
      useUiStore.getState().setDialog(null);
      root.unmount();
    });
    root = createRoot(host);
    await act(async () => new Promise((r) => setTimeout(r, 1000)));
    expect(save).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts).toEqual([]);
  });
});
