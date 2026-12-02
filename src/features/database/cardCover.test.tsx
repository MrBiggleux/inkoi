// Cadre de l'image d'une carte de kanban : pas de cadre sans image, quel que soit le mode, et une
// image ajoutée au contenu d'une fiche arrive sur sa carte sans que la date de la ligne change.
import { act, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const contents = new Map<string, unknown>();
const getRowContent = vi.fn(async (_page: string, rowId: string) => contents.get(rowId) ?? null);
vi.mock('@/lib/backend', () => ({
  backend: { getRowContent: (page: string, row: string) => getRowContent(page, row) },
}));
// Le moteur refuse un identifiant douteux et ne trouve pas une pièce jointe « introuvable », ni
// une pièce jointe pas encore reçue (`pending`) tant qu'elle n'est pas arrivée.
const pending = new Set<string>();
vi.mock('@/lib/attachments', () => ({
  attachmentUrl: vi.fn(async (id: string) => {
    if (!/^[A-Za-z0-9.-]+$/.test(id) || id.startsWith('introuvable') || pending.has(id))
      throw new Error(id);
    return `blob:demo/${id}`;
  }),
}));

import { CardCover } from './CardCover';
import {
  cardHasPicture,
  forgetBrokenImages,
  forgetContentImage,
  openContentImages,
} from './cardImage';
import { attachmentsArrived } from '@/lib/useAttachmentUrl';
import { DatabaseContext, type DatabaseContextValue } from './context';
import type { DatabaseContent, Row, View } from './model';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const OTHER = '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d.png';
const row = (extra: Partial<Row> = {}): Row => ({
  id: 'r',
  cells: { t: 'Fiche' },
  createdAt: '2026-11-20T08:00:00.000Z',
  updatedAt: '2026-11-20T08:00:00.000Z',
  ...extra,
});
const board = (card: View['card']): View => ({
  id: 'v',
  name: 'Kanban',
  type: 'board',
  groupBy: 's',
  card,
});
const db = (rows: Row[]): DatabaseContent => ({
  properties: [
    { id: 't', name: 'Nom', type: 'title' },
    { id: 'f', name: 'Photos', type: 'files' },
  ],
  rows,
  views: [],
});

function Harness({ rows, view }: { rows: Row[]; view: View }) {
  const value = useMemo<DatabaseContextValue>(
    () => ({
      pageId: 'p',
      db: db(rows),
      view,
      rows,
      change: () => {},
      stageContent: () => {},
      showPreview: () => {},
      openRow: () => {},
    }),
    [rows, view],
  );
  return (
    <DatabaseContext.Provider value={value}>
      {rows.map((r) => (
        <div key={r.id} className="board-card" data-row={r.id}>
          <CardCover row={r} view={view} hideEmpty />
        </div>
      ))}
    </DatabaseContext.Provider>
  );
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const render = (rows: Row[], view: View) =>
  act(() => root.render(<Harness rows={rows} view={view} />));
const card = (id: string) => host.querySelector<HTMLElement>(`[data-row="${id}"]`)!;
const frame = (id: string) => card(id).querySelector<HTMLElement>('.card-cover');
const img = (id: string) => frame(id)?.querySelector('img')?.getAttribute('src') ?? null;
/** Laisse passer les promesses (contenu lu, adresse résolue) et les rendus qui suivent. */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  contents.clear();
  getRowContent.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('cadre de l’image d’une carte de kanban', () => {
  it('« Première image du contenu » : pas de cadre sans image, sans lire le contenu', async () => {
    const rows = [
      row({ id: 'avec', preview: { text: 'x', image: PHOTO } }),
      row({ id: 'sans', preview: { text: 'Note sans image' } }),
      row({ id: 'vide' }),
    ];
    render(rows, board({ image: 'content' }));
    // Le cadre se décide au premier rendu : ni cadre vide ni cadre qui apparaît après coup.
    expect(frame('avec')).toBeTruthy();
    expect(frame('sans')).toBeNull();
    expect(frame('vide')).toBeNull();
    await settle();
    expect(img('avec')).toBe(`blob:demo/${PHOTO}`);
    expect(frame('sans')).toBeNull();
    expect(getRowContent).not.toHaveBeenCalled();
  });

  it('une propriété sans image ne laisse pas de cadre vide', async () => {
    const rows = [
      row({ id: 'avec', cells: { t: 'A', f: [{ ref: PHOTO, name: 'p.jpg' }] } }),
      row({ id: 'sans', cells: { t: 'B', f: [{ ref: 'd.pdf', name: 'devis.pdf' }] } }),
    ];
    render(rows, board({ image: 'property', imageProperty: 'f' }));
    await settle();
    expect(img('avec')).toBe(`blob:demo/${PHOTO}`);
    expect(frame('sans')).toBeNull();
  });

  it('une image ajoutée au contenu arrive sur la carte, la date de la ligne inchangée', async () => {
    const view = board({ image: 'content' });
    render([row({ preview: { text: 'Avant' } })], view);
    await settle();
    expect(frame('r')).toBeNull();
    // Ce que fait la fiche en enregistrant son contenu : un nouvel aperçu, `updatedAt` inchangé.
    contents.set('r', { type: 'doc', content: [{ type: 'image', attrs: { attachment: PHOTO } }] });
    render([row({ preview: { text: 'Avant', image: PHOTO } })], view);
    await settle();
    expect(img('r')).toBe(`blob:demo/${PHOTO}`);
    // Puis remplacée par une autre.
    render([row({ preview: { text: 'Avant', image: OTHER } })], view);
    await settle();
    expect(img('r')).toBe(`blob:demo/${OTHER}`);
  });

  it('image que l’aperçu ne recopie pas : cadre tenu, contenu relu à chaque nouvel aperçu', async () => {
    const view = board({ image: 'content' });
    const red = 'data:image/png;base64,AAAA';
    const blue = 'data:image/png;base64,BBBB';
    contents.set('r', { type: 'doc', content: [{ type: 'image', attrs: { src: red } }] });
    render([row({ preview: { image: true } })], view);
    // Le contenu n'est pas encore lu, mais l'aperçu dit qu'il y a une image : le cadre est là.
    expect(frame('r')).toBeTruthy();
    await settle();
    expect(img('r')).toBe(red);
    // Contenu changé : un autre aperçu (ici son texte), donc une nouvelle lecture.
    contents.set('r', { type: 'doc', content: [{ type: 'image', attrs: { src: blue } }] });
    render([row({ preview: { image: true, text: 'Changé' } })], view);
    await settle();
    expect(img('r')).toBe(blue);
    expect(getRowContent).toHaveBeenCalledTimes(2);
  });

  it('automatique : couverture en dégradé gardée, image morte retirée', async () => {
    const rows = [
      row({ id: 'degrade', coverLook: { type: 'gradient', value: 'aurore' } }),
      row({ id: 'morte', preview: { image: 'https://exemple.fr/introuvable.png' } }),
    ];
    render(rows, board({ image: 'auto' }));
    await settle();
    expect(frame('degrade')?.style.background).toContain('linear-gradient');
    expect(img('morte')).toBe('https://exemple.fr/introuvable.png');
    act(() => {
      frame('morte')!.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(frame('morte')).toBeNull();
  });

  it('une image qui ne peut pas se montrer retire le cadre, en mode automatique comme ailleurs', async () => {
    const rows = [
      // Pièce jointe introuvable, dans une propriété Fichiers.
      row({ id: 'absente', cells: { t: 'A', f: [{ ref: 'introuvable-1.png', name: 'a.png' }] } }),
      // Adresse que la carte refuse (`isSafeImage`), en couverture.
      row({ id: 'refusee', cover: 'https:sans-slash.png' }),
      // Adresse `http:` dans une propriété Fichiers : prise pour une pièce jointe, refusée.
      row({
        id: 'http',
        cells: { t: 'C', f: [{ ref: 'http://exemple.fr/c.png', name: 'c.png' }] },
      }),
    ];
    const view = board({ image: 'auto' });
    render(rows, view);
    await settle();
    await settle();
    expect(frame('absente')).toBeNull();
    expect(frame('refusee')).toBeNull();
    expect(frame('http')).toBeNull();
    // Gardé pour la séance : la carte qui revient à l'écran n'a pas de cadre, même au premier
    // rendu, et la hauteur estimée le sait.
    act(() => root.render(<></>));
    render(rows, view);
    expect(frame('absente')).toBeNull();
    expect(cardHasPicture('p', db(rows), view, rows[0])).toBe(false);
    expect(cardHasPicture('p', db(rows), view, rows[1])).toBe(false);
  });

  it('une image cassée ne réapparaît pas quand la carte revient à l’écran', async () => {
    const dead = 'https://exemple.fr/morte-2.png';
    const rows = [row({ id: 'r', preview: { image: dead } })];
    const view = board({ image: 'content' });
    render(rows, view);
    await settle();
    act(() => {
      frame('r')!.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(frame('r')).toBeNull();
    act(() => root.render(<></>));
    render(rows, view);
    expect(frame('r')).toBeNull();
    expect(cardHasPicture('p', db(rows), view, rows[0])).toBe(false);
  });

  it('image lue dans le contenu : gardée quand la carte revient à l’écran, relue après un enregistrement', async () => {
    const view = board({ image: 'content' });
    contents.set('k', {
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'data:image/png;base64,KKKK' } }],
    });
    render([row({ id: 'k', preview: { image: true } })], view);
    await settle();
    expect(getRowContent).toHaveBeenCalledTimes(1);
    // Carte recyclée par le défilement, base toujours ouverte : de nouveaux objets aperçu, les
    // mêmes valeurs.
    act(() => root.render(<></>));
    render([row({ id: 'k', preview: { image: true } })], view);
    await settle();
    expect(img('k')).toBe('data:image/png;base64,KKKK');
    expect(getRowContent).toHaveBeenCalledTimes(1);
    // Contenu enregistré depuis la fiche (`showPreview`) : relu.
    forgetContentImage('p', 'k');
    contents.set('k', {
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'data:image/png;base64,LLLL' } }],
    });
    render([row({ id: 'k', preview: { image: true } })], view);
    await settle();
    expect(img('k')).toBe('data:image/png;base64,LLLL');
    expect(getRowContent).toHaveBeenCalledTimes(2);
  });

  it('une image en échec est réessayée à la réouverture de la base, et quand la ligne change', async () => {
    const dead = 'https://exemple.fr/hors-ligne-3.png';
    const view = board({ image: 'content' });
    const rows = [row({ id: 'r', preview: { image: dead } })];
    render(rows, view);
    await settle();
    act(() => {
      frame('r')!.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(frame('r')).toBeNull();
    // Base rouverte (`DatabaseView` monté) : l'image est réessayée.
    act(() => forgetBrokenImages('p'));
    expect(img('r')).toBe(dead);
    act(() => {
      frame('r')!.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(frame('r')).toBeNull();
    // La ligne change (image remplacée à la même adresse, ligne modifiée) : réessayée aussi.
    const changed = [
      row({ id: 'r', updatedAt: '2026-11-21T08:00:00.000Z', preview: { image: dead } }),
    ];
    render(changed, view);
    expect(img('r')).toBe(dead);
    expect(cardHasPicture('p', db(changed), view, changed[0])).toBe(true);
  });

  it('une pièce jointe pas encore reçue reparaît dès qu’elle arrive', async () => {
    const id = 'a0b1c2d3-0000-4000-8000-000000000004.png';
    pending.add(id);
    const view = board({ image: 'content' });
    const rows = [row({ id: 'r', preview: { image: id } })];
    render(rows, view);
    await settle();
    await settle();
    expect(frame('r')).toBeNull();
    // Synchronisation : la pièce jointe arrive.
    pending.delete(id);
    act(() => attachmentsArrived());
    await settle();
    await settle();
    expect(img('r')).toBe(`blob:demo/${id}`);
  });

  it('image lue dans le contenu en échec : la hauteur estimée le sait', async () => {
    const view = board({ image: 'content' });
    contents.set('c', {
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'data:image/png;base64,MORTE' } }],
    });
    const rows = [row({ id: 'c', preview: { image: true } })];
    render(rows, view);
    await settle();
    expect(cardHasPicture('p', db(rows), view, rows[0])).toBe(true);
    act(() => {
      frame('c')!.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(frame('c')).toBeNull();
    expect(cardHasPicture('p', db(rows), view, rows[0])).toBe(false);
  });

  it('les images lues dans les fiches sont oubliées à la fermeture de la base', async () => {
    const view = board({ image: 'content' });
    const close = openContentImages('p');
    contents.set('f', {
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'data:image/png;base64,FFFF' } }],
    });
    render([row({ id: 'f', preview: { image: true } })], view);
    await settle();
    expect(getRowContent).toHaveBeenCalledTimes(1);
    // Base fermée (ou relue après un contenu reçu) puis rouverte : relue, pas d'image périmée.
    act(() => root.render(<></>));
    close();
    contents.set('f', {
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'data:image/png;base64,GGGG' } }],
    });
    const reopen = openContentImages('p');
    render([row({ id: 'f', preview: { image: true } })], view);
    await settle();
    expect(img('f')).toBe('data:image/png;base64,GGGG');
    expect(getRowContent).toHaveBeenCalledTimes(2);
    reopen();
  });

  it('ouvrir une autre base ne réessaie pas les images en échec de celle-ci', async () => {
    const dead = 'https://exemple.fr/morte-5.png';
    const view = board({ image: 'content' });
    render([row({ id: 'r', preview: { image: dead } })], view);
    await settle();
    act(() => {
      frame('r')!.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(frame('r')).toBeNull();
    act(() => forgetBrokenImages('une-autre-base'));
    expect(frame('r')).toBeNull();
  });

  it('une pièce jointe toujours introuvable ne clignote pas quand d’autres arrivent', async () => {
    const view = board({ image: 'content' });
    render([row({ id: 'r', preview: { image: 'introuvable-6.png' } })], view);
    await settle();
    await settle();
    expect(frame('r')).toBeNull();
    let shown = false;
    const watch = new MutationObserver(() => (shown ||= !!frame('r')));
    watch.observe(host, { childList: true, subtree: true });
    act(() => attachmentsArrived());
    await settle();
    await settle();
    watch.disconnect();
    expect(shown).toBe(false);
    expect(frame('r')).toBeNull();
  });

  it('sans image en échec, décider du cadre ne sérialise rien (20 000 lignes)', () => {
    const view = board({ image: 'content' });
    const rows = Array.from({ length: 20000 }, (_, i) =>
      row({ id: `l${i}`, preview: { text: 'Note', image: PHOTO } }),
    );
    forgetBrokenImages('p');
    const stringify = vi.spyOn(JSON, 'stringify');
    for (const r of rows) cardHasPicture('p', db([]), view, r);
    expect(stringify).not.toHaveBeenCalled();
    stringify.mockRestore();
  });

  it('les images lues dans les fiches sont bornées : la plus ancienne se relit', async () => {
    const view = board({ image: 'content' });
    const many = Array.from({ length: 201 }, (_, i) => {
      contents.set(`m${i}`, {
        type: 'doc',
        content: [{ type: 'image', attrs: { src: `data:image/png;base64,M${i}` } }],
      });
      return row({ id: `m${i}`, preview: { image: true } });
    });
    render(many, view);
    await settle();
    expect(getRowContent).toHaveBeenCalledTimes(201);
    act(() => root.render(<></>));
    // La plus récente est gardée, la plus ancienne (au-delà de 200) se relit.
    render([many[200]], view);
    await settle();
    expect(getRowContent).toHaveBeenCalledTimes(201);
    render([many[0]], view);
    await settle();
    expect(getRowContent).toHaveBeenCalledTimes(202);
    expect(img('m0')).toBe('data:image/png;base64,M0');
  });
});
