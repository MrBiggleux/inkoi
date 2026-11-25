import type {
  ProjectBoard,
  ProjectField,
  ProjectItem,
  ProjectItemMove,
  ProjectSummary,
  ProjectView,
} from '@bestiaire/connectors';

/** Disposition affichée : colonnes (Kanban) ou liste. */
export type ProjectLayout = 'board' | 'table';

/** Une colonne du tableau : une option ou une itération du champ choisi, ou « sans valeur ». */
export interface ProjectColumn {
  /** Option ou itération ; `null` : éléments sans valeur pour ce champ. */
  id: string | null;
  name: string;
  /** Couleur nommée de GitHub (`gray`, `blue`…), traduite en teinte du thème par `hueOf`. */
  color: string | null;
  items: ProjectItem[];
}

/** Champs qui peuvent faire des colonnes : choix unique et itération. */
export const columnFields = (board: ProjectBoard): ProjectField[] =>
  board.fields.filter((f) => f.kind === 'single-select' || f.kind === 'iteration');

/**
 * Champ des colonnes : celui de la vue enregistrée s'il existe encore, sinon « Status », sinon le
 * premier champ à choix unique ou itération.
 */
export function defaultColumnField(board: ProjectBoard, view?: ProjectView | null): string | null {
  const fields = columnFields(board);
  // Le regroupement d'une liste ne fait pas ses colonnes ; un tableau sans colonnes prend celui-ci.
  const wanted = view?.columnField ?? (view?.layout === 'board' ? view.groupField : null);
  if (wanted && fields.some((f) => f.id === wanted)) return wanted;
  return board.statusField?.id ?? fields[0]?.id ?? null;
}

/** Valeur d'un élément pour un champ (option ou itération), en tenant compte des anciens caches. */
export function valueOf(board: ProjectBoard, item: ProjectItem, fieldId: string): string | null {
  const value = item.values?.[fieldId];
  if (value) return value;
  // Réponse gardée avant `values` : seul le champ des colonnes était connu.
  return board.statusField?.id === fieldId ? item.status : null;
}

/**
 * Colonnes d'un champ, dans l'ordre de ses options, précédées de « sans valeur » (comme sur
 * GitHub) quand des éléments n'en ont pas. L'ordre des éléments est celui du projet.
 */
export function columnsOf(
  board: ProjectBoard,
  fieldId: string | null,
  items: readonly ProjectItem[] = board.items,
): ProjectColumn[] {
  const field = board.fields.find((f) => f.id === fieldId);
  if (!field) return [{ id: null, name: '', color: null, items: [...items] }];
  const columns = new Map<string | null, ProjectColumn>([
    [null, { id: null, name: '', color: null, items: [] }],
  ]);
  for (const option of field.options)
    columns.set(option.id, { id: option.id, name: option.name, color: option.color, items: [] });
  for (const item of items) {
    const value = valueOf(board, item, field.id);
    (columns.get(value) ?? columns.get(null)!).items.push(item);
  }
  const out = [...columns.values()];
  return out[0].items.length ? out : out.slice(1);
}

/** Demande de déplacement d'un élément vers une colonne (`null` : retirer la valeur). */
export function moveInput(
  board: ProjectBoard,
  itemId: string,
  fieldId: string,
  value: string | null,
): ProjectItemMove {
  const field = board.fields.find((f) => f.id === fieldId);
  const iteration = field?.kind === 'iteration';
  return {
    projectId: board.project.id,
    itemId,
    fieldId,
    optionId: iteration ? null : value,
    iterationId: iteration ? value : null,
  };
}

/** Le tableau après un déplacement, affiché tout de suite (la réponse ou le rejeu suivront). */
export function applyMove(
  board: ProjectBoard,
  itemId: string,
  fieldId: string,
  value: string | null,
): ProjectBoard {
  const field = board.fields.find((f) => f.id === fieldId);
  return {
    ...board,
    items: board.items.map((item) => {
      if (item.id !== itemId) return item;
      const values = { ...(item.values ?? {}) };
      if (value) values[fieldId] = value;
      else delete values[fieldId];
      return {
        ...item,
        values,
        status: board.statusField?.id === fieldId ? value : item.status,
        iteration:
          field?.kind === 'iteration'
            ? (field.options.find((o) => o.id === value)?.name ?? null)
            : item.iteration,
      };
    }),
  };
}

/* ── Filtre façon GitHub ─────────────────────────────────────────────────── */

interface Term {
  key: string | null;
  /** Valeurs acceptées (séparées par des virgules), en minuscules. */
  values: string[];
  negate: boolean;
}

/** Découpe un filtre : `label:bug -assignee:zoe "mot exact" status:Todo,"In progress"`. */
export function parseFilter(filter: string): Term[] {
  const terms: Term[] = [];
  const re = /(-)?(?:([\p{L}\p{N}_-]+):)?((?:"[^"]*"|[^\s"]+)+|"[^"]*")/gu;
  for (const m of filter.matchAll(re)) {
    const values = [...m[3].matchAll(/"([^"]*)"|([^,"]+)/g)]
      .map((v) => (v[1] ?? v[2]).trim().toLowerCase())
      .filter(Boolean);
    if (!values.length) continue;
    terms.push({ key: m[2]?.toLowerCase() ?? null, values, negate: !!m[1] });
  }
  return terms;
}

const lower = (s: string | null | undefined) => (s ?? '').toLowerCase();

/** Un élément répond-il à un terme ? `undefined` : clé inconnue, le terme est ignoré. */
function matchTerm(board: ProjectBoard, item: ProjectItem, term: Term): boolean | undefined {
  const { key, values } = term;
  const value = values.join(' ');
  if (key === null)
    return (
      lower(item.title).includes(value) ||
      lower(item.repository).includes(value) ||
      `#${item.number ?? ''}` === value
    );
  if (key === 'label') return item.labels.some((l) => values.includes(lower(l.name)));
  if (key === 'assignee')
    return item.assignees.some((a) => values.includes(lower(a.login).replace(/^@/, '')));
  if (key === 'repo') return values.includes(lower(item.repository));
  if (key === 'is')
    return values.some((v) =>
      v === 'issue'
        ? item.kind === 'issue'
        : v === 'pr'
          ? item.kind === 'pull-request'
          : v === 'draft'
            ? item.kind === 'draft-issue' || item.state === 'draft'
            : v === 'open'
              ? item.state === 'open' || item.state === 'draft'
              : v === 'closed'
                ? item.state === 'closed' || item.state === 'merged'
                : v === 'merged'
                  ? item.state === 'merged'
                  : false,
    );
  if (key === 'no') {
    if (value === 'label') return item.labels.length === 0;
    if (value === 'assignee') return item.assignees.length === 0;
    const field = board.fields.find((f) => lower(f.name) === value);
    return field ? !valueOf(board, item, field.id) : undefined;
  }
  // `status:Todo`, `sprint:"Sprint 2"`, `priorité:haute` : champ à choix unique ou itération.
  const field = board.fields.find((f) => lower(f.name) === key && f.options.length);
  if (!field) return undefined;
  const current = valueOf(board, item, field.id);
  const name = lower(field.options.find((o) => o.id === current)?.name);
  return values.includes(name);
}

/**
 * Éléments qui répondent au filtre (celui d'une vue enregistrée de GitHub, ou saisi) : termes
 * reconnus `label:`, `assignee:`, `repo:`, `is:`, `no:`, `<champ>:` (valeurs séparées par des
 * virgules, `-` pour exclure) et mots du titre ; les autres clés sont ignorées.
 */
export function filterItems(board: ProjectBoard, filter: string): ProjectItem[] {
  const terms = parseFilter(filter);
  if (!terms.length) return board.items;
  return board.items.filter((item) =>
    terms.every((term) => {
      const match = matchTerm(board, item, term);
      return match === undefined || match !== term.negate;
    }),
  );
}

/* ── Projets ─────────────────────────────────────────────────────────────── */

/** Projets du compte et du dépôt ouvert dans les issues, sans doublon, ouverts d'abord. */
export function mergeProjects(...lists: (readonly ProjectSummary[])[]): ProjectSummary[] {
  const seen = new Map<string, ProjectSummary>();
  for (const list of lists)
    for (const project of list) if (!seen.has(project.id)) seen.set(project.id, project);
  return [...seen.values()].sort((a, b) => Number(a.closed) - Number(b.closed));
}

/** Couleur nommée de GitHub → teinte du thème (`--hue-*`). */
export function hueOf(color: string | null | undefined): string {
  const known = ['gray', 'blue', 'green', 'yellow', 'orange', 'red', 'pink', 'purple'];
  return known.includes(color ?? '') ? color! : 'gray';
}

/* ── Mémoire locale ──────────────────────────────────────────────────────── */

const MEMORY = 'notylus.github.projects';

interface Memory {
  /** Dernier projet ouvert, par compte. */
  projects?: Record<string, string>;
  layout?: ProjectLayout;
}

function readMemory(): Memory {
  try {
    const raw = localStorage.getItem(MEMORY);
    return raw ? (JSON.parse(raw) as Memory) : {};
  } catch {
    return {};
  }
}

function writeMemory(patch: (m: Memory) => Memory) {
  try {
    localStorage.setItem(MEMORY, JSON.stringify(patch(readMemory())));
  } catch {
    // Stockage indisponible : le choix n'est simplement pas gardé.
  }
}

export const rememberedProject = (account: string) => readMemory().projects?.[account] ?? null;
export const rememberedLayout = (): ProjectLayout => readMemory().layout ?? 'board';

export function rememberProject(account: string, projectId: string) {
  writeMemory((m) => ({ ...m, projects: { ...m.projects, [account]: projectId } }));
}

export function rememberLayout(layout: ProjectLayout) {
  writeMemory((m) => ({ ...m, layout }));
}
