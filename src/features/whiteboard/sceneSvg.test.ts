import { describe, expect, it } from 'vitest';
import { strokeOutline } from '@/features/ink/strokes';
import { buildScene, layBoard, readBoard, type SceneScope } from './scene';
import {
  compactInkPath,
  INK_TOLERANCE,
  patternStep,
  patternTile,
  sceneSvg,
  simplifyOutline,
} from './sceneSvg';
import { exportBoard } from './test-fixtures/exportBoard';

/* L'écrivain SVG de la scène (lot W1.5) : autonome, échappé, sans rien d'interne. */

const svgOf = (content: unknown, scope: SceneScope = { kind: 'board' }, images = new Map()) =>
  sceneSvg(buildScene(layBoard(readBoard(content)), scope), { title: 'Tableau <essai>', images });

const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

describe('SVG d’un tableau', () => {
  it('décoration : étirée selon ses deux côtés, à cinq décimales', async () => {
    const item = { id: 'w', type: 'decoration', decor: 'washi', motif: 'dots', x: 0, y: 0 };
    const content = { schema: 1, items: [{ ...item, width: 100, height: 60 }] };
    const art = { width: 300, height: 50, defs: '', body: '<path/>' };
    const laid = layBoard(readBoard(content), { decor: () => art });
    expect(await sceneSvg(buildScene(laid, { kind: 'board' }))).toContain(
      'translate(0 0) scale(0.33333 1.2)',
    );
  });

  it('se lit comme du XML, sans erreur, avec son titre échappé', async () => {
    const svg = await svgOf(exportBoard('photo-1.png'));
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.documentElement.tagName).toBe('svg');
    expect(doc.querySelector('title')?.textContent).toBe('Tableau <essai>');
  });

  it('textes échappés : <, &, guillemets, retours à la ligne, émojis', async () => {
    const svg = await svgOf(exportBoard('photo-1.png'));
    expect(svg).not.toContain('<b>');
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const all = [...doc.querySelectorAll('tspan')].map((t) => t.textContent);
    expect(all.join(' ')).toContain('Idée <b> &');
    expect(all.join(' ')).toContain('"citation" 😀');
    // Le titre du cadre, avec ses signes.
    expect(all).toContain('Atelier : idées & suite <1>');
    // Deux paragraphes : deux lignes au moins, jamais un « \n » dans une ligne.
    expect(all).toContain('Un texte libre');
    expect(all.every((line) => !line?.includes('\n'))).toBe(true);
  });

  it('autonome : ni script, ni foreignObject, ni ressource extérieure, ni rien d’interne', async () => {
    const images = new Map([['photo-1.png', IMAGE]]);
    const svg = await svgOf(exportBoard('photo-1.png'), { kind: 'board' }, images);
    expect(svg).not.toMatch(/<script|foreignObject|javascript:|on\w+=/i);
    // Les seules adresses : l'espace de noms, et les images en données.
    const hrefs = [...svg.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href.startsWith('data:image/')).toBe(true);
    for (const url of svg.matchAll(/url\(([^)]+)\)/g)) expect(url[1]).toMatch(/^#[cp]\d+$/);
    // Ni identifiant d'objet, ni pièce jointe, ni lien vers la page.
    for (const secret of ['photo-1.png', 'absente-0000.png', '"n1"', 'data-id', 'w:', 'inkoi:'])
      expect(svg, secret).not.toContain(secret);
  });

  it('image absente : sa place reste vide, aucun lien cassé', async () => {
    const svg = await svgOf(exportBoard('photo-1.png'));
    expect(svg).not.toContain('<image');
  });

  it('caractères interdits en XML retirés', async () => {
    const svg = await svgOf({
      items: [
        {
          id: 'n',
          type: 'note',
          z: 'a',
          x: 0,
          y: 0,
          width: 200,
          height: 100,
          text: 'a\u0001b\u0008c',
        },
      ],
    });
    expect(svg).toContain('>abc<');
  });

  it('pour pdfmake : graisse en mot, émojis retirés', async () => {
    const scene = buildScene(layBoard(readBoard(exportBoard('photo-1.png'))), { kind: 'board' });
    const svg = await sceneSvg(scene, { pdf: { text: (t) => t.replace(/😀/gu, '') } });
    expect(svg).not.toContain('😀');
    expect(svg).toContain('font-weight="bold"');
    expect(svg).not.toContain('font-weight="600"');
    // Étiquette détourée : écrite une seule fois (sinon copiée deux fois), un aplat dessous.
    expect(svg.match(/>mène à</g)).toHaveLength(1);
    expect(svg).toMatch(/<rect [^>]*rx="2" fill="#ffffff"\/><text [^>]*><tspan [^>]*>mène à</);
    expect(svg).not.toContain('paint-order');
    // Textes centrés : posés par leur début (pdfmake centre mal), jamais `text-anchor`.
    expect(svg).not.toContain('text-anchor');
    const plain = await sceneSvg(scene);
    expect(plain).toContain('text-anchor="middle"');
    // Le fichier SVG aussi : un aplat, que tout logiciel lit ; jamais `paint-order` (SVG 2).
    expect(plain.match(/>mène à</g)).toHaveLength(1);
    expect(plain).toMatch(/<rect [^>]*rx="2" fill="#ffffff"\/><text [^>]*><tspan [^>]*>mène à</);
    expect(plain).not.toContain('paint-order');
  });

  it('le fond sort, en motif répété depuis l’origine du plan', async () => {
    const svg = await svgOf(exportBoard('photo-1.png'));
    expect(svg).toMatch(/<pattern id="p\d+" patternUnits="userSpaceOnUse" x="0" y="0" width="32"/);
    const none = await svgOf({ ...exportBoard('photo-1.png'), background: 'none' });
    expect(none).not.toContain('<pattern');
  });
});

describe('encre compacte', () => {
  const stroke = {
    id: 's',
    tool: 'pen' as const,
    color: 'currentColor',
    size: 3,
    points: Array.from({ length: 24 }, (_, i) => ({
      x: 10 + i * 4,
      y: 20 + Math.sin(i / 2) * 8,
      p: 0.5,
    })),
  };

  it('contour simplifié : à moins de 0,1 unité de chaque point retiré, bouts gardés', () => {
    const outline = strokeOutline(stroke);
    const kept = simplifyOutline(outline);
    expect(kept.length).toBeLessThan(outline.length * 0.75);
    expect(kept[0]).toBe(outline[0]);
    expect(kept[kept.length - 1]).toBe(outline[outline.length - 1]);
    const distance = (p: number[], a: number[], b: number[]) => {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const t = Math.max(
        0,
        Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)),
      );
      return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    };
    // Chaque point d'origine est près du segment gardé qui l'encadre.
    let k = 0;
    for (const [i, p] of outline.entries()) {
      while (outline.indexOf(kept[k + 1]) < i) k++;
      expect(distance(p, kept[k], kept[Math.min(k + 1, kept.length - 1)])).toBeLessThanOrEqual(
        INK_TOLERANCE + 1e-9,
      );
    }
  });

  it('même courbe que l’écran : quadratiques aux milieux, en relatif, à 0,1 près', () => {
    const outline = strokeOutline(stroke);
    const d = compactInkPath(outline);
    expect(d).toMatch(/^M[\d.-]+ [\d.-]+q/);
    expect(d.endsWith('Z')).toBe(true);
    // Relu en absolu : chaque quadratique part d'un point du contour simplifié.
    const numbers = d.slice(1, -1).replace('q', ' ').trim().split(/\s+/).map(Number);
    const kept = simplifyOutline(outline);
    let [cx, cy] = numbers;
    for (let i = 0; i < kept.length; i++) {
      const [qx, qy, ex, ey] = numbers.slice(2 + i * 4, 6 + i * 4);
      expect(Math.abs(cx + qx - kept[i][0])).toBeLessThan(0.06);
      expect(Math.abs(cy + qy - kept[i][1])).toBeLessThan(0.06);
      cx += ex;
      cy += ey;
    }
    expect(compactInkPath([[1, 2]])).toBe('');
  });
});

describe('motif du fond', () => {
  it('le pas double tant qu’il ferait moins de 16 pixels, comme à l’écran', () => {
    expect(patternStep(2)).toBe(32);
    expect(patternStep(0.5)).toBe(32);
    expect(patternStep(0.4)).toBe(64);
    expect(patternStep(0.1)).toBe(256);
  });

  it('un point au milieu d’une case ; un trait en haut, et à gauche pour le quadrillage', () => {
    expect(patternTile('dots', 32, 1)).toMatch(/^M14\.75,16 a1\.25/);
    expect(patternTile('lines', 32, 1)).toBe('M0,0 H32 V1 H0 Z');
    expect(patternTile('grid', 32, 1)).toBe('M0,0 H32 V1 H0 Z M0,0 H1 V32 H0 Z');
  });
});

describe('texte riche (issue 703)', () => {
  const content = {
    items: [
      {
        id: 'n',
        type: 'note',
        x: 0,
        y: 0,
        width: 400,
        height: 100,
        bold: true,
        text: 'un deux trois',
        rich: [
          {
            runs: [
              { text: 'un', bold: false },
              { text: ' deux', italic: true, link: { page: 'page-secrete' } },
              { text: ' trois', strike: true },
            ],
          },
        ],
      },
    ],
  };
  const spans = (svg: string) =>
    [...svg.matchAll(/<tspan([^>]*)>([^<]*)<\/tspan>/g)].map(([, attrs, text]) => [
      attrs.trim(),
      text,
    ]);

  it('une ligne, ses morceaux à la suite dans leur style ; aucun identifiant de page', async () => {
    const svg = await svgOf(content);
    expect(spans(svg)).toEqual([
      [expect.stringMatching(/^x="12" y="[\d.]+" font-weight="normal"$/), 'un'],
      ['font-weight="bold" font-style="italic"', ' deux'],
      ['font-weight="bold"', ' trois'],
    ]);
    expect(svg).not.toContain('page-secrete');
    // Lien souligné, texte barré : deux traits.
    expect(svg.match(/<rect[^>]*fill="#[0-9a-f]+"\/>/g)!.length).toBeGreaterThanOrEqual(2);
  });

  it('PDF : chaque morceau à sa place, sans ses espaces de tête (son moteur les retire)', async () => {
    const scene = buildScene(layBoard(readBoard(content)), { kind: 'board' });
    const svg = await sceneSvg(scene, { pdf: { text: (value) => value } });
    const placed = spans(svg);
    expect(placed.map(([, text]) => text)).toEqual(['un', 'deux', 'trois']);
    const x = placed.map(([attrs]) => Number(/x="([\d.]+)"/.exec(attrs)![1]));
    // 10 par lettre, 10,5 en gras : après « un », une espace en gras, puis « deux ».
    expect(x).toEqual([12, 42.5, 95]);
  });
});
