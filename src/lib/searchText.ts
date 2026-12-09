/**
 * Texte cherché d'une page, bloc par bloc (#5) : miroir de `inkoi_core::search::extract`, vérifié
 * par la suite de cas partagée `crates/inkoi-core/tests/fixtures/search_cases.json`. Sert au
 * moteur de démonstration ; l'application cherche dans l'index FTS5 du cœur.
 *
 * Sans dépendance hors du repli commun (`fold.ts`) : les moteurs l'importent.
 */

import { foldText } from './fold';

export interface SearchBlock {
  /**
   * `bN` : N-ième bloc de premier niveau d'un document ; `r:<id>` : ligne d'une base ; `d` et
   * `m:<id>` : description et jalons d'un projet ; `w:<id>` : objet d'un tableau blanc.
   */
  block: string;
  text: string;
}

/** Un résultat de recherche (`pages_search`). */
export interface SearchHit {
  pageId: string;
  /** Espace de la page (E1.3). */
  spaceId: string;
  /** `''` : titre ; sinon le bloc trouvé. */
  block: string;
  /** Extrait, passages trouvés entre `MARK_START` et `MARK_END`. */
  snippet: string;
  /**
   * Ligne trouvée (`r:<id>`, ADR 0021) : son titre et son icône, pour l'afficher comme une page.
   * Absente pour un autre passage.
   */
  row?: { title: string; icon?: string };
}

export const MARK_START = '\u0001';
export const MARK_END = '\u0002';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const INLINE = new Set([
  'text',
  'footnote',
  'pageMention',
  'personMention',
  'dateMention',
  'hardBreak',
  'mathInline',
]);
const collapse = (s: string) => s.split(/\s+/u).filter(Boolean).join(' ');
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

function plain(node: Json): string {
  const attrs = obj(node.attrs);
  switch (node.type) {
    case 'text':
      return typeof node.text === 'string' ? node.text : '';
    case 'pageMention':
      return str(attrs.title);
    case 'personMention':
      return `@${str(attrs.name)}`;
    case 'hardBreak':
      return ' ';
    // Note de bas de page (L1.1) : son texte est cherché avec le bloc qui l'appelle.
    case 'footnote':
      return ` ${list(attrs.content)
        .map((c) => plain(obj(c)))
        .join('')} `;
    case 'image':
      return str(attrs.caption);
    case 'attachment':
      return str(attrs.name);
    // Transcription d'une note vocale (#322) : ses phrases, bout à bout.
    case 'transcript':
      return list(attrs.segments)
        .map((s) => `${str(obj(s).text)} `)
        .join('');
    // Recettes (D7.5) : chaque ingrédient (unité et texte), chaque étape.
    case 'ingredients':
    case 'steps':
      return list(attrs.items)
        .flatMap((item) => [str(obj(item).unit), str(obj(item).text)])
        .filter(Boolean)
        .map((text) => `${text} `)
        .join('');
    // Bloc diagramme (#123) : le texte de ses formes, puis celui de ses connecteurs.
    case 'diagram': {
      const diagram = obj(attrs.diagram);
      return (['nodes', 'edges'] as const)
        .flatMap((key) => list(diagram[key]))
        .flatMap((item) => [str(obj(item).text), str(obj(item).label)])
        .filter(Boolean)
        .map((text) => `${text} `)
        .join('');
    }
    // Encart de fichiers (#295) : son titre, puis le nom de ses fichiers.
    case 'fileBox':
      return str(attrs.title) + children(node);
    default:
      return children(node);
  }
}

function children(node: Json): string {
  return list(node.content)
    .map((child) => {
      const c = obj(child);
      const text = plain(c);
      return INLINE.has(String(c.type)) ? text : ` ${text} `;
    })
    .join('');
}

function rowBlock(properties: Json[], row: Json): SearchBlock | null {
  const cells = obj(row.cells);
  const optionName = (p: Json, id: unknown) =>
    str(
      list(p.options)
        .map(obj)
        .find((o) => o.id === id)?.name,
    );
  const parts: string[] = [];
  for (const p of properties) {
    const value = cells[String(p.id)];
    if (value === null || value === undefined) continue;
    let text: string;
    if (p.type === 'select') text = optionName(p, value);
    else if (p.type === 'multiSelect')
      text = list(value)
        .map((id) => optionName(p, id))
        .filter(Boolean)
        .join(', ');
    else if (p.type === 'checkbox' || p.type === 'formula') text = '';
    else text = String(value);
    text = collapse(text);
    if (text) parts.push(text);
  }
  const notes = typeof row.notes === 'string' ? collapse(row.notes) : '';
  if (notes) parts.push(notes);
  // Contenu riche de la ligne (#163), comme `row_block` dans le cœur.
  if (row.content && typeof row.content === 'object') {
    const text = collapse(
      searchBlocks('document', row.content)
        .map((b) => b.text)
        .join(' '),
    );
    if (text) parts.push(text);
  }
  if (typeof row.id !== 'string' || !parts.length) return null;
  return { block: `r:${row.id}`, text: parts.join(' · ') };
}

/** Blocs cherchables d'une page (titre à part). */
export function searchBlocks(kind: string, content: unknown): SearchBlock[] {
  if (kind === 'document')
    return list(obj(content).content).flatMap((node, index) => {
      const text = collapse(plain(obj(node)));
      return text ? [{ block: `b${index}`, text }] : [];
    });
  if (kind === 'database') {
    const properties = list(obj(content).properties).map(obj);
    return list(obj(content).rows).flatMap((row) => rowBlock(properties, obj(row)) ?? []);
  }
  if (kind === 'project') {
    // Projet (C2.1) : la description (`d`), puis chaque jalon nommé (`m:<id>`).
    const project = obj(content);
    const description =
      typeof project.description === 'string' ? collapse(project.description) : '';
    const milestones = list(project.milestones).flatMap((value) => {
      const m = obj(value);
      const text = typeof m.title === 'string' ? collapse(m.title) : '';
      return typeof m.id === 'string' && text ? [{ block: `m:${m.id}`, text }] : [];
    });
    return [...(description ? [{ block: 'd', text: description }] : []), ...milestones];
  }
  if (kind === 'whiteboard') {
    // Tableau blanc (ADR 0023) : un passage par objet qui porte du texte (`w:<id>`), jamais
    // l'encre ni un objet d'un type inconnu.
    const field: Record<string, string> = {
      note: 'text',
      shape: 'text',
      text: 'text',
      frame: 'title',
      connector: 'label',
    };
    return list(obj(content).items).flatMap((value) => {
      const item = obj(value);
      const found = Object.hasOwn(field, String(item.type)) ? item[field[String(item.type)]] : null;
      const text = typeof found === 'string' ? collapse(found) : '';
      return typeof item.id === 'string' && item.id && text
        ? [{ block: `w:${item.id}`, text }]
        : [];
    });
  }
  return [];
}

/**
 * Mots d'un texte pour la recherche des lignes, sous leur forme comparée : coupés à tout ce qui
 * n'est ni lettre, ni chiffre, ni signe combinant (« Col·lecció » : « col », « leccio »), sans
 * les morceaux faits de signes seuls, puis repliés par la règle commune (`foldText` : casse,
 * accents des lettres latines, lettres qui ne se décomposent pas ; les signes des autres
 * écritures restent). Miroir de `title_words` dans le cœur.
 */
export const titleWords = (s: string) =>
  (s.match(/[\p{Alphabetic}\p{N}\p{M}]+/gu) ?? [])
    .filter((word) => /[\p{Alphabetic}\p{N}]/u.test(word))
    .map(foldText);

/**
 * Le titre d'une ligne porte-t-il chaque mot de la saisie, au début d'un des siens ? Règle des
 * lignes proposées par « [[ » (ADR 0021 §5), miroir de `title_has_words` dans le cœur (suite
 * partagée `row_search_cases.json`) : casse et accents des lettres latines ignorés, lettres qui
 * ne se décomposent pas trouvées par leur écriture simple, les autres signes comptent.
 */
export function rowTitleMatches(title: string, query: string): boolean {
  const words = titleWords(query);
  const own = titleWords(title);
  return words.length > 0 && words.every((word) => own.some((w) => w.startsWith(word)));
}
