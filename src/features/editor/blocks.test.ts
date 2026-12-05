import { describe, expect, it, vi } from 'vitest';

// Le stockage (IndexedDB) n'existe pas dans l'environnement de test.
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: {},
}));

const { columnWidths, resizeColumns } = await import('./blocks');
const { pageChoices } = await import('./pageLinks');
const { linkedPageIds } = await import('./backlinks');
const { filterItems } = await import('./slashCommands');
const { useAi } = await import('@/store/ai');
const { useJira } = await import('@/lib/jira');
const { foldSuite } = await import('@/test/foldSuite');

describe('colonnes', () => {
  it('largeurs normalisées, parts égales par défaut', () => {
    expect(columnWidths(null, 3)).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(columnWidths([3, 1], 2)).toEqual([0.75, 0.25]);
    expect(columnWidths([0.5, 0.5], 3)).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  it('redimensionnement borné entre deux colonnes voisines', () => {
    const widths = resizeColumns([0.5, 0.5], 0, 0.2);
    expect(widths[0]).toBeCloseTo(0.7);
    expect(widths[1]).toBeCloseTo(0.3);
    const squeezed = resizeColumns([0.5, 0.25, 0.25], 1, 0.5);
    expect(squeezed[0]).toBe(0.5);
    expect(squeezed[2]).toBeCloseTo(0.12);
    expect(squeezed.reduce((a, b) => a + b)).toBeCloseTo(1);
  });
});

describe('liens entre pages', () => {
  const page = (id: string, title: string, updatedAt: string, parentId: string | null = null) => ({
    id,
    title,
    parentId,
    icon: null,
    kind: 'document' as const,
    position: 1,
    updatedAt,
    spaceId: 'personal',
  });
  const pages = [
    page('a', 'Budget vacances', '2026-10-01'),
    page('b', 'Itinéraire', '2026-10-03', 'a'),
    page('c', 'Courses', '2026-10-02'),
  ];

  it("propositions de « [[ » : recherche sans accents, plus récentes d'abord, page en cours exclue", () => {
    expect(pageChoices(pages, '', 'c').map((c) => c.key)).toEqual(['b', 'a']);
    const found = pageChoices(pages, 'itine', null);
    expect(found[0]).toMatchObject({ pageId: 'b', hint: 'Budget vacances' });
    expect(found.at(-1)).toMatchObject({ create: 'itine', title: 'Créer « itine »' });
  });

  // Règle commune du repli (#520) : suite partagée avec le cœur (`fold_cases.json`).
  it.each(foldSuite.finds)('« [[ » trouve une page : $name', ({ query, text, found }) => {
    const titled = [{ ...pages[0], id: 'cherchee', title: text }];
    const proposed = pageChoices(titled, query, null).some((c) => c.pageId === 'cherchee');
    expect(proposed).toBe(found);
  });

  it('rétroliens : mentions et blocs « page », à toute profondeur', () => {
    const content = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'pageMention', attrs: { pageId: 'a' } }] },
        { type: 'callout', content: [{ type: 'pageLink', attrs: { pageId: 'b' } }] },
      ],
    };
    expect([...linkedPageIds(content)].sort()).toEqual(['a', 'b']);
    expect(linkedPageIds(null).size).toBe(0);
  });
});

describe('menu « / »', () => {
  it('nouvelles commandes trouvables par mot-clé', () => {
    const titles = (q: string) => filterItems(q).map((i) => i.title);
    expect(titles('toggle')).toContain('Bloc dépliant');
    expect(titles('callout')).toContain('Encadré');
    expect(titles('tableau')).toContain('Tableau');
    expect(titles('video')).toContain('Fichier, PDF, audio ou vidéo');
    expect(titles('colonnes').slice(0, 3)).toEqual(['2 colonnes', '3 colonnes', '4 colonnes']);
    expect(titles('sous-page')).toContain('Page');
    // Règle commune du repli (#520) : avec ou sans tiret, apostrophe ou accent.
    expect(titles('sous page')).toContain('Page');
    expect(titles('Bloc—dépliant')).toContain('Bloc dépliant');
    expect(titles('liste a puces')).toContain('Liste à puces');
  });

  it('commandes de priorité 2', () => {
    const titles = (q: string) => filterItems(q).map((i) => i.title);
    // Un titre qui commence par la saisie passe devant un mot-clé (#21).
    expect(titles('sommaire')).toEqual(['Sommaire des pages', 'Table des matières']);
    expect(titles('latex')).toEqual(['Équation', 'Équation en ligne']);
    expect(titles('mermaid')).toEqual(['Diagramme Mermaid']);
    expect(titles('figma')).toEqual(['Intégration']);
    expect(titles('kanban')).toContain('Kanban de base');
    expect(titles('rappel')).toContain('Rappel');
    expect(titles('croquis')).toEqual(['Dessin']);
    expect(titles('emoji')).toEqual(['Emoji']);
  });

  it('un mot qui commence par la saisie passe devant (#21)', () => {
    const titles = filterItems('tab').map((i) => i.title);
    expect(titles[0]).toBe('Tableau');
    // « Demander à l'IA » n'apparaît qu'avec l'IA activée.
    expect(filterItems('ia').map((i) => i.title)).not.toContain('Demander à l’IA');
    useAi.setState({ config: { provider: 'ollama' } as never });
    expect(filterItems('ia')[0].title).toBe('Demander à l’IA');
    useAi.setState({ config: null });
  });

  it("commandes d'un connecteur masquées quand il est désactivé", () => {
    useJira.setState({ enabled: false });
    expect(filterItems('jira')).toEqual([]);
    useJira.setState({ enabled: true });
    expect(filterItems('jira').map((i) => i.title)).toEqual([
      'Ticket Jira',
      'Liste Jira',
      'Mes tickets Jira',
      'Tableau Jira',
    ]);
  });
});
