// Dessin d'une page de carnet en SVG (`notebookPageSvgBody`), avant et après l'ADR 0022.
//
// Ce dessin sert à la comparaison de versions (lot 2) et aux exports (lot 3). Le lot 2 le fait
// lire la taille de la page ; il ne doit rien changer pour une page qui n'en porte pas.
import { describe, expect, it } from 'vitest';
import before from '@/features/ink/test-fixtures/landscapePage.before.json';
import { landscapeImages, landscapeNotebook } from '@/features/ink/test-fixtures/landscapePage';
import type { NotebookContent } from '@/lib/types';
import { notebookSvgBodies } from './svg';

const LANDSCAPE = { width: 841.89, height: 595.28 };
/** Le même carnet, dont la page en paysage porte maintenant la taille de son PDF. */
const sized: NotebookContent = {
  ...landscapeNotebook,
  pages: landscapeNotebook.pages.map((page) =>
    page.id === 'paysage' ? { ...page, size: LANDSCAPE } : page,
  ),
};

describe('une page existante rend le même SVG qu’avant le lot 2 (ADR 0022 §1)', () => {
  // Référence produite par le code de `main` (commit dans le fichier), jamais régénérée : une
  // page en paysage d'avant l'ADR, sans `size`, avec son PDF « contenu en haut », des tracés dans
  // la bande libre du dessous, deux textes et une image ; et une page ordinaire.
  it('avec l’image du PDF (export SVG, comparaison de versions)', () => {
    expect(notebookSvgBodies(landscapeNotebook, landscapeImages)).toEqual(before.bodies);
  });

  it('sans image (le PDF manque : une feuille blanche à sa place)', () => {
    expect(notebookSvgBodies(landscapeNotebook)).toEqual(before.bare);
  });

  it('le PDF d’origine dessous (PDF annoté) : le papier autour de lui seulement', () => {
    expect(notebookSvgBodies(landscapeNotebook, landscapeImages, { pdfUnder: true })).toEqual(
      before.pdfUnder,
    );
  });
});

describe('une page qui porte sa taille est dessinée à sa taille', () => {
  const plain = notebookSvgBodies(landscapeNotebook, landscapeImages);
  const fitted = notebookSvgBodies(sized, landscapeImages);

  it('le papier s’arrête au bas de la page, le PDF la remplit', () => {
    expect(fitted[0]).toContain('<g class="paper"><rect x="0" y="0" width="1000" height="707.1"');
    expect(plain[0]).toContain('<g class="paper"><rect x="0" y="0" width="1000" height="1414"');
    // Le PDF occupe la même place : la page a pris sa taille, lui n'a pas bougé.
    const pdf = /<g class="pdf"><rect ([^>]*?) fill=/;
    expect(pdf.exec(fitted[0])![1]).toBe('x="0" y="0" width="1000" height="707.1"');
    expect(pdf.exec(fitted[0])![1]).toBe(pdf.exec(plain[0])![1]);
  });

  it('l’encre et les objets ne changent pas : seuls le papier et le fond suivent la taille', () => {
    const from = (body: string, group: string) => body.slice(body.indexOf(`<g class="${group}">`));
    expect(from(fitted[0], 'objects')).toBe(from(plain[0], 'objects'));
    // La page sans taille, à côté, est la même au caractère près.
    expect(fitted[1]).toBe(plain[1]);
  });

  it('PDF dessous : une page à la taille de son PDF n’a plus de bande de papier', () => {
    const under = notebookSvgBodies(sized, landscapeImages, { pdfUnder: true });
    expect(under[0]).not.toContain('class="paper"');
    expect(under[0]).not.toContain('<clipPath');
    // La page d'avant, elle, garde la bande du dessous.
    expect(before.pdfUnder[0]).toContain('<clipPath');
  });
});
