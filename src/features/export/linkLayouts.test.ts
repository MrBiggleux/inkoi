import { Packer } from 'docx';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { docToDocx } from './docx';
import { docToHtml } from './html';
import { docToMarkdown } from './markdown';
import { docToPdfDefinition } from './pdf';

/** Dispositions d'un aperçu de lien et textes saisis dans les exports (`@/lib/linkLayout`). */
const URL_VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const URL_SITE = 'https://www.exemple.fr/article';

const card = (attrs: Record<string, unknown>) => ({
  type: 'doc',
  content: [{ type: 'linkPreview', attrs: { status: 'ready', ...attrs } }],
});

/** Texte du document Word et de ses liens (adresses rangées dans les relations). */
async function docxText(doc: ReturnType<typeof card>) {
  const blob = await Packer.toBlob(docToDocx('T', doc));
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return ['word/document.xml', 'word/_rels/document.xml.rels']
    .map((name) => strFromU8(files[name]))
    .join('\n');
}
const pdfText = (doc: ReturnType<typeof card>) =>
  JSON.stringify(docToPdfDefinition('T', doc).content);

const SITE = {
  url: URL_SITE,
  title: 'Titre saisi',
  description: 'Description saisie',
  siteTitle: 'Titre du site',
  siteDescription: 'Description du site',
  siteName: 'Le Journal',
};

describe('aperçus de liens : chaque disposition dans les exports', () => {
  it.each([
    [null, true],
    ['small', true],
    ['card', true],
    ['row', false],
  ] as const)(
    '%s : lien titré, adresse gardée, description si la carte en a une',
    async (layout, described) => {
      const doc = card({ ...SITE, layout });
      const md = docToMarkdown('T', doc);
      const html = docToHtml('T', doc);
      const word = await docxText(doc);
      const pdf = pdfText(doc);
      expect(md).toContain(`[**Titre saisi**](${URL_SITE})`);
      expect(html).toContain(`href="${URL_SITE}"`);
      expect(html).toContain('Titre saisi');
      expect(word).toContain('Titre saisi');
      expect(word).toContain(URL_SITE);
      expect(pdf).toContain('Titre saisi');
      expect(pdf).toContain(URL_SITE);
      for (const out of [md, html, word, pdf])
        expect(out.includes('Description saisie')).toBe(described);
      // Jamais les textes du site quand l'utilisateur en a saisi d'autres.
      for (const out of [md, html, word, pdf]) expect(out).not.toContain('Titre du site');
    },
  );

  it('ligne : un paragraphe lié en Markdown, pas une citation', () => {
    const md = docToMarkdown('T', card({ ...SITE, layout: 'row' }));
    expect(md).toContain(`[**Titre saisi**](${URL_SITE})`);
    expect(md).not.toContain('> [');
  });

  it('lecteur : le lien de la vidéo et son titre, sans description', async () => {
    const doc = card({
      url: URL_VIDEO,
      title: 'Ma vidéo',
      description: 'À voir',
      kind: 'video',
      layout: 'player',
    });
    expect(docToMarkdown('T', doc)).toContain(`[**Ma vidéo**](${URL_VIDEO})`);
    expect(docToHtml('T', doc)).toContain('layout-player');
    expect(await docxText(doc)).toContain('Ma vidéo');
    for (const out of [docToMarkdown('T', doc), docToHtml('T', doc), pdfText(doc)])
      expect(out).not.toContain('À voir');
  });

  it('lecteur sur une adresse sans lecteur, ou disposition inconnue : la carte par défaut', () => {
    for (const layout of ['player', 'mosaïque-future', 42]) {
      const html = docToHtml('T', card({ ...SITE, layout }));
      expect(html).toContain('layout-small');
      expect(html).toContain('Description saisie');
    }
  });

  it('champ vidé : le texte du site ; ni l’un ni l’autre : l’adresse', () => {
    const cleared = card({ ...SITE, title: null, description: null });
    const md = docToMarkdown('T', cleared);
    expect(md).toContain(`[**Titre du site**](${URL_SITE})`);
    expect(md).toContain('> Description du site');
    expect(docToMarkdown('T', card({ url: URL_SITE }))).toContain(`[**${URL_SITE}**](${URL_SITE})`);
  });
});
