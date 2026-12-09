// @vitest-environment node
// Liens d'un PDF de fond (#562), lus par le vrai pdf.js sur des PDF fabriqués pour l'essai
// (`test-fixtures/pdfMaker.ts`) : ce que pdf.js rend pour un lien change d'une version à l'autre,
// un faux document ne le montrerait pas.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { NotebookPage } from '@/lib/types';
import { movePage, removePage } from './notebookPages';
import { pdfFrame, type PdfBackground } from './pdfBackground';
import {
  externalPlace,
  linkAt,
  MAX_PAGE_LINKS,
  MAX_TRAIL,
  notebookPageOf,
  readPageLinks,
  readPdfLinks,
  resolvePdfPage,
  safeExternalUrl,
  shownUrl,
  trailAfter,
  type PdfDestinations,
  type PdfInternalTarget,
  type PdfLink,
  type PdfPages,
} from './pdfLinks';
import { pageSize } from './pageSize';
import { PAGE_HEIGHT, PAGE_WIDTH } from './strokes';
import { makePdf, plannerPdf, type TestPage } from './test-fixtures/pdfMaker';

type Doc = PdfPages & PdfDestinations;

async function open(data: Uint8Array): Promise<Doc> {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return lib.getDocument({ data, verbosity: 0 }).promise;
}

const A4 = { width: 595.28, height: 841.89 };
/** Page de carnet sans taille propre : celle de tous ces essais, écrits avant l'ADR 0022. */
const PLAIN = pageSize(null);
const bg = (page: number, size = A4): PdfBackground => ({ ref: 'planner.pdf', page, ...size });

/** Petit planificateur : une page d'onglets, une page couchée, une page tournée, une dernière page. */
const PAGES: TestPage[] = [
  {
    links: [
      // Écrits dans le désordre : l'ordre de lecture ne dépend pas de celui du fichier.
      { rect: [10, 200, 110, 230], to: { broken: true } },
      { rect: [10, 700, 110, 730], to: { page: 3 } },
      { rect: [120, 700, 220, 730], to: { named: 'fin' } },
      { rect: [230, 700, 330, 730], to: { goTo: 2 } },
      { rect: [10, 600, 110, 630], to: { url: 'https://example.org/agenda?vue=mois' } },
      { rect: [120, 600, 220, 630], to: { url: 'mailto:auteur@example.org' } },
      { rect: [230, 600, 330, 630], to: { url: 'javascript:alert(1)' } },
      { rect: [340, 600, 440, 630], to: { url: 'file:///etc/passwd' } },
      { rect: [10, 500, 110, 530], to: { action: 'NextPage' } },
      { rect: [120, 500, 220, 530], to: { action: 'LastPage' } },
      { rect: [230, 500, 330, 530], to: { action: 'Print' } },
      { rect: [10, 400, 110, 430], to: { index: 1 } },
      { rect: [120, 400, 220, 430], to: { index: 40 } },
      { rect: [230, 400, 330, 430], to: { named: 'absent' } },
      // Dégénéré, puis hors de la page : ni l'un ni l'autre n'est un lien.
      { rect: [10, 300, 10, 300], to: { page: 2 } },
      { rect: [700, 900, 800, 950], to: { page: 2 } },
      // Débordent de la page, en bas à droite puis en haut à gauche : gardés, bornés à elle.
      { rect: [500, -40, 700, 30], to: { page: 2 } },
      { rect: [-50, 800, 60, 900], to: { page: 4 } },
    ],
    extra: ['<< /Type /Annot /Subtype /Text /Rect [200 200 220 220] /Contents (note) >>'],
  },
  { width: 960, height: 540, links: [{ rect: [0, 0, 96, 54], to: { page: 1 } }] },
  { rotate: 90, links: [{ rect: [0, 0, 100, 50], to: { page: 1 } }] },
  {},
];

let doc: Doc;
let first: PdfLink[];
beforeAll(async () => {
  doc = await open(makePdf(PAGES, { fin: 4 }));
  first = await readPageLinks(doc, bg(1), PLAIN);
});

const targets = () => first.map((l) => l.target);

describe('liens d’une page PDF, lus par pdf.js (#562)', () => {
  it('garde les liens internes et sortants, dans l’ordre de lecture ; écarte le reste', () => {
    expect(targets().map((t) => t.kind)).toEqual([
      // Le lien qui déborde en haut à gauche.
      'dest',
      // Ligne des onglets : trois destinations.
      'dest',
      'dest',
      'dest',
      // Ligne des liens sortants : `javascript:` et `file:` n'y sont pas.
      'url',
      'url',
      // Actions du lecteur : « Print » n'est pas une navigation.
      'action',
      'action',
      // Destinations par index, par nom inconnu, puis vers un objet qui n'est pas une page.
      'dest',
      'dest',
      'dest',
      'dest',
      // Le lien qui déborde en bas à droite.
      'dest',
    ]);
    expect(targets().filter((t) => t.kind === 'url')).toEqual([
      { kind: 'url', url: 'https://example.org/agenda?vue=mois' },
      { kind: 'url', url: 'mailto:auteur@example.org' },
    ]);
    // La note (annotation « Text ») et les zones dégénérée ou hors page ne sont pas des liens.
    expect(first).toHaveLength(13);
    expect(new Set(first.map((l) => l.id)).size).toBe(first.length);
  });

  it('place chaque zone sur la page du carnet, en unités de page', () => {
    // A4 remplit la page (à un dixième d'unité près, `pdfFrame`) : 10 pt à gauche, 730 pt du
    // bas → en haut à gauche.
    const frame = pdfFrame(A4);
    const k = frame.width / A4.width;
    expect(k).toBeCloseTo(PAGE_WIDTH / A4.width, 2);
    expect(first[1].rect.x).toBeCloseTo(frame.x + 10 * k, 1);
    expect(first[1].rect.y).toBeCloseTo(frame.y + (A4.height - 730) * k, 1);
    expect(first[1].rect.width).toBeCloseTo(100 * k, 1);
    expect(first[1].rect.height).toBeCloseTo(30 * k, 1);
  });

  it('borne à la page PDF un lien qui en déborde', () => {
    const frame = pdfFrame(A4);
    const k = frame.width / A4.width;
    // En haut à gauche : la zone commence au coin de la page.
    const topLeft = first[0].rect;
    expect(topLeft.x).toBeCloseTo(frame.x, 5);
    expect(topLeft.y).toBeCloseTo(frame.y, 5);
    expect(topLeft.width).toBeCloseTo(60 * k, 1);
    expect(topLeft.height).toBeCloseTo((A4.height - 800) * k, 1);
    // En bas à droite : elle s'arrête au coin opposé.
    const bottomRight = first.at(-1)!.rect;
    expect(bottomRight.x + bottomRight.width).toBeCloseTo(frame.x + frame.width, 5);
    expect(bottomRight.y + bottomRight.height).toBeCloseTo(frame.y + frame.height, 5);
    expect(bottomRight.width).toBeCloseTo((A4.width - 500) * k, 1);
    expect(bottomRight.height).toBeCloseTo(30 * k, 1);
  });

  it('suit la place d’une page couchée : en haut de la page, sur toute la largeur', async () => {
    const slide = { width: 960, height: 540 };
    const [link] = await readPageLinks(doc, bg(2, slide), PLAIN);
    const frame = pdfFrame(slide);
    // Coin bas gauche du PDF : en bas à gauche du cadre, pas de la page du carnet.
    expect(link.rect.x).toBeCloseTo(0, 1);
    expect(link.rect.width).toBeCloseTo(PAGE_WIDTH / 10, 1);
    expect(link.rect.y + link.rect.height).toBeCloseTo(frame.height, 1);
    expect(link.rect.y + link.rect.height).toBeLessThan(PAGE_HEIGHT / 2);
  });

  // ADR 0022 §5 : les liens se placent par la même fonction que le fond (`pdfFrame`), dans la
  // page qui le porte, à sa taille.
  it('suit la taille de la page du carnet : une page ajustée à sa diapositive', async () => {
    const slide = { width: 960, height: 540 };
    const page = pageSize({ size: slide });
    const [link] = await readPageLinks(doc, bg(2, slide), page);
    // Le PDF remplit la page (562,5 unités de haut) : le coin bas gauche du PDF est celui de la page.
    expect(link.rect.x).toBeCloseTo(0, 1);
    expect(link.rect.width).toBeCloseTo(PAGE_WIDTH / 10, 1);
    expect(link.rect.height).toBeCloseTo(page.height / 10, 1);
    expect(link.rect.y + link.rect.height).toBeCloseTo(page.height, 1);
  });

  it('un PDF en portrait dans une page en paysage : les liens suivent le cadre centré', async () => {
    const page = pageSize({ size: { width: A4.height, height: A4.width } });
    const frame = pdfFrame(A4, page);
    expect(frame).toEqual({ x: 250, y: 0, width: 500, height: 707.1 });
    const links = await readPageLinks(doc, bg(1), page);
    expect(links).toHaveLength(first.length);
    // Chaque zone est celle de la page sans taille, réduite et décalée avec le cadre (au dixième
    // d'unité près : les deux cadres sont arrondis au dixième).
    const plain = pdfFrame(A4);
    const k = frame.width / plain.width;
    links.forEach((link, i) => {
      expect(link.rect.x).toBeCloseTo(frame.x + (first[i].rect.x - plain.x) * k, 1);
      expect(link.rect.y).toBeCloseTo(frame.y + (first[i].rect.y - plain.y) * k, 1);
      expect(link.rect.width).toBeCloseTo(first[i].rect.width * k, 1);
      // Aucune zone ne sort de la page.
      expect(link.rect.y + link.rect.height).toBeLessThanOrEqual(page.height + 0.01);
    });
  });

  it('suit la rotation de la page', async () => {
    // Page A4 tournée de 90° : affichée couchée (842 × 595), le coin bas gauche passe en haut à gauche.
    const turned = { width: A4.height, height: A4.width };
    const [link] = await readPageLinks(doc, bg(3, turned), PLAIN);
    const k = PAGE_WIDTH / turned.width;
    expect(link.rect.x).toBeCloseTo(0, 1);
    expect(link.rect.y).toBeCloseTo(0, 1);
    expect(link.rect.width).toBeCloseTo(50 * k, 1);
    expect(link.rect.height).toBeCloseTo(100 * k, 1);
  });

  it('une page sans lien, des annotations illisibles : aucun lien, aucune erreur', async () => {
    expect(await readPageLinks(doc, bg(4), PLAIN)).toEqual([]);
    const view = { width: 595, height: 842 };
    const same = (x: number, y: number) => [x, y];
    expect(readPdfLinks(null, view, same, A4, PLAIN)).toEqual([]);
    const tab = { subtype: 'Link', rect: [0, 0, 50, 50], dest: 'a' };
    expect(readPdfLinks([tab], view, same, A4, PLAIN)).toHaveLength(1);
    // Page sans taille (PDF abîmé) : aucune zone ne peut être placée.
    expect(readPdfLinks([tab], { width: 0, height: 842 }, same, A4, PLAIN)).toEqual([]);
    expect(readPdfLinks([tab], { width: 595, height: 0 }, same, A4, PLAIN)).toEqual([]);
    // Un champ de formulaire peut porter une adresse : ce n'est pas un lien pour autant.
    expect(
      readPdfLinks(
        [{ ...tab, subtype: 'Widget', url: 'https://example.org/' }],
        view,
        same,
        A4,
        PLAIN,
      ),
    ).toEqual([]);
    expect(readPdfLinks([null, 3, { subtype: 'Link' }], view, same, A4, PLAIN)).toEqual([]);
    // Un lien qui mène quelque part, mais sans zone.
    expect(readPdfLinks([{ subtype: 'Link', dest: 'a' }], view, same, A4, PLAIN)).toEqual([]);
    expect(
      readPdfLinks([{ subtype: 'Link', rect: [0, 0, NaN, 10], dest: 'a' }], view, same, A4, PLAIN),
    ).toEqual([]);
    expect(
      readPdfLinks(
        [{ subtype: 'Link', rect: [0, 0, 50, 50], dest: 'a' }],
        view,
        () => [],
        A4,
        PLAIN,
      ),
    ).toEqual([]);
    // Une ligne sans hauteur, une colonne sans largeur : rien à viser.
    expect(readPdfLinks([{ ...tab, rect: [0, 40, 50, 40] }], view, same, A4, PLAIN)).toEqual([]);
    expect(readPdfLinks([{ ...tab, rect: [40, 0, 40, 50] }], view, same, A4, PLAIN)).toEqual([]);
    // Une destination vide ne mène nulle part : pas de lien à montrer.
    expect(readPdfLinks([{ ...tab, dest: [] }], view, same, A4, PLAIN)).toEqual([]);
    // Un rectangle qui n'est pas un tableau, même avec des cases numérotées.
    expect(
      readPdfLinks(
        [{ ...tab, rect: { 0: 0, 1: 0, 2: 50, 3: 50, length: 4 } }],
        view,
        same,
        A4,
        PLAIN,
      ),
    ).toEqual([]);
    // Une adresse refusée ne retombe pas sur la destination que porte aussi l'annotation.
    expect(readPdfLinks([{ ...tab, url: 'javascript:alert(1)' }], view, same, A4, PLAIN)).toEqual(
      [],
    );
  });

  it('une annotation citée deux fois n’est qu’un lien ; les identifiants ne se heurtent pas', () => {
    const view = { width: 595, height: 842 };
    const same = (x: number, y: number) => [x, y];
    const tab = { subtype: 'Link', id: '12R', rect: [0, 0, 50, 50], dest: 'a' };
    const links = readPdfLinks(
      [
        tab,
        tab,
        // Sans identifiant (rang 2), puis un identifiant égal à l'ancien repli (« link-2 »).
        { subtype: 'Link', rect: [100, 0, 150, 50], dest: 'b' },
        { subtype: 'Link', id: 'link-2', rect: [200, 0, 250, 50], dest: 'c' },
      ],
      view,
      same,
      A4,
      PLAIN,
    );
    expect(links.map((l) => l.target)).toEqual(
      ['a', 'b', 'c'].map((dest) => ({ kind: 'dest', dest })),
    );
    expect(new Set(links.map((l) => l.id)).size).toBe(3);
  });

  it('borne le nombre de liens d’une page', () => {
    const many = Array.from({ length: MAX_PAGE_LINKS + 500 }, (_, i) => ({
      subtype: 'Link',
      id: `a${i}`,
      rect: [i % 500, 0, (i % 500) + 20, 20],
      dest: 'a',
    }));
    const links = readPdfLinks(many, { width: 595, height: 842 }, (x, y) => [x, y], A4, PLAIN);
    expect(links).toHaveLength(MAX_PAGE_LINKS);
  });
});

describe('page visée par un lien interne (#562)', () => {
  // Le premier lien lu est celui qui déborde en haut à gauche : les onglets viennent après.
  const pageOf = (index: number, from = 1) =>
    resolvePdfPage(doc, targets()[index + 1] as PdfInternalTarget, from);

  it('destination explicite, nommée, par action GoTo ou par index', async () => {
    expect(await pageOf(0)).toBe(3);
    expect(await pageOf(1)).toBe(4);
    expect(await pageOf(2)).toBe(2);
    expect(await pageOf(7)).toBe(2);
  });

  it('actions du lecteur, depuis la page où est le lien', async () => {
    expect(await pageOf(5, 1)).toBe(2);
    expect(await pageOf(6, 1)).toBe(4);
    // Page suivante depuis la dernière : il n'y en a pas.
    expect(await pageOf(5, 4)).toBeNull();
    expect(await resolvePdfPage(doc, { kind: 'action', action: 'PrevPage' }, 1)).toBeNull();
    expect(await resolvePdfPage(doc, { kind: 'action', action: 'FirstPage' }, 3)).toBe(1);
  });

  it('destination introuvable : aucune page, jamais une autre à la place', async () => {
    // Index hors du fichier, nom inconnu, référence vers un objet qui n'est pas une page.
    expect(await pageOf(8)).toBeNull();
    expect(await pageOf(9)).toBeNull();
    expect(await pageOf(10)).toBeNull();
    expect(await resolvePdfPage(doc, { kind: 'dest', dest: [] }, 1)).toBeNull();
    expect(await resolvePdfPage(doc, { kind: 'dest', dest: [{ name: 'Fit' }] }, 1)).toBeNull();
  });

  it('une référence incomplète n’est pas demandée à pdf.js', async () => {
    // Un document qui rend une page pour n'importe quelle référence : seule la garde décide.
    const lenient: PdfDestinations = {
      numPages: 4,
      getDestination: async () => null,
      getPageIndex: async () => 2,
    };
    expect(await resolvePdfPage(lenient, { kind: 'dest', dest: [{ num: 8, gen: 0 }] }, 1)).toBe(3);
    expect(await resolvePdfPage(lenient, { kind: 'dest', dest: [{ num: 8 }] }, 1)).toBeNull();
    expect(
      await resolvePdfPage(lenient, { kind: 'dest', dest: [{ num: 8, gen: '0' }] }, 1),
    ).toBeNull();
    expect(
      await resolvePdfPage(lenient, { kind: 'dest', dest: [{ num: 8.5, gen: 0 }] }, 1),
    ).toBeNull();
  });

  it('PDF abîmé : pdf.js échoue, la page reste introuvable sans erreur', async () => {
    const broken: PdfDestinations = {
      numPages: 4,
      getDestination: () => Promise.reject(new Error('xref')),
      getPageIndex: () => Promise.reject(new Error('xref')),
    };
    expect(await resolvePdfPage(broken, { kind: 'dest', dest: 'fin' }, 1)).toBeNull();
    expect(
      await resolvePdfPage(broken, { kind: 'dest', dest: [{ num: 8, gen: 0 }] }, 1),
    ).toBeNull();
  });
});

describe('planificateur de 100 000 liens (#562)', () => {
  it('ne lit que les liens de la page demandée', async () => {
    const planner = await open(plannerPdf(500, 200));
    const getPage = vi.spyOn(planner, 'getPage');
    const links = await readPageLinks(planner, bg(250), PLAIN);
    // Une seule page demandée à pdf.js, et ses 200 liens seulement : pas les 100 000 du fichier.
    expect(getPage.mock.calls).toEqual([[250]]);
    expect(links).toHaveLength(200);
    // Les cibles sont réparties dans tout le fichier : chacune se résout à l'appui.
    const pages = await Promise.all(
      links.slice(0, 5).map((l) => resolvePdfPage(planner, l.target as PdfInternalTarget, 250)),
    );
    expect(pages).toEqual([251, 268, 285, 302, 319]);
  }, 60_000);
});

describe('page du carnet qui porte une page du PDF (#562)', () => {
  const page = (id: string, pdfPage?: number, ref = 'planner.pdf'): NotebookPage => ({
    id,
    strokes: [],
    ...(pdfPage ? { pdf: { ref, page: pdfPage, ...A4 } } : {}),
  });
  const notebook = {
    paper: 'blank' as const,
    pages: [page('garde'), page('a', 1), page('b', 2), page('c', 3), page('d', 4)],
  };

  it('la trouve par son fond, pas par son rang', () => {
    expect(notebookPageOf(notebook.pages, 'planner.pdf', 3, 1)).toBe(3);
    // Une page vierge en tête décale tout : la page 1 du PDF est la deuxième du carnet.
    expect(notebookPageOf(notebook.pages, 'planner.pdf', 1, 4)).toBe(1);
  });

  it('la retrouve après un réordonnancement', () => {
    const moved = movePage(notebook, 'c', 0);
    expect(moved.pages.map((p) => p.id)).toEqual(['c', 'garde', 'a', 'b', 'd']);
    expect(notebookPageOf(moved.pages, 'planner.pdf', 3, 2)).toBe(0);
    expect(notebookPageOf(moved.pages, 'planner.pdf', 4, 0)).toBe(4);
  });

  it('une page supprimée n’est plus portée : -1, pas sa voisine', () => {
    const removed = removePage(notebook, 'c');
    expect(notebookPageOf(removed.pages, 'planner.pdf', 3, 1)).toBe(-1);
    expect(notebookPageOf(removed.pages, 'planner.pdf', 4, 1)).toBe(3);
  });

  it('ne confond pas deux PDF, et prend la copie la plus proche d’un PDF importé deux fois', () => {
    const two = [...notebook.pages, page('x', 3, 'autre.pdf'), page('e', 3), page('f', 4)];
    expect(notebookPageOf(two, 'autre.pdf', 3, 0)).toBe(5);
    expect(notebookPageOf(two, 'autre.pdf', 4, 0)).toBe(-1);
    // Page 3 du planificateur : aux index 3 et 6. Depuis la fin du carnet, la seconde copie.
    expect(notebookPageOf(two, 'planner.pdf', 3, 1)).toBe(3);
    expect(notebookPageOf(two, 'planner.pdf', 3, 7)).toBe(6);
    // À égale distance (index 3 et 5, depuis 4) : la première du carnet.
    const tie = [...notebook.pages, page('e', 3)];
    expect(notebookPageOf(tie, 'planner.pdf', 3, 4)).toBe(3);
  });

  it('ignore un fond illisible', () => {
    const odd = [{ id: 'z', pdf: { ref: 'planner.pdf', page: '3' } } as NotebookPage];
    expect(notebookPageOf(odd, 'planner.pdf', 3, 0)).toBe(-1);
  });
});

describe('lien visé par un appui (#562)', () => {
  const link = (id: string, x: number, y: number, width: number, height: number): PdfLink => ({
    id,
    rect: { x, y, width, height },
    target: { kind: 'dest', dest: id },
  });
  // Deux cases de calendrier étroites côte à côte, et un grand onglet plus bas.
  const cells = [link('lundi', 100, 100, 20, 20), link('mardi', 124, 100, 20, 20)];
  const tab = link('onglet', 100, 300, 200, 80);
  const all = [...cells, tab];

  it('dans une zone : ce lien, quel que soit le pointeur', () => {
    expect(linkAt(all, { x: 110, y: 110 })?.id).toBe('lundi');
    expect(linkAt(all, { x: 130, y: 110 }, 44)?.id).toBe('mardi');
  });

  it('à la souris, à côté d’une zone : rien', () => {
    expect(linkAt(all, { x: 95, y: 110 })).toBeNull();
    expect(linkAt(all, { x: 122, y: 110 })).toBeNull();
  });

  it('au doigt, une petite zone est élargie à 44 unités, pas au-delà', () => {
    // 12 unités de marge de chaque côté d'une zone de 20.
    expect(linkAt(all, { x: 90, y: 110 }, 44)?.id).toBe('lundi');
    expect(linkAt(all, { x: 110, y: 90 }, 44)?.id).toBe('lundi');
    expect(linkAt(all, { x: 86, y: 110 }, 44)).toBeNull();
  });

  it('entre deux petites zones, la plus proche l’emporte', () => {
    expect(linkAt(all, { x: 121, y: 110 }, 44)?.id).toBe('lundi');
    expect(linkAt(all, { x: 123, y: 110 }, 44)?.id).toBe('mardi');
  });

  it('une zone déjà grande n’est pas élargie', () => {
    expect(linkAt(all, { x: 200, y: 290 }, 44)).toBeNull();
    expect(linkAt(all, { x: 200, y: 310 }, 44)?.id).toBe('onglet');
  });

  it('deux zones qui se recouvrent : la plus petite', () => {
    const inner = link('jour', 120, 320, 30, 30);
    expect(linkAt([tab, inner], { x: 130, y: 330 })?.id).toBe('jour');
    expect(linkAt([inner, tab], { x: 130, y: 330 })?.id).toBe('jour');
  });
});

describe('fil du retour (#562)', () => {
  it('garde les dernières pages quittées, dans l’ordre, et oublie les plus anciennes', () => {
    let trail = trailAfter([], { pageId: 'p0', offset: 0 });
    expect(trail).toEqual([{ pageId: 'p0', offset: 0 }]);
    for (let i = 1; i <= MAX_TRAIL + 5; i++)
      trail = trailAfter(trail, { pageId: `p${i}`, offset: i });
    expect(trail).toHaveLength(MAX_TRAIL);
    expect(trail.at(-1)).toEqual({ pageId: `p${MAX_TRAIL + 5}`, offset: MAX_TRAIL + 5 });
    expect(trail[0].pageId).toBe('p6');
  });
});

describe('adresse d’un lien sortant (#562)', () => {
  it('n’accepte que le Web et le courriel', () => {
    expect(safeExternalUrl('https://example.org/a b')).toBe('https://example.org/a%20b');
    expect(safeExternalUrl('http://example.org')).toBe('http://example.org/');
    expect(safeExternalUrl('mailto:a@example.org')).toBe('mailto:a@example.org');
    // Courriel : les destinataires seulement, sans copie cachée, sujet, corps ni pièce jointe.
    expect(
      safeExternalUrl('mailto:a@example.org,b@example.org?bcc=c@evil.example&body=x&attach=/etc'),
    ).toBe('mailto:a@example.org,b@example.org');
    // Adresses locales : permises, la confirmation montre l'hôte.
    expect(safeExternalUrl('http://localhost:8080/a')).toBe('http://localhost:8080/a');
    expect(safeExternalUrl('http://127.0.0.1/a')).toBe('http://127.0.0.1/a');
    expect(safeExternalUrl('http://[::1]/a')).toBe('http://[::1]/a');
    for (const url of [
      // Des identifiants se lisent comme le site, mais ne le sont pas.
      'https://banque.exemple@evil.exemple/login',
      'https://user:secret@example.org/',
      'https://:secret@example.org/',
      `https://www.banque.exemple${'.connexion-securisee'.repeat(12)}@evil.exemple/login`,
      'mailto:?bcc=c@evil.example',
      'tel:+33123456789',
      'sms:+33123456789',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<script>',
      'inkoi://page/1',
      'ftp://example.org/a',
      'example.org',
      '',
      `https://example.org/${'a'.repeat(2100)}`,
      undefined,
      42,
    ])
      expect(safeExternalUrl(url), String(url).slice(0, 40)).toBeNull();
  });

  it('est montrée entière, coupée seulement si elle est très longue', () => {
    expect(shownUrl('https://example.org/agenda')).toBe('https://example.org/agenda');
    const long = `https://example.org/${'a'.repeat(400)}`;
    expect(shownUrl(long)).toBe(`${long.slice(0, 240)}…`);
    expect(shownUrl(long, 30)).toBe('https://example.org/aaaaaaaaaa…');
  });

  it('une coupure ne cache jamais l’hôte', () => {
    const host = `www.banque.exemple${'.connexion-securisee'.repeat(12)}.evil.exemple`;
    const url = safeExternalUrl(`https://${host}/login?x=${'a'.repeat(300)}`)!;
    for (const max of [240, 80, 10]) {
      const shown = shownUrl(url, max);
      expect(shown.startsWith(`https://${host}`), String(max)).toBe(true);
      expect(shown.endsWith('…')).toBe(true);
    }
    expect(shownUrl(url, 80)).toBe(`https://${host}…`);
    // Un courriel, réduit à ses destinataires, n'est jamais coupé.
    const mail = `mailto:${'a'.repeat(100)}@example.org`;
    expect(shownUrl(mail, 20)).toBe(mail);
  });

  it('dit où mène le lien : l’hôte entier, ou les destinataires', () => {
    expect(externalPlace('https://example.org:8443/a?b')).toEqual({
      mail: false,
      place: 'example.org:8443',
    });
    // Un nom international est montré en punycode : un « а » cyrillique ne passe pas pour un « a ».
    expect(externalPlace(safeExternalUrl('https://exаmple.org/')!).place).toBe(
      'xn--exmple-4nf.org',
    );
    expect(externalPlace('http://[::1]/').place).toBe('[::1]');
    expect(externalPlace(safeExternalUrl('mailto:a@example.org?cc=b@example.org')!)).toEqual({
      mail: true,
      place: 'a@example.org',
    });
  });
});
