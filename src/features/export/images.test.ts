// Images des documents en pièces jointes dans les exports (ADR 0020 §3, lot M1.2) : le lecteur
// d'image commun, puis un test par format. Une image en pièce jointe sort comme la même image
// incorporée (`data:`) ; une pièce jointe absente laisse son texte de remplacement.
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { docToMarkdown } from './markdown';
import { pageToHtml } from './html';
import { imageParts, withAttachmentImages, withPageImages } from './images';
import { exportPage } from './index';
import { docToPdfDefinition } from './pdf';
import type { PMNode } from './prosemirror';
import { makePage } from './test-fixtures';

// Adresse d'une pièce jointe : le moteur en donne une à tout identifiant bien formé (le fichier
// peut manquer sur le disque), sauf à `UNKNOWN`, qu'il ne connaît pas (moteur de démonstration).
vi.mock('@/lib/useAttachmentUrl', () => ({
  resolveAttachmentUrl: async (id: string) => {
    if (id.startsWith('33333333')) throw new Error('invalidAttachment');
    return `asset://localhost/attachments/${id}`;
  },
}));

/** PNG de 2 × 2 pixels, opaque (RVB) : Word et pdfmake l'intègrent tel quel. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGM8UWHDwMDAxMDAwMDAAAAShgGAk/JDYAAAAABJRU5ErkJggg==';
const PNG_URL = `data:image/png;base64,${PNG_BASE64}`;
const PNG_BYTES = Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0));

const PHOTO = '11111111-1111-4111-8111-111111111111.png';
/** Fichier absent du disque : l'adresse existe, la lecture échoue. */
const ABSENT = '22222222-2222-4222-8222-222222222222.png';
/** Pièce jointe inconnue du moteur. */
const UNKNOWN = '33333333-3333-4333-8333-333333333333.png';

const files = new Map<string, Blob>();
const fetched: string[] = [];

beforeEach(() => {
  files.clear();
  fetched.length = 0;
  files.set(PHOTO, new Blob([PNG_BYTES], { type: 'image/png' }));
  vi.stubGlobal('fetch', async (url: string) => {
    const id = url.slice(url.lastIndexOf('/') + 1);
    fetched.push(id);
    const blob = files.get(id);
    return blob
      ? { ok: true, blob: async () => blob }
      : { ok: false, status: 500, blob: async () => new Blob(['introuvable']) };
  });
});

afterEach(() => vi.unstubAllGlobals());

const text = (value: string): PMNode => ({ type: 'text', text: value });
const p = (value: string): PMNode => ({ type: 'paragraph', content: [text(value)] });
const image = (attrs: Record<string, unknown>): PMNode => ({ type: 'image', attrs });
const doc = (...content: PMNode[]): PMNode => ({ type: 'doc', content });

const LOOK = { alt: 'Phare', caption: 'Au large', width: 60, ratio: 0.5 };

/** Le même document, l'image en pièce jointe ou incorporée. */
const attached = doc(p('Avant'), image({ attachment: PHOTO, ...LOOK }), p('Après'));
const embedded = doc(p('Avant'), image({ src: PNG_URL, ...LOOK }), p('Après'));
/** Deux pièces jointes introuvables (fichier absent, identifiant inconnu), entre deux textes. */
const missing = doc(
  p('Avant'),
  image({ attachment: ABSENT, alt: 'Photo perdue', caption: 'Jamais retrouvée', width: 50 }),
  image({ attachment: UNKNOWN }),
  p('Après'),
);

const exported = async (content: PMNode, format: 'markdown' | 'html') =>
  (await exportPage(makePage('document', content, 'Voyage', null), format)).data.text();

describe("lecteur d'image des exports", () => {
  it('pièce jointe d’abord, adresse en secours, identifiant invalide jamais lu', async () => {
    const read = vi.fn(async (id: string) => {
      if (id !== PHOTO) throw new Error('absente');
      return new Blob([PNG_BYTES], { type: 'image/png' });
    });
    const content = doc(
      image({ attachment: PHOTO, src: 'https://exemple.org/secours.png', alt: 'A' }),
      image({ attachment: ABSENT, src: 'https://exemple.org/secours.png', alt: 'B' }),
      image({ attachment: '../secret.png', src: PNG_URL, alt: 'C' }),
      image({ attachment: '../secret.png', alt: 'D' }),
      image({ src: 'https://exemple.org/photo.jpg', alt: 'E' }),
      image({}),
    );
    const out = (await withAttachmentImages(content, { read })) as PMNode;
    const parts = out.content!.map(imageParts);
    expect(parts.map((part) => part?.src)).toEqual([
      PNG_URL,
      'https://exemple.org/secours.png',
      PNG_URL,
      null,
      'https://exemple.org/photo.jpg',
      undefined,
    ]);
    // Bloc image vide : rien à exporter ; identifiant invalide sans adresse : texte de remplacement.
    expect(parts[5]).toBeNull();
    expect(parts[3]).toMatchObject({ src: null, alt: 'D' });
    // L'identifiant refusé n'a jamais été demandé, et il reste dans le document.
    expect(read.mock.calls.map(([id]) => id).sort()).toEqual([PHOTO, ABSENT].sort());
    expect(out.content![3].attrs).toEqual({ attachment: '../secret.png', alt: 'D' });
    // Sans lecture préalable, une pièce jointe compte comme absente : jamais un chemin.
    expect(imageParts(image({ attachment: PHOTO, alt: 'Phare' }))).toMatchObject({ src: null });
  });

  it('légende, largeur et proportions gardées', async () => {
    const out = (await withAttachmentImages(attached)) as PMNode;
    expect(imageParts(out.content![1])).toEqual({ src: PNG_URL, ...LOOK });
    // Le contenu d'origine n'est pas modifié.
    expect(attached.content![1].attrs).toEqual({ attachment: PHOTO, ...LOOK });
  });

  it('une pièce jointe citée plusieurs fois est lue une fois, quatre lectures de front au plus', async () => {
    const ids = Array.from(
      { length: 50 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}.png`,
    );
    let running = 0;
    let peak = 0;
    const read = vi.fn(async () => {
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return new Blob([PNG_BYTES], { type: 'image/png' });
    });
    const content = doc(
      ...ids.map((attachment) => image({ attachment })),
      // Dans une colonne, et deux fois la même.
      { type: 'columns', content: [{ type: 'column', content: [image({ attachment: ids[0] })] }] },
    );
    const out = (await withAttachmentImages(content, { read })) as PMNode;
    expect(read).toHaveBeenCalledTimes(50);
    expect(peak).toBeLessThanOrEqual(4);
    expect(out.content!.slice(0, 50).every((node) => imageParts(node)?.src === PNG_URL)).toBe(true);
    expect(imageParts(out.content![50].content![0].content![0])?.src).toBe(PNG_URL);
  });

  it('seule une image est incorporée ; le type vient du fichier, sinon de l’identifiant', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const read = async (id: string) =>
      id.endsWith('.pdf')
        ? new Blob(['%PDF-1.7'], { type: 'application/pdf' })
        : id.endsWith('.svg')
          ? new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
          : id.startsWith('vide')
            ? new Blob([], { type: 'image/png' })
            : new Blob([PNG_BYTES]);
    const out = (await withAttachmentImages(
      doc(
        image({ attachment: 'notes.pdf', alt: 'Pas une image' }),
        image({ attachment: 'sans-type.png' }),
        image({ attachment: 'dessin.svg' }),
        image({ attachment: 'vide.png' }),
      ),
      { read },
    )) as PMNode;
    const [pdf, untyped, drawing, empty] = out.content!.map(imageParts);
    expect(pdf).toMatchObject({ src: null, alt: 'Pas une image' });
    expect(untyped?.src).toBe(PNG_URL);
    // Type sans ses paramètres : le PDF reconnaît un SVG à `data:image/svg+xml;base64,`.
    expect(drawing?.src).toBe(`data:image/svg+xml;base64,${btoa(svg)}`);
    expect(empty?.src).toBeNull();
  });

  it('Word : sans canevas pour la redessiner, une image garde son format', async () => {
    const read = async () => new Blob(['RIFF....WEBP'], { type: 'image/webp' });
    const out = (await withAttachmentImages(doc(image({ attachment: 'photo.webp' })), {
      read,
      redraw: true,
    })) as PMNode;
    expect(imageParts(out.content![0])?.src).toMatch(/^data:image\/webp;base64,/);
  });

  it('rend le contenu tel quel sans image en pièce jointe', async () => {
    expect(await withAttachmentImages(embedded)).toBe(embedded);
    expect(await withAttachmentImages(null)).toBeNull();
    const page = makePage('document', embedded);
    expect(await withPageImages(page)).toBe(page);
    const sheet = makePage('spreadsheet', { sheets: [] });
    expect(await withPageImages(sheet)).toBe(sheet);
    expect(fetched).toEqual([]);
  });
});

describe('exports avec une image en pièce jointe', () => {
  it('Markdown : image incorporée dans le fichier', async () => {
    const md = await exported(attached, 'markdown');
    expect(md).toContain(`Avant\n\n![Phare](${PNG_URL})\n*Au large*\n\nAprès`);
    expect(md).toBe(await exported(embedded, 'markdown'));
    expect(fetched).toEqual([PHOTO]);
  });

  it('Markdown : pièce jointe absente, texte de remplacement et légende', async () => {
    const md = await exported(missing, 'markdown');
    expect(md).toContain('Avant\n\n🖼 Photo perdue\n*Jamais retrouvée*\n\n🖼 Image\n\nAprès');
    expect(md).not.toContain(ABSENT);
    // Le fichier absent a été demandé ; l'identifiant inconnu du moteur n'a pas d'adresse.
    expect(fetched).toEqual([ABSENT]);
  });

  it('HTML : image incorporée dans le fichier', async () => {
    const html = await exported(attached, 'html');
    expect(html).toContain(
      `<figure style="width: 60%"><img src="${PNG_URL}" alt="Phare"><figcaption>Au large</figcaption></figure>`,
    );
    expect(html).toBe(await exported(embedded, 'html'));
  });

  it('HTML : pièce jointe absente, texte de remplacement et légende', async () => {
    const html = await exported(missing, 'html');
    expect(html).toContain(
      '<figure style="width: 50%"><div class="missing-image">🖼 Photo perdue</div><figcaption>Jamais retrouvée</figcaption></figure>',
    );
    expect(html).toContain('<div class="missing-image">🖼 Image</div>');
    expect(html).toContain('<p>Après</p>');
    expect(html).not.toContain('asset:');
  });

  /** Fichiers d'un `.docx` : le texte du document et ses images. */
  const docx = async (content: PMNode) => {
    const result = await exportPage(makePage('document', content, 'Voyage', null), 'docx');
    const entries = unzipSync(new Uint8Array(await result.data.arrayBuffer()));
    const media = Object.entries(entries).filter(([name]) => name.startsWith('word/media/'));
    return { xml: new TextDecoder().decode(entries['word/document.xml']), media };
  };
  const extent = (xml: string) => /<wp:extent [^>]*>/.exec(xml)?.[0];

  it('Word : octets de la pièce jointe, largeur et proportions', async () => {
    const out = await docx(attached);
    expect(out.media).toHaveLength(1);
    expect(out.media[0][0]).toMatch(/\.png$/);
    expect(out.media[0][1]).toEqual(PNG_BYTES);
    expect(out.xml).toContain('Au large');
    // Mêmes dimensions que pour l'image incorporée : 60 % de la colonne, hauteur = largeur / 2.
    const same = await docx(embedded);
    expect(extent(out.xml)).toBeDefined();
    expect(extent(out.xml)).toBe(extent(same.xml));
    expect(out.media[0][1]).toEqual(same.media[0][1]);
    const [, cx, cy] = /cx="(\d+)" cy="(\d+)"/.exec(extent(out.xml)!)!.map(Number);
    expect(cy / cx).toBeCloseTo(0.5, 2);
  });

  it('Word : pièce jointe absente, texte de remplacement et légende', async () => {
    const out = await docx(missing);
    expect(out.media).toHaveLength(0);
    expect(out.xml).toContain('Photo perdue');
    expect(out.xml).toContain('Jamais retrouvée');
    expect(out.xml).toContain('Après');
  });

  it('PDF : image de la pièce jointe à sa largeur, légende dessous', async () => {
    const definition = docToPdfDefinition('Voyage', await withAttachmentImages(attached));
    expect(definition.content).toEqual(docToPdfDefinition('Voyage', embedded).content);
    const figure = (definition.content as { stack?: { image?: string; width?: number }[] }[]).find(
      (block) => block.stack?.[0]?.image,
    )!;
    expect(figure.stack![0].image).toBe(PNG_URL);
    // 60 % de la largeur utile d'une page A4 (marges de 51 pt).
    expect(figure.stack![0].width).toBeCloseTo((595.28 - 2 * 51) * 0.6, 1);
    expect(JSON.stringify(figure)).toContain('Au large');
  });

  it("PDF : le fichier produit porte l'image", { timeout: 30_000 }, async () => {
    const pdf = async (content: PMNode) => {
      const result = await exportPage(makePage('document', content, 'Voyage', null), 'pdf');
      const bytes = new Uint8Array(await result.data.arrayBuffer());
      return new TextDecoder('latin1').decode(bytes);
    };
    const withImage = await pdf(attached);
    expect(withImage.startsWith('%PDF-')).toBe(true);
    expect(withImage).toMatch(/\/Subtype\s*\/Image/);
    // Pièce jointe absente : un PDF complet, sans image et sans erreur.
    const without = await pdf(missing);
    expect(without.startsWith('%PDF-')).toBe(true);
    expect(without).not.toMatch(/\/Subtype\s*\/Image/);
  });

  it('PDF : pièce jointe absente, texte de remplacement et légende', async () => {
    const definition = docToPdfDefinition('Voyage', await withAttachmentImages(missing));
    const json = JSON.stringify(definition.content);
    expect(json).toContain('Photo perdue');
    expect(json).toContain('Jamais retrouvée');
    expect(json).toContain('Après');
    expect(json).not.toContain('"image"');
  });
});

describe('appelants des exports', () => {
  it('aperçu d’une version et impression : la page en HTML montre l’image', async () => {
    const page = makePage('document', attached, 'Voyage', null);
    const html = pageToHtml(await withPageImages(page));
    expect(html).toContain(`<img src="${PNG_URL}" alt="Phare">`);
    // Sans la lecture, l'image d'une pièce jointe ne serait que son texte de remplacement.
    expect(pageToHtml(page)).toContain('<div class="missing-image">🖼 Phare</div>');
  });

  it('base : les images du contenu des fiches sont incorporées', async () => {
    const page = makePage('database', {
      properties: [{ id: 'title', name: 'Nom', type: 'title' }],
      rows: [
        {
          id: 'r1',
          cells: { title: 'Phare' },
          content: doc(image({ attachment: PHOTO, ...LOOK })),
        },
        { id: 'r2', cells: { title: 'Sans fiche' } },
      ],
      views: [],
    });
    const html = pageToHtml(await withPageImages(page));
    expect(html).toContain(`<img src="${PNG_URL}" alt="Phare">`);
    expect(fetched).toEqual([PHOTO]);
    // L'export passe par le même lecteur, après la mise en document de la base.
    const md = await (await exportPage(page, 'markdown')).data.text();
    expect(md).toContain(`![Phare](${PNG_URL})`);
  });

  it('discussion avec l’IA : même Markdown que pour une image incorporée', async () => {
    const markdown = docToMarkdown('Voyage', await withAttachmentImages(attached));
    expect(markdown).toBe(docToMarkdown('Voyage', embedded));
  });
});
