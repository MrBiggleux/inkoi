// Impression depuis la fenêtre d'export (#669) : un carnet à fond PDF voit ses pages rendues
// avant la fenêtre d'impression. L'attente se voit (icône d'attente, avancement dans le bouton),
// elle est annoncée aux lecteurs d'écran par une zone hors du bouton (le début, puis chaque
// quart), le bouton garde son nom et le focus, un fond manquant ou un échec est dit, et fermer la
// fenêtre annule l'impression sans rien dire.
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { makePage } from './test-fixtures';

type Report = { missingDecorations: number; missingPdfPages: number };

/** Impression en attente, terminée (ou rejetée) par l'essai. */
let finish: (report: Report) => void;
let fail: (error: unknown) => void;
let progress: ((done: number, total: number) => void) | undefined;
let signal: AbortSignal | undefined;
const printPage = vi.fn(
  (_page: unknown, options: { onProgress?: typeof progress; signal?: AbortSignal } = {}) => {
    progress = options.onProgress;
    signal = options.signal;
    return new Promise<Report>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
  },
);
vi.mock('./print', () => ({
  printPage: (...args: Parameters<typeof printPage>) => printPage(...args),
}));

const { ExportDialog } = await import('./ExportDialog');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  useToasts.setState({ toasts: [] });
  printPage.mockClear();
  signal = undefined;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useUiStore.setState({ dialog: null });
  vi.restoreAllMocks();
});

const NOTEBOOK = {
  pages: [
    { id: 'p1', strokes: [], pdf: { ref: 'plan.pdf', page: 1, width: 595.28, height: 841.89 } },
  ],
};

/** Rôles dont l'élément ne donne pas son texte au nom d'un ancêtre, dans Chromium. */
const NOT_FROM_CONTENT = new Set(['status', 'alert', 'log', 'timer', 'marquee', 'region']);

/**
 * Nom accessible d'un bouton tiré de son contenu, comme Chromium le calcule : sans les
 * descendants `aria-hidden`, ni ceux d'un rôle qui ne prend pas son nom de son contenu (un
 * `role="status"` dans le bouton lui donnait un nom vide, relevé dans l'arbre d'accessibilité).
 */
function accessibleName(element: Element): string {
  const label = element.getAttribute('aria-label');
  if (label) return label.trim();
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (!(node instanceof Element)) return '';
    if (node.getAttribute('aria-hidden') === 'true') return '';
    if (node !== element && NOT_FROM_CONTENT.has(node.getAttribute('role') ?? '')) return '';
    return [...node.childNodes].map(walk).join('');
  };
  return walk(element).replace(/\s+/g, ' ').trim();
}

/** Monte la fenêtre comme l'application : ouverte tant que `dialog` la désigne. */
function Host() {
  const dialog = useUiStore((s) => s.dialog);
  return dialog?.type === 'export' ? <ExportDialog pageId={dialog.pageId} /> : null;
}

async function open(strict = false) {
  const page = makePage('notebook', NOTEBOOK, 'Agenda');
  vi.spyOn(backend, 'getPage').mockResolvedValue(page);
  useUiStore.setState({ dialog: { type: 'export', pageId: page.id } });
  await act(async () =>
    root.render(
      strict ? (
        <StrictMode>
          <Host />
        </StrictMode>
      ) : (
        <Host />
      ),
    ),
  );
  await act(async () => {});
}

/** Le bouton d'impression, seul `.btn` du corps de la fenêtre, quel que soit son texte. */
const printButton = () =>
  document.querySelector<HTMLButtonElement>('.export-dialog .modal-body > .btn')!;
const announced = () => document.querySelector('.export-dialog [role="status"]')?.textContent;
const toasts = () => useToasts.getState().toasts.map((t) => t.message);

describe('impression d’un carnet à fond PDF', () => {
  it('l’attente se voit, le focus reste, un fond manquant est dit', async () => {
    await open();
    const button = printButton();
    button.focus();
    await act(async () => button.click());

    expect(button.textContent?.trim()).toBe('Préparation de l’impression…');
    expect(button.querySelector('.spin')).not.toBeNull();
    expect(button.getAttribute('aria-busy')).toBe('true');
    await act(async () => progress!(3, 10));
    expect(button.textContent?.trim()).toBe('Préparation de l’impression… 3/10');
    // Le bouton reste actif (un bouton désactivé rend le focus à `<body>`) ; un second appui ne
    // relance rien.
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    await act(async () => button.click());
    expect(printPage).toHaveBeenCalledTimes(1);
    // Les autres sorties attendent la fin de l'impression.
    expect(document.querySelector<HTMLButtonElement>('.format-card')!.disabled).toBe(true);

    await act(async () => finish({ missingDecorations: 0, missingPdfPages: 1 }));
    expect(toasts()).toEqual([
      '1 page n’a pas son fond PDF : le PDF est introuvable ou la page illisible. Elle reste blanche à sa place.',
    ]);
  });

  it('le bouton garde un nom ; l’avancement est annoncé hors du bouton, par quarts', async () => {
    await open();
    const button = printButton();
    // La zone d'annonce existe avant l'impression (sans quoi la première annonce se perd), vide,
    // masquée à l'œil, et hors du bouton.
    const status = document.querySelector('.export-dialog [role="status"]')!;
    expect(status.textContent).toBe('');
    expect(button.contains(status)).toBe(false);
    expect(status.classList.contains('sr-only')).toBe(true);
    expect(accessibleName(button)).toBe('Imprimer…');

    await act(async () => button.click());
    expect(accessibleName(button)).toBe('Préparation de l’impression…');
    const heard = [announced()];
    for (let done = 1; done <= 10; done++) {
      await act(async () => progress!(done, 10));
      expect(accessibleName(button)).toBe(`Préparation de l’impression… ${done}/10`);
      if (announced() !== heard.at(-1)) heard.push(announced());
    }
    // Le début, puis chaque quart franchi ; jamais une annonce par page, ni à la dernière.
    expect(heard).toEqual([
      'Préparation de l’impression…',
      'Préparation de l’impression… 3/10',
      'Préparation de l’impression… 5/10',
      'Préparation de l’impression… 8/10',
    ]);
    await act(async () => finish({ missingDecorations: 0, missingPdfPages: 0 }));
  });

  it('un échec est dit, et le bouton sert de nouveau', async () => {
    await open();
    const button = printButton();
    button.focus();
    await act(async () => button.click());
    await act(async () => fail(new Error('pas d’imprimante')));

    expect(toasts()).toEqual(['Impression impossible : pas d’imprimante']);
    expect(accessibleName(button)).toBe('Imprimer…');
    expect(button.getAttribute('aria-busy')).toBe('false');
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(button.querySelector('.spin')).toBeNull();
    expect(announced()).toBe('');
    expect(document.activeElement).toBe(button);
    // La fenêtre reste ouverte, et un nouvel appui relance l'impression.
    expect(useUiStore.getState().dialog).not.toBeNull();
    await act(async () => button.click());
    expect(printPage).toHaveBeenCalledTimes(2);
    await act(async () => finish({ missingDecorations: 0, missingPdfPages: 0 }));
  });

  const closings: [string, () => void][] = [
    [
      'Échap',
      () =>
        printButton().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    ],
    [
      'la croix',
      () =>
        document
          .querySelector<HTMLButtonElement>('.export-dialog header .icon-btn:last-child')!
          .click(),
    ],
    [
      'un clic à côté',
      () =>
        document
          .querySelector('.overlay')!
          .dispatchEvent(new MouseEvent('mousedown', { bubbles: true })),
    ],
  ];

  it.each(closings)('fermer la fenêtre (%s) annule l’impression, sans un mot', async (_, close) => {
    // `StrictMode` monte, démonte et remonte les effets : le signal transmis reste valide.
    await open(true);
    await act(async () => printButton().click());
    expect(signal).toBeDefined();
    expect(signal!.aborted).toBe(false);

    await act(async () => close());
    expect(useUiStore.getState().dialog).toBeNull();
    expect(signal!.aborted).toBe(true);
    // `printPage` rejette avec la raison de l'annulation : ni erreur, ni fond manquant.
    await act(async () => fail(signal!.reason));
    expect(toasts()).toEqual([]);
  });
});
