// En-tête de la fiche d'une ligne (ADR 0021) : icône, couverture et titre au clavier, sans que le
// focus retombe sur <body> ; et une ligne sans icône, qui s'affiche comme avant dans les vues.
import { act, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/attachments', () => ({
  saveAttachment: vi.fn(async () => ({ id: 'piece.png' })),
  attachmentUrl: vi.fn(async (id: string) => `blob:demo/${id}`),
}));

import { CardCover } from './CardCover';
import { Cell } from './Cell';
import { DatabaseContext, type DatabaseContextValue } from './context';
import type { DatabaseContent, Row, View } from './model';
import { RowCover, RowHead } from './RowHead';
import { RowIcon } from './RowIcon';
import { rowCover } from './rowLook';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const row = (extra: Partial<Row> = {}): Row => ({
  id: 'r',
  cells: { t: 'Potager' },
  createdAt: '2026-11-20T08:00:00.000Z',
  updatedAt: '2026-11-20T08:00:00.000Z',
  ...extra,
});
const view: View = { id: 'v', name: 'Galerie', type: 'gallery' };
const base = (rows: Row[]): DatabaseContent => ({
  properties: [{ id: 't', name: 'Note', type: 'title' }],
  rows,
  views: [view],
  activeViewId: 'v',
});

let current: DatabaseContent;
let closeHead: () => void;
let host: HTMLDivElement;
let unmount: (() => void) | undefined;

/** Base tenue en état, comme `DatabaseView` : `change` la réécrit et redessine. */
function Harness({ initial, children }: { initial: DatabaseContent; children?: React.ReactNode }) {
  const [db, setDb] = useState(initial);
  const [open, setOpen] = useState(true);
  // Astuce React : un rendu ne touche rien hors du composant ; l'effet tient ces repères à jour,
  // et `act` l'a déjà exécuté quand le test les lit.
  useEffect(() => {
    current = db;
    closeHead = () => setOpen(false);
  });
  const change = useCallback(
    (update: (db: DatabaseContent) => DatabaseContent) => setDb((d) => update(d)),
    [],
  );
  const context = useMemo<DatabaseContextValue>(
    () => ({
      pageId: 'p',
      db,
      view,
      rows: db.rows,
      change,
      stageContent: () => {},
      showPreview: () => {},
      openRow: () => {},
    }),
    [db, change],
  );
  return (
    <DatabaseContext.Provider value={context}>
      {children ??
        (open && (
          <div className="drawer-body row-sheet">
            <RowCover row={db.rows[0]} />
            <RowHead row={db.rows[0]} />
            <div className="ProseMirror row-content" tabIndex={0} />
          </div>
        ))}
    </DatabaseContext.Provider>
  );
}

function mount(initial: DatabaseContent, children?: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() => root.render(<Harness initial={initial}>{children}</Harness>));
}

afterEach(() => {
  unmount?.();
  unmount = undefined;
  host.remove();
  document.querySelectorAll('.popover').forEach((p) => p.remove());
});

const click = (target: Element) => act(() => (target as HTMLElement).click());
const key = (target: EventTarget, name: string) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
    );
  });
const button = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    b.textContent?.includes(text),
  )!;
/** Attend qu'un élément arrive (catalogue d'emojis chargé à la demande, image enregistrée). */
async function waitFor<T>(find: () => T | null | undefined): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const found = find();
    if (found) return found;
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
  throw new Error('élément attendu absent');
}
const focused = () => document.activeElement;

describe('fiche d’une ligne sans icône ni couverture', () => {
  it('propose d’ajouter l’une et l’autre, sans bandeau ni tuile', () => {
    mount(base([row()]));
    expect(host.querySelector('.page-cover')).toBeNull();
    expect(host.querySelector('.page-icon')).toBeNull();
    expect(button('Ajouter une icône')).toBeTruthy();
    expect(button('Ajouter une couverture')).toBeTruthy();
    expect(host.querySelector<HTMLTextAreaElement>('textarea.page-title')!.value).toBe('Potager');
  });

  it('une ligne sans titre attend la saisie dans son titre', () => {
    mount(base([row({ cells: {} })]));
    expect(focused()).toBe(host.querySelector('textarea.page-title'));
  });
});

describe('icône au clavier', () => {
  it('Échap ferme le choix et rend le focus au bouton', async () => {
    mount(base([row()]));
    const add = button('Ajouter une icône');
    add.focus();
    click(add);
    const picker = await waitFor(() => document.querySelector('.icon-picker'));
    expect(picker.getAttribute('aria-label')).toBe('Icône de la ligne');
    key(focused()!, 'Escape');
    expect(document.querySelector('.icon-picker')).toBeNull();
    expect(focused()).toBe(add);
    expect(current.rows[0].icon).toBeUndefined();
  });

  it('un emoji choisi s’écrit dans la ligne, et le focus passe à la tuile', async () => {
    mount(base([row()]));
    click(button('Ajouter une icône'));
    const cell = await waitFor(() =>
      document.querySelector<HTMLButtonElement>('.icon-cells.scroll .icon-cell'),
    );
    const emoji = cell.textContent!;
    click(cell);
    const tile = await waitFor(() => host.querySelector<HTMLButtonElement>('.page-icon'));
    expect(current.rows[0].icon).toBe(emoji);
    expect(tile.textContent).toBe(emoji);
    expect(tile.getAttribute('aria-label')).toBe("Changer l'icône");
    expect(focused()).toBe(tile);
    // Les autres champs de la ligne sont intacts.
    expect(current.rows[0].cells).toEqual({ t: 'Potager' });
  });

  it('l’icône retirée, le focus revient au bouton « Ajouter une icône »', async () => {
    mount(base([row({ icon: '🦊' })]));
    const tile = host.querySelector<HTMLButtonElement>('.page-icon')!;
    click(tile);
    const remove = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>('.icon-picker button')].find((b) =>
        b.textContent?.includes("Retirer l'icône"),
      ),
    );
    click(remove);
    const add = await waitFor(() => button('Ajouter une icône'));
    expect('icon' in current.rows[0]).toBe(false);
    expect(focused()).toBe(add);
  });
});

describe('couverture au clavier', () => {
  it('un dégradé choisi devient le bandeau, qui prend le focus', async () => {
    mount(base([row()]));
    const add = button('Ajouter une couverture');
    add.focus();
    click(add);
    const tile = await waitFor(() =>
      document.querySelector<HTMLButtonElement>('.cover-picker .cover-tile'),
    );
    click(tile);
    const banner = await waitFor(() => host.querySelector('.page-cover'));
    expect(rowCover(current.rows[0])?.type).toBe('gradient');
    // Rangée à côté de l'image, jamais dans `cover` : les versions d'avant y lisent une chaîne.
    expect(current.rows[0].cover).toBeUndefined();
    expect(focused()).toBe(banner.querySelector('.cover-actions button'));
  });

  it('la disposition règle la hauteur, sans « titre sur la couverture »', async () => {
    mount(base([row({ cover: PHOTO })]));
    const layout = host.querySelector<HTMLButtonElement>('[aria-label="Disposition"]')!;
    click(layout);
    await waitFor(() => document.querySelector('.cover-layout'));
    expect(document.querySelectorAll('.cover-layout .cover-layout-row')).toHaveLength(1);
    key(focused() ?? document.body, 'Escape');
    expect(document.querySelector('.cover-layout')).toBeNull();
    expect(focused()).toBe(layout);
  });

  it('l’image d’une pièce jointe est résolue par le moteur', async () => {
    mount(base([row({ cover: PHOTO, coverLook: { y: 30 } })]));
    const banner = await waitFor(() =>
      host.querySelector<HTMLElement>('.page-cover[style*="blob:demo"]'),
    );
    expect(banner.style.backgroundImage).toContain(`blob:demo/${PHOTO}`);
    expect(banner.style.backgroundPosition).toBe('center 30%');
  });

  it('la couverture retirée, le focus revient au bouton « Ajouter une couverture »', async () => {
    mount(base([row({ coverLook: { type: 'gradient', value: 'aurore' } })]));
    const remove = host.querySelector<HTMLButtonElement>('[aria-label="Retirer la couverture"]')!;
    remove.focus();
    click(remove);
    const add = await waitFor(() => button('Ajouter une couverture'));
    expect(current.rows[0]).toEqual({ ...row(), updatedAt: current.rows[0].updatedAt });
    expect(focused()).toBe(add);
  });
});

describe('titre', () => {
  const type = (field: HTMLTextAreaElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        field,
        value,
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });

  it('s’écrit dans la base en quittant le champ, une seule fois, et seulement s’il a changé', () => {
    mount(base([row()]));
    const field = host.querySelector<HTMLTextAreaElement>('textarea.page-title')!;
    const before = current;
    act(() => field.focus());
    act(() => field.blur());
    expect(current).toBe(before);
    act(() => field.focus());
    type(field, 'Potager\nd’été');
    // Pendant la frappe, la base n'est pas réécrite ; un saut de ligne collé devient une espace.
    expect(current).toBe(before);
    expect(field.value).toBe('Potager d’été');
    act(() => field.blur());
    expect(current.rows[0].cells.t).toBe('Potager d’été');
  });

  it('Entrée mène au contenu de la fiche', () => {
    mount(base([row()]));
    const field = host.querySelector<HTMLTextAreaElement>('textarea.page-title')!;
    act(() => field.focus());
    key(field, 'Enter');
    expect(focused()).toBe(host.querySelector('.ProseMirror.row-content'));
  });

  it('un titre en attente est écrit quand la fiche se ferme', () => {
    mount(base([row()]));
    const field = host.querySelector<HTMLTextAreaElement>('textarea.page-title')!;
    act(() => field.focus());
    type(field, 'Verger');
    expect(current.rows[0].cells.t).toBe('Potager');
    // La fiche disparaît (Échap) sans que le champ ait perdu le focus : la base reste.
    act(() => closeHead());
    expect(host.querySelector('textarea.page-title')).toBeNull();
    expect(current.rows[0].cells.t).toBe('Verger');
  });
});

describe('une ligne dans les vues', () => {
  it('sans icône, rien n’est rendu devant le titre', () => {
    mount(
      base([row()]),
      <>
        <Cell row={row()} property={{ id: 't', name: 'Note', type: 'title' }} />
        <RowIcon icon={undefined} />
        <RowIcon icon={null} />
        <RowIcon icon="" />
      </>,
    );
    // Le marquage exact d'avant l'ADR 0021.
    expect(host.innerHTML).toBe('<span class="cell-text title" tabindex="0">Potager</span>');
  });

  it('avec une icône, elle précède le titre', async () => {
    mount(
      base([row()]),
      <Cell row={row({ icon: '🦊' })} property={{ id: 't', name: 'Note', type: 'title' }} />,
    );
    const cell = host.querySelector('.cell-text.title')!;
    expect(cell.firstElementChild?.className).toBe('row-icon');
    expect(cell.textContent).toBe('🦊Potager');
    unmount?.();
    host.remove();
    // Icône en image : la pièce jointe est résolue, la case tenue en attendant.
    mount(base([row()]), <RowIcon icon="7c1d9a52-4e0b-4f6a-8d2e-5b3c1a9f0e44.png" />);
    expect(host.querySelector('.row-icon-wait')).toBeTruthy();
    const image = await waitFor(() => host.querySelector<HTMLImageElement>('.row-icon img'));
    expect(image.src).toBe('blob:demo/7c1d9a52-4e0b-4f6a-8d2e-5b3c1a9f0e44.png');
  });

  it('la carte montre la couverture, quelle que soit sa forme', async () => {
    const rows = [
      row(),
      row({ id: 'g', coverLook: { type: 'gradient', value: 'aurore' } }),
      row({ id: 'c', coverLook: { type: 'color', value: '#3f5170' } }),
      row({ id: 'i', cover: PHOTO, coverLook: { y: 20 } }),
    ];
    mount(
      base(rows),
      <>
        {rows.map((r) => (
          <CardCover key={r.id} row={r} view={view} />
        ))}
      </>,
    );
    const cards = () => [...host.querySelectorAll<HTMLElement>('.card-cover')];
    // Sans couverture : le cadre vide d'avant, à l'identique.
    expect(cards()[0].outerHTML).toBe('<div class="card-cover"></div>');
    expect(cards()[1].style.background).toContain('linear-gradient');
    expect(cards()[2].style.background).toBe('rgb(63, 81, 112)');
    const image = await waitFor(() => cards()[3].querySelector('img'));
    expect(image.src).toBe(`blob:demo/${PHOTO}`);
    expect(image.style.objectPosition).toBe('center 20%');
  });
});
