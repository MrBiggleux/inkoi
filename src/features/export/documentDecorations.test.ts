// Décorations d'un document dans ses exports (#664). L'export HTML les reprend, posées sur la
// colonne de texte comme à l'écran. Un PDF, un Word, un Markdown ou une feuille imprimée ont leur
// propre mise en page : elles n'y sont pas reprises, et la fenêtre d'export le dit avant l'export
// (`unplacedDecorations`), l'impression depuis le menu de la page après coup (`reportPrinted`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DECOR_PRINT } from '@/features/theme/contentColors';
import { useToasts } from '@/store/toasts';
import { reportMissingDecorations, reportPrinted } from './decorNotice';
import { unplacedDecorations } from './decorImages';
import { docToHtml } from './html';
import { exportPage } from './index';
import { printableHtml } from './print';
import { makePage } from './test-fixtures';
import {
  deco,
  LOST_REF,
  STICKER_BASE64,
  STICKER_PNG,
  STICKER_REF,
} from './test-fixtures/decorations';

vi.mock('@/lib/useAttachmentUrl', () => ({
  resolveAttachmentUrl: async (id: string) => `asset://localhost/attachments/${id}`,
}));

beforeEach(() => {
  useToasts.setState({ toasts: [] });
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith(STICKER_REF)
      ? {
          ok: true,
          blob: async () =>
            new Blob([STICKER_PNG as Uint8Array<ArrayBuffer>], { type: 'image/png' }),
        }
      : { ok: false, status: 404, blob: async () => new Blob(['introuvable']) },
  );
});
afterEach(() => vi.unstubAllGlobals());

const DECORATIONS = [
  deco('star', 'sticker', 'star', 'accent', 250, 120, 110),
  deco('stamp', 'stamp', 'important', 'error', 800, 60, 180, -6),
  deco('img1', 'image', STICKER_REF, 'accent', 500, 400, 220, 15),
  deco('img2', 'image', STICKER_REF, 'accent', 100, 700, 110),
  deco('lost', 'image', LOST_REF, 'accent', 600, 600, 200),
];
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const DOC = {
  type: 'doc',
  attrs: { decorations: DECORATIONS },
  content: [paragraph('Liste de courses'), paragraph('Pain, lait, œufs')],
};
const PLAIN = { type: 'doc', content: DOC.content };
const page = (content: unknown = DOC) => makePage('document', content, 'Courses');
const html = (text: string) => new DOMParser().parseFromString(text, 'text/html');
const toasts = () => useToasts.getState().toasts.map((toast) => toast.message);

describe('décorations d’un document : export HTML', () => {
  it('posées sur la colonne de texte, au-dessus des blocs, dans l’ordre', async () => {
    const result = await exportPage(page(), 'html');
    const text = await result.data.text();
    const doc = html(text);
    const body = doc.querySelector('.doc-body')!;
    // Le calque couvre les blocs, pas le titre : à l'écran, il couvre l'éditeur.
    expect(body.querySelectorAll('p')).toHaveLength(2);
    expect(body.querySelector('h1')).toBeNull();
    expect(body.lastElementChild?.className).toBe('decor-layer');
    const items = [...body.querySelectorAll('.decor-layer > svg.decor')];
    expect(items.map((el) => el.getAttribute('style'))).toEqual([
      'left:25cqw;top:12cqw;width:11cqw;transform:translate(-50%,-50%) rotate(0deg)',
      'left:80cqw;top:6cqw;width:18cqw;transform:translate(-50%,-50%) rotate(-6deg)',
      'left:50cqw;top:40cqw;width:22cqw;transform:translate(-50%,-50%) rotate(15deg)',
      'left:10cqw;top:70cqw;width:11cqw;transform:translate(-50%,-50%) rotate(0deg)',
    ]);
    expect(items[0].querySelector('path')?.getAttribute('fill')).toBe(DECOR_PRINT.light.accent);
    expect(items[1].querySelector('text')?.textContent).toBe('IMPORTANT');
    // Les styles du calque : la colonne est le repère des longueurs en `cqw`.
    expect(text).toMatch(/\.doc-body \{[^}]*container-type: inline-size/);
    expect(text).not.toMatch(/var\(--bg-elev\)|currentColor|color-mix/);
  });

  it('une image posée deux fois n’est écrite qu’une fois ; une image perdue est dite', async () => {
    const result = await exportPage(page(), 'html');
    const text = await result.data.text();
    expect(text.split(STICKER_BASE64)).toHaveLength(2);
    expect(html(text).querySelectorAll('svg.decor use')).toHaveLength(2);
    expect(result.missingDecorations).toBe(1);
  });

  it('un document sans décoration s’exporte comme avant, au caractère près', async () => {
    const before = docToHtml('📝 Courses', PLAIN);
    expect(await (await exportPage(page(PLAIN), 'html')).data.text()).toBe(before);
    expect(before).not.toMatch(/doc-body|decor-layer/);
  });
});

describe('décorations d’un document : sorties qui ne les reprennent pas', () => {
  it('impression : la feuille n’a pas la mise en page de l’écran, elles n’y sont pas posées', async () => {
    const { html: text, missingDecorations } = await printableHtml(page());
    expect(text).not.toMatch(/class="decor|doc-body/);
    expect(text).toBe((await printableHtml(page(PLAIN))).html);
    // Rien n'a été lu : rien ne manque « par accident », tout est annoncé par l'avis.
    expect(missingDecorations).toBe(0);
  });

  it('Markdown : le texte seul', async () => {
    const text = await (await exportPage(page(), 'markdown')).data.text();
    expect(text).toBe(await (await exportPage(page(PLAIN), 'markdown')).data.text());
  });

  it('la fenêtre d’export sait combien de décorations ces sorties laissent', () => {
    expect(unplacedDecorations(page())).toBe(5);
    expect(unplacedDecorations(page(PLAIN))).toBe(0);
    // Un carnet les reprend dans toutes ses sorties : pas d'avis.
    expect(
      unplacedDecorations(makePage('notebook', { pages: [{ id: 'p', decorations: DECORATIONS }] })),
    ).toBe(0);
  });

  it('fiches d’une base : leurs décorations sont comptées, aucune sortie ne les reprend', () => {
    const database = makePage('database', {
      properties: [],
      rows: [
        { id: 'r1', cells: {}, content: DOC },
        { id: 'r2', cells: {}, content: PLAIN },
        { id: 'r3', cells: {} },
      ],
    });
    expect(unplacedDecorations(database)).toBe(5);
  });
});

describe('ce qui n’a pas été repris est dit', () => {
  it('après une impression depuis le menu de la page : les décorations du document', () => {
    reportPrinted(page(), { missingDecorations: 0, missingPdfPages: 0 });
    expect(toasts()).toEqual([
      'Imprimé sans les 5 décorations de la page : une feuille imprimée a sa propre mise en page.',
    ]);
  });

  it('image introuvable : dite après l’export ou l’impression, au singulier comme au pluriel', () => {
    reportMissingDecorations(1);
    reportMissingDecorations(3);
    expect(toasts()).toEqual([
      '1 décoration manque : son image est introuvable.',
      '3 décorations manquent : leur image est introuvable.',
    ]);
  });

  it('rien à dire : aucun message', () => {
    reportMissingDecorations(0);
    reportPrinted(page(PLAIN), { missingDecorations: 0, missingPdfPages: 0 });
    expect(toasts()).toEqual([]);
  });
});
