import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_TEMPLATES } from '@/features/whiteboard/activeBoard';
import { boardTemplate, boardTemplateContent, groupBox } from '@/features/whiteboard/templates';
import { TEMPLATES } from '@/features/templates/catalog';
import { instantiate } from '@/features/templates/instantiate';
import { LANGUAGES } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { getFullPage } from './fullPage';
import { exportPage } from './index';
import { pngPreview, sceneSize } from './whiteboard';

/*
 * Exports d'un tableau né de chaque modèle (ADR 0023 § 8, lot W1.8) : rien ne manque, une page de
 * PDF par cadre. Devant jsdom, comme `whiteboardExport.test.ts` ; le PNG, qui demande un vrai
 * canevas, se juge ici sur sa scène (ce qui sera peint) et dans Chromium (PR du lot). Un modèle
 * n'a pas d'image : aucune pièce jointe ne doit être demandée, donc `fetch` échoue s'il l'est.
 */

const WHOLE = { kind: 'board' } as const;
/**
 * Le texte d'un SVG d'une seule traite, sans espaces : un texte s'y coupe en lignes aux espaces et
 * après un trait d'union (« meeting-free »), et doit se retrouver entier, dans l'ordre.
 */
const textOf = (svg: string) =>
  svg
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, '');
const packed = (text: string) => text.replace(/\s+/g, '');

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal('fetch', async () => {
    throw new Error('aucune pièce jointe à lire');
  });
});
afterEach(() => {
  useLanguageStore.setState({ language: 'fr' });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(BOARD_TEMPLATES)('exports d’un tableau né du modèle « %s »', (id) => {
  /** La page que crée le catalogue, relue en entier comme le fait la fenêtre d'export. */
  const born = async () => {
    const template = TEMPLATES.find((entry) => entry.id === id)!;
    return getFullPage((await instantiate(template.build(), null)).id);
  };

  it('SVG : chaque texte y est en entier, dans les trois langues', async () => {
    for (const { code } of LANGUAGES) {
      useLanguageStore.setState({ language: code });
      const result = await exportPage(await born(), 'svg');
      expect(result.missingImages ?? 0).toBe(0);
      const text = textOf(await result.data.text());
      for (const object of boardTemplate(id))
        expect(text, `${id} (${code}) « ${object.text} »`).toContain(packed(object.text));
    }
  });

  it('PDF : une page par cadre, à sa taille, puis le tableau entier pour le titre', async () => {
    const result = await exportPage(await born(), 'pdf');
    const pdf = await PDFDocument.load(new Uint8Array(await result.data.arrayBuffer()));
    const frames = boardTemplate(id).filter((object) => object.kind === 'frame');
    // Le titre du tableau est hors des cadres : la dernière page montre tout.
    expect(pdf.getPageCount()).toBe(frames.length + 1);
    const pages = pdf.getPages().map((page) => page.getSize());
    // Un cadre par page, tous de la même taille ; 1 unité du plan fait 0,75 point.
    for (const size of pages.slice(0, -1)) {
      expect(size.width).toBeCloseTo(frames[0].width * 0.75);
      expect(size.height).toBeGreaterThanOrEqual(frames[0].height! * 0.75 - 0.01);
    }
    expect(pages.at(-1)!.width).toBeGreaterThan(pages[0].width);
    expect(result.missingImages ?? 0).toBe(0);
  });

  it('PNG : la scène peinte porte chaque texte et couvre tout le modèle', () => {
    const scene = pngPreview(boardTemplateContent(id), WHOLE);
    const painted = JSON.stringify(scene);
    for (const object of boardTemplate(id))
      for (const word of object.text.split(/[\s-]+/)) expect(painted).toContain(word);
    const box = groupBox(boardTemplate(id))!;
    const size = sceneSize(scene);
    expect(size.width).toBeGreaterThanOrEqual(box.x1 - box.x0);
    expect(size.height).toBeGreaterThanOrEqual(box.y1 - box.y0);
  });
});
