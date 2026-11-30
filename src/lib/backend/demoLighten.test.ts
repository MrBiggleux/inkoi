// « Alléger les pages » dans le moteur de démonstration : mêmes effets visibles que le cœur
// (`crates/inkoi-core/src/lighten.rs`), pour que l'interface s'essaie sans Rust.
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { backend } from './index';
import { HEAVY_PAGE_BYTES, heavyDemoDocument, lightenDemoContent } from './demoLighten';

const PNG = `data:image/png;base64,${btoa('\x89PNG\r\n\x1a\n pixels')}`;
const SVG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100%25'/%3E";
const image = (src: string, alt: string) => ({
  type: 'image',
  attrs: { src, alt, caption: `Légende de ${alt}`, width: 60 },
});
const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
const doc = (...content: unknown[]) => ({ type: 'doc', content });

describe('conversion de la démo', () => {
  it('sort les images lisibles, garde les autres, et ne fait qu’un fichier de deux images identiques', () => {
    const content = doc(
      image(PNG, 'Carte'),
      image(SVG, 'Dessin'),
      image('data:image/png;base64,@@@', 'Cassée'),
      image('data:text/plain;base64,QUJD', 'Pas une image'),
      image('https://exemple.org/a.png', 'En ligne'),
      image(PNG, 'Encore'),
    );
    const saved: string[] = [];
    const done = lightenDemoContent(content, new Map(), (_data, extension) => {
      saved.push(extension);
      return `fichier-${saved.length}.${extension}`;
    });
    expect(done).toEqual({ images: 3, kept: ['Cassée', 'Pas une image'] });
    expect(saved).toEqual(['png', 'svg']);
    const attrs = content.content.map((node) => (node as ReturnType<typeof image>).attrs);
    // Le nœud converti cite sa pièce jointe, ne garde pas de `src`, garde le reste.
    expect(attrs[0]).toEqual({
      attachment: 'fichier-1.png',
      alt: 'Carte',
      caption: 'Légende de Carte',
      width: 60,
    });
    expect(attrs[5]).toMatchObject({ attachment: 'fichier-1.png', alt: 'Encore' });
    expect(attrs[2]).toMatchObject({ src: 'data:image/png;base64,@@@' });
    expect(attrs[4]).toMatchObject({ src: 'https://exemple.org/a.png' });
  });

  it('la page de `?heavy` dépasse le seuil d’avertissement', () => {
    expect(JSON.stringify(heavyDemoDocument()).length).toBeGreaterThan(HEAVY_PAGE_BYTES);
  });
});

describe('moteur de démonstration', () => {
  const create = async (kind: 'document' | 'database', title: string, content: unknown) => {
    const page = await backend.createPage({ kind, parentId: null, title, icon: null });
    await backend.updatePage(page.id, { content });
    return page.id;
  };

  it('pèse une page, l’allège après une version d’avant, et n’a plus rien à faire ensuite', async () => {
    const id = await create('document', 'Voyage', heavyDemoDocument());
    expect(await backend.pageWeight(id)).toMatchObject({ heavy: true, lightenable: true });
    expect((await backend.lightenPlan()).pages).toContain(id);

    const done = await backend.lightenPage(id);
    expect(done).toMatchObject({ id, title: 'Voyage', images: 2, files: 2, skipped: null });
    expect(done.after).toBeLessThan(done.before / 100);
    const page = await backend.getPage(id);
    const text = JSON.stringify(page.content);
    expect(text).not.toContain('data:');
    expect(text).toContain('"attachment"');
    expect(text).toContain('Le port, au lever du jour');
    expect(await backend.pageWeight(id)).toMatchObject({ heavy: false, lightenable: false });
    expect((await backend.lightenPlan()).pages).not.toContain(id);
    // Version « avant une conversion », avec les images dans son contenu.
    const [version] = await backend.listVersions(id);
    expect(version.origin).toBe('before-convert');
    const before = await backend.getVersion(version.id);
    expect(JSON.stringify(before.page.content)).toContain('data:image/bmp');
    // Relancée : rien à sortir, pas de version de plus.
    expect(await backend.lightenPage(id)).toMatchObject({ images: 0, files: 0 });
    expect(await backend.listVersions(id)).toHaveLength(1);
  });

  it('allège le contenu des lignes d’une base', async () => {
    const id = await create('database', 'Projets', {
      properties: [{ id: 't', name: 'Nom', type: 'title' }],
      rows: [
        { id: 'r1', cells: { t: 'Un' }, content: doc(text('Fiche'), image(PNG, 'Carte')) },
        { id: 'r2', cells: { t: 'Deux' } },
      ],
      views: [{ id: 'v', name: 'Tout', type: 'table' }],
      activeViewId: 'v',
    });
    expect((await backend.lightenPlan()).pages).toContain(id);
    expect(await backend.lightenPage(id)).toMatchObject({ images: 1 });
    const row = JSON.stringify(await backend.getRowContent(id, 'r1'));
    expect(row).toContain('"attachment"');
    expect(row).not.toContain('data:');
  });

  it('document tenu en Yjs : images converties en place, une saisie faite sur l’état d’avant fusionne', async () => {
    const id = await create('document', 'Ouverte', doc(text('Avant')));
    // L'éditeur ouvre la page : il amorce son document Yjs et l'enregistre.
    const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
    const ydoc = new Y.Doc();
    const fragment = ydoc.getXmlFragment('default');
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText('Avant')]);
    // Une image que la démo n'a pas encore rangée (la même reprendrait son fichier).
    const MAP = `data:image/png;base64,${btoa('\x89PNG\r\n\x1a\n carte')}`;
    const picture = new Y.XmlElement('image');
    picture.setAttribute('src', MAP);
    picture.setAttribute('alt', 'Carte');
    picture.setAttribute('caption', 'La carte');
    fragment.insert(0, [paragraph, picture]);
    const opened = Y.encodeStateAsUpdate(ydoc);
    await backend.saveDoc(id, toBase64(opened), doc(text('Avant'), image(MAP, 'Carte')));

    expect(await backend.lightenPage(id)).toMatchObject({ images: 1, files: 1 });
    const light = JSON.stringify((await backend.getPage(id)).content);
    expect(light).toContain('"attachment"');
    expect(light).not.toContain('data:');

    // L'ancien éditeur, resté à l'état d'avant, change la légende et tape un mot : sa mise à jour
    // seule est fusionnée, son JSON (avec la `data:`) n'est jamais écrit.
    const before = Y.encodeStateVector(ydoc);
    picture.setAttribute('caption', 'La carte, annotée');
    (paragraph.get(0) as Y.XmlText).insert(5, ' tout');
    await backend.mergeDocUpdate(id, toBase64(Y.encodeStateAsUpdate(ydoc, before)));
    const merged = JSON.stringify((await backend.getPage(id)).content);
    expect(merged).toContain('"caption":"La carte, annotée"');
    expect(merged).toContain('Avant tout');
    expect(merged).toContain('"attachment"');
    expect(merged).not.toContain('data:');
    // L'éditeur suivant part de cet état : les mises à jour gardées disent la même chose.
    const reopened = new Y.Doc();
    const fromBase64 = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
    for (const update of (await backend.getDocState(id)).updates)
      Y.applyUpdate(reopened, fromBase64(update));
    const element = reopened.getXmlFragment('default').get(1) as Y.XmlElement;
    expect(element.getAttribute('src')).toBeUndefined();
    expect(element.getAttribute('caption')).toBe('La carte, annotée');
  });

  it('une page qui ne garde que des images illisibles n’est plus proposée', async () => {
    const broken = image('data:image/png;base64,@@@', 'Cassée');
    const id = await create('document', 'Restes', doc(text('Texte'), broken));
    expect((await backend.lightenPlan()).pages).toContain(id);
    expect(await backend.lightenPage(id)).toMatchObject({ images: 0, kept: ['Cassée'] });
    expect((await backend.lightenPlan()).pages).not.toContain(id);
    expect(await backend.pageWeight(id)).toMatchObject({ lightenable: false });
    // Une image de plus dans son contenu : elle a de nouveau quelque chose à donner.
    await backend.updatePage(id, { content: doc(text('Texte'), broken, image(SVG, 'Dessin')) });
    expect((await backend.lightenPlan()).pages).toContain(id);
  });

  it('refuse de fusionner une mise à jour dans une page sans état Yjs', async () => {
    const content = doc(text('Jamais ouverte'));
    const id = await create('document', 'Sans état', content);
    await expect(backend.mergeDocUpdate(id, 'AAA=')).rejects.toMatchObject({
      code: 'readOnlyContent',
    });
    expect((await backend.getPage(id)).content).toEqual(content);
  });

  it('dit avant de commencer si la place manque dans le budget des versions, et ce qui est parti', async () => {
    const id = await create('document', 'Trop lourde', heavyDemoDocument());
    const roomy = await backend.lightenPlan([id]);
    expect(roomy.pages).toEqual([id]);
    expect(roomy.bytes).toBeGreaterThan(HEAVY_PAGE_BYTES);
    expect(roomy.bytes).toBeLessThan(roomy.budgetLeft);

    // Budget de 1 Mo : la version d'avant de cette page n'y tient pas.
    await backend.setSetting('versions.retention', { horizonDays: 365, budgetMb: 1 });
    try {
      const tight = await backend.lightenPlan([id]);
      expect(tight.bytes).toBeGreaterThan(tight.budgetLeft);
      const done = await backend.lightenPage(id);
      // La page est allégée, et sa version d'avant, qui ne tient pas, est partie aussitôt, avec
      // celles, plus anciennes, des pages allégées par les tests d'avant.
      expect(done.images).toBe(2);
      expect(done.evicted).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify((await backend.getPage(id)).content)).not.toContain('data:');
      const origins = (await backend.listVersions(id)).map((version) => version.origin);
      expect(origins).not.toContain('before-convert');
    } finally {
      await backend.setSetting('versions.retention', { horizonDays: 365, budgetMb: 1024 });
    }
  });

  it('ne touche jamais une entrée du journal', async () => {
    const content = doc(text('Cher journal'), image(PNG, 'Photo'));
    const id = await create('document', 'Lundi', content);
    await backend.updatePageMeta(id, { appearance: { journal: { date: '2026-11-30' } } });
    expect(await backend.pageWeight(id)).toMatchObject({ lightenable: false });
    expect((await backend.lightenPlan()).pages).not.toContain(id);
    expect(await backend.lightenPage(id)).toMatchObject({ images: 0, skipped: 'journal' });
    expect((await backend.getPage(id)).content).toEqual(content);
  });
});
