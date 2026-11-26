import { strToU8, zipSync } from 'fflate';
import type { CraftDocument } from '../craft';

/*
 * Espace Craft simulé (#326) : trois documents. Chacun est donné tel que le cœur le range après
 * lecture par l'API (`inkoi_core::craft::connect`) : le document et ses sous-pages en fichiers
 * `X.md` et `X/<id>.md`, liés entre eux. Le convertisseur des exports Craft de la démo les lit.
 */

interface DemoDocument extends CraftDocument {
  files: [string, string][];
}

const DOCUMENTS: DemoDocument[] = [
  {
    id: 'craft-atlas',
    title: 'Projet Atlas',
    pageId: null,
    lastModified: '2026-11-24T16:20:00Z',
    files: [
      [
        'craft-atlas.md',
        '# Projet Atlas\n\nObjectif : ouvrir la boutique en ligne avant les fêtes.\n\n[Lancement](craft-atlas/lancement.md)\n\n[Budget](craft-atlas/budget.md)\n\n<callout>Point d’étape chaque lundi à 10 h.</callout>\n',
      ],
      [
        'craft-atlas/lancement.md',
        '# Lancement\n\n- [x] Choisir l’hébergeur\n- [ ] Rédiger les fiches produits\n- [ ] Tester le paiement\n\nUn point ==important== : prévenir le support.\n',
      ],
      [
        'craft-atlas/budget.md',
        '# Budget\n\n| Poste | Montant |\n| --- | --- |\n| Hébergement | 240 € |\n| Photos | 600 € |\n',
      ],
    ],
  },
  {
    id: 'craft-lectures',
    title: 'Lectures de l’hiver',
    pageId: null,
    lastModified: '2026-11-18T09:05:00Z',
    files: [
      [
        'craft-lectures.md',
        '# Lectures de l’hiver\n\n1. *Le Phare des brumes*\n2. *Petit traité des jardins*\n\n> Lire lentement, relire souvent.\n',
      ],
    ],
  },
  {
    id: 'craft-recettes',
    title: 'Recettes à essayer',
    pageId: null,
    lastModified: '2026-11-02T18:40:00Z',
    files: [
      [
        'craft-recettes.md',
        '# Recettes à essayer\n\n## Soupe de potimarron\n\nPotimarron, oignon, bouillon, crème.\n\n## Tarte fine aux pommes\n\nPâte feuilletée, pommes, beurre, sucre.\n',
      ],
    ],
  },
];

/** Documents de l'espace, sans leur contenu (`documents`). */
export function demoCraftDocuments(): CraftDocument[] {
  return DOCUMENTS.map(({ files: _files, ...doc }) => doc);
}

/** Fichiers des documents choisis, réunis en un export Craft (ZIP). */
export function demoCraftExport(ids: string[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const doc of DOCUMENTS.filter((d) => ids.includes(d.id)))
    for (const [path, text] of doc.files) files[path] = strToU8(text);
  return zipSync(files);
}
