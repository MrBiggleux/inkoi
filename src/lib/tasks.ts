/**
 * Tâches d'une page (#98) : une date d'une ligne de base, ou une date écrite dans un document
 * (avec un rappel, ou dans une case à cocher). Miroir exact de `inkoi_core::tasks::extract`,
 * vérifié par la suite de cas partagée `crates/inkoi-core/tests/fixtures/tasks_cases.json`.
 *
 * Sans dépendance (ni traduction ni interface) : le moteur de démonstration l'importe. Un titre
 * vide reste vide ici ; l'interface affiche un titre par défaut traduit (`withFallbackTitle`).
 */

export interface TaskItem {
  pageId: string;
  /** Ligne de la base, identifiant de la date ou de la tâche dans le document. */
  rowId: string;
  /**
   * Propriété date de la base ; `mention` pour une date écrite dans un document ; `task` pour
   * l'échéance d'une case à cocher (attributs du bloc) ; `bullet` pour une puce du registre.
   */
  propertyId: string;
  title: string;
  /** `YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm`, heure locale. */
  date: string;
  /** `none`, minutes avant l'échéance, ou `at:YYYY-MM-DDTHH:mm` (moment choisi). */
  reminder: string;
  done: boolean;
  /** Tâche d'un document (`task`) : priorité, indicateur, répétition, absents par défaut. */
  priority?: TaskPriority;
  flagged?: boolean;
  repeat?: TaskRepeat;
  /**
   * Tâche écrite dans le contenu d'une ligne de base (ADR 0021 §5) : la ligne qui la porte.
   * `rowId` est alors l'identifiant de la tâche dans ce contenu, comme dans un document.
   */
  sourceRow?: string;
}

export const TASK_PRIORITIES = ['low', 'medium', 'high'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_REPEATS = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const;
export type TaskRepeat = (typeof TASK_REPEATS)[number];

const isPriority = (v: unknown): v is TaskPriority =>
  (TASK_PRIORITIES as readonly unknown[]).includes(v);
const isRepeat = (v: unknown): v is TaskRepeat => (TASK_REPEATS as readonly unknown[]).includes(v);

/** `YYYY-MM-DD` valide. */
export const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v);

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * Échéance suivante d'une tâche répétée, après `day` (`YYYY-MM-DD`). Le mois et l'année gardent
 * le jour, ramené au dernier du mois s'il n'existe pas (31 janvier → 28 ou 29 février).
 */
export function nextOccurrence(day: string, repeat: TaskRepeat): string {
  const [y, m, d] = day.split('-').map(Number);
  const clamp = (year: number, month: number) =>
    new Date(year, month, Math.min(d, new Date(year, month + 1, 0).getDate()));
  switch (repeat) {
    case 'daily':
      return dayOf(new Date(y, m - 1, d + 1));
    case 'weekly':
      return dayOf(new Date(y, m - 1, d + 7));
    case 'weekdays': {
      const next = new Date(y, m - 1, d + 1);
      while (next.getDay() === 0 || next.getDay() === 6) next.setDate(next.getDate() + 1);
      return dayOf(next);
    }
    case 'monthly':
      return dayOf(clamp(y + Math.floor(m / 12), m % 12));
    case 'yearly':
      return dayOf(clamp(y + 1, m - 1));
  }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * `agendaItems` : une tâche par date renseignée de chaque ligne, puis les tâches du contenu de
 * chaque ligne qui en a un (ADR 0021 §5), avec la ligne pour source. Une ligne sans identifiant
 * n'en donne pas. Les lignes allégées que lit l'interface n'ont pas leur contenu : seules leurs
 * cellules donnent des tâches (`store/agenda.ts` garde les autres).
 */
export function databaseTasks(pageId: string, content: unknown): TaskItem[] {
  const rowTasks = list(obj(content).rows).flatMap((raw) => {
    const row = obj(raw);
    const rowContent = row.content;
    if (typeof row.id !== 'string' || !rowContent || typeof rowContent !== 'object') return [];
    return rowContentTasks(pageId, row.id, rowContent);
  });
  return [...cellTasks(pageId, content), ...rowTasks];
}

/** Tâches du contenu d'une ligne : celles d'un document (sans registre du jour), avec leur ligne. */
export function rowContentTasks(pageId: string, rowId: string, content: unknown): TaskItem[] {
  return documentTasks(pageId, content).map((task) => ({ ...task, sourceRow: rowId }));
}

/** Une tâche par date renseignée de chaque ligne (cellules). */
function cellTasks(pageId: string, content: unknown): TaskItem[] {
  const properties = list(obj(content).properties).map(obj);
  const title = properties.find((p) => p.type === 'title') ?? properties[0];
  const dates = properties.filter((p) => p.type === 'date');
  const done = (cells: Json) =>
    properties.some((p) => {
      const value = cells[String(p.id)];
      if (p.type === 'checkbox') return value === true;
      if (p.type === 'select')
        return list(p.options).some((o) => obj(o).id === value && obj(o).done === true);
      return false;
    });
  return list(obj(content).rows).flatMap((raw) => {
    const row = obj(raw);
    const cells = obj(row.cells);
    return dates.flatMap((property) => {
      const date = cells[String(property.id)];
      if (typeof date !== 'string' || !date) return [];
      return [
        {
          pageId,
          rowId: String(row.id ?? ''),
          propertyId: String(property.id),
          title: String((title && cells[String(title.id)]) ?? ''),
          date,
          reminder: typeof property.reminder === 'string' ? property.reminder : 'none',
          done: done(cells),
        },
      ];
    });
  });
}

export interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
}

/** Texte d'un bloc sans ses puces de date (le titre de l'échéance). */
function blockText(node: JsonNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'dateMention') return '';
  if (node.type === 'pageMention') return String(node.attrs?.title ?? '');
  if (node.type === 'personMention') return `@${String(node.attrs?.name ?? '')}`;
  return (node.content ?? []).map(blockText).join('');
}

/** Puce de tâche du bullet journal (#116) encore à faire ou faite (ni migrée, ni planifiée, ni abandonnée). */
export function isBulletTask(node: { type?: string; attrs?: Record<string, unknown> }): boolean {
  if (node.type !== 'bulletEntry') return false;
  const kind = node.attrs?.kind ?? 'task';
  const state = node.attrs?.state ?? 'open';
  return kind === 'task' && (state === 'open' || state === 'done');
}

/** Ligne propre d'une entrée (son premier paragraphe), sans ses entrées imbriquées. */
const ownLine = (node: JsonNode): JsonNode | null =>
  node.content?.find((c) => c.type === 'paragraph') ?? null;

/**
 * Blocs « carte » et, dans l'ordre, leurs attributs qui peuvent nommer la tâche qui ne contient
 * qu'eux : un lien affiché en aperçu dans une tâche laisse sa première ligne vide au-dessus de la
 * carte. Même table dans le cœur (`tasks.rs`, `CARD_TITLES`).
 */
export const CARD_TITLES: Readonly<Record<string, readonly string[]>> = {
  linkPreview: ['title', 'siteTitle', 'url'],
  pageLink: ['title'],
  jiraIssue: ['reference'],
  githubIssue: ['title'],
  confluencePage: ['title', 'reference'],
};

/** Titre d'une case à cocher : sa ligne, sinon le titre (ou l'adresse) de sa première carte. */
function taskTitle(node: JsonNode): string {
  const line = ownLine(node);
  const text = (line ? blockText(line) : '').replace(/\s+/g, ' ').trim();
  if (text) return text;
  for (const child of node.content ?? [])
    for (const attr of CARD_TITLES[child.type ?? ''] ?? []) {
      const value = child.attrs?.[attr];
      if (typeof value === 'string' && value.trim()) return value.replace(/\s+/g, ' ').trim();
    }
  return '';
}

const hasDate = (node: JsonNode): boolean =>
  (node.type === 'dateMention' && typeof node.attrs?.date === 'string' && !!node.attrs.date) ||
  (node.content ?? []).some(hasDate);

/** Titre d'une puce de tâche : le texte de sa ligne propre, espaces resserrées, sans ses dates. */
const bulletTitle = (line: JsonNode | null): string =>
  (line ? blockText(line) : '').replace(/\s+/g, ' ').trim();

/**
 * Une puce de tâche qui a quelque chose à faire : un titre, ou une date sur sa ligne (l'index la
 * retient alors par cette date). Une puce vide (celle d'un registre tout juste créé) n'en est pas
 * une, et ni un saut de ligne, ni une note de bas de page, ni une mention de page sans titre ne la
 * nomment. Règle unique : l'index des tâches (`documentTasks`) et le compteur d'avancement
 * (`countTasks`, `taskProgress.ts`) passent par ici.
 */
export function isNamedBullet(node: JsonNode): boolean {
  const line = ownLine(node);
  return !!line && (!!bulletTitle(line) || hasDate(line));
}

/** Préfixe de l'identifiant d'une puce sans date : `bullet:<rang parmi les puces de tâches>`. */
export const BULLET_ROW = 'bullet:';

/**
 * `documentAgendaItems` : les dates avec rappel, et les dates écrites dans une tâche (case à
 * cocher ou puce de tâche du bullet journal), terminées quand la tâche est faite. Dans le registre
 * d'un jour (`day`, #114), une puce de tâche sans date prend le jour du registre (#116).
 */
export function documentTasks(
  pageId: string,
  content: unknown,
  day: string | null = null,
): TaskItem[] {
  const items: TaskItem[] = [];
  let bullets = 0;
  const visit = (node: JsonNode, task: JsonNode | null, block: JsonNode | null) => {
    if (!node || typeof node !== 'object') return;
    const bullet = isBulletTask(node);
    const inTask = node.type === 'taskItem' || bullet ? node : task;
    const textBlock = node.content?.some((c) => c.type === 'text' || c.type === 'dateMention')
      ? node
      : block;
    if (bullet) {
      const rank = bullets++;
      const line = ownLine(node);
      const title = bulletTitle(line);
      // Puce vide (celle du registre tout juste créé) : rien à faire (`isNamedBullet`). Une date
      // sur la ligne porte la puce elle-même, plus bas.
      if (day && title && !(line && hasDate(line)))
        items.push({
          pageId,
          rowId: `${BULLET_ROW}${rank}`,
          propertyId: 'bullet',
          title,
          date: day,
          reminder: 'none',
          done: node.attrs?.state === 'done',
        });
    }
    // Échéance posée sur la case à cocher (attributs du bloc, détails de la tâche).
    if (node.type === 'taskItem' && isDay(node.attrs?.due) && node.attrs?.id) {
      const attrs = node.attrs;
      const time =
        typeof attrs.time === 'string' && /^\d{2}:\d{2}$/.test(attrs.time) ? `T${attrs.time}` : '';
      items.push({
        pageId,
        rowId: String(attrs.id),
        propertyId: 'task',
        title: taskTitle(node),
        date: `${attrs.due}${time}`,
        reminder: typeof attrs.reminder === 'string' ? attrs.reminder : 'none',
        done: attrs.checked === true,
        ...(isPriority(attrs.priority) && { priority: attrs.priority }),
        ...(attrs.flagged === true && { flagged: true }),
        ...(isRepeat(attrs.repeat) && { repeat: attrs.repeat }),
      });
    }
    if (node.type === 'dateMention' && typeof node.attrs?.date === 'string' && node.attrs.date) {
      const reminder = typeof node.attrs.reminder === 'string' ? node.attrs.reminder : 'none';
      if (reminder !== 'none' || inTask) {
        const time =
          typeof node.attrs.time === 'string' && node.attrs.time ? `T${node.attrs.time}` : '';
        items.push({
          pageId,
          rowId: String(node.attrs.id ?? ''),
          propertyId: 'mention',
          title: (block ? blockText(block) : '').replace(/\s+/g, ' ').trim(),
          date: `${node.attrs.date}${time}`,
          reminder,
          done: !inTask
            ? node.attrs.done === true
            : inTask.type === 'taskItem'
              ? inTask.attrs?.checked === true
              : inTask.attrs?.state === 'done',
        });
      }
    }
    for (const child of node.content ?? []) visit(child, inTask, textBlock);
  };
  visit(content as JsonNode, null, null);
  return items.filter((i) => i.rowId);
}

/**
 * Jour d'un registre quotidien du bullet journal (`page_meta.appearance.bujo`, #114), sinon
 * `null` : ses puces de tâches sans date en prennent le jour.
 */
export function logDay(appearance: unknown): string | null {
  const bujo = obj(obj(appearance).bujo);
  return bujo.kind === 'daily' &&
    typeof bujo.period === 'string' &&
    /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(bujo.period)
    ? bujo.period
    : null;
}

/** Textes des rappels et du menu de l'icône, dans la langue de l'interface (`background.rs`). */
export interface ReminderTexts {
  /** « Rappel : {title} ». */
  reminder: string;
  /** Page inconnue. */
  tasks: string;
  /** « à {time} », avec son espace initiale. */
  atTime: string;
  untitledRow: string;
  untitledReminder: string;
  trayOpen: string;
  trayQuit: string;
  trayTooltip: string;
  /** Menu de l'icône : « Note rapide » (#298). */
  trayQuickNote: string;
}

/** Rappel envoyé par le cœur (notification déjà affichée par le système). */
export interface ReminderNotice {
  pageId: string;
  /** Titre de la tâche, heure comprise. */
  title: string;
  body: string;
  /** Tâche du contenu d'une ligne (ADR 0021 §5) : son identifiant et sa ligne. */
  rowId?: string;
  sourceRow?: string;
}

/** Inkoi en arrière-plan : zone de notification et lancement avec la session. */
export interface BackgroundSettings {
  tray: boolean;
  autostart: boolean;
  /** Raccourci global de la note rapide (#298), désactivé par défaut. */
  quickNoteShortcut: boolean;
}

/** Tâches d'une page selon son type. */
export function pageTasks(
  page: { id: string; kind: string; content: unknown },
  appearance: unknown = null,
): TaskItem[] {
  if (page.kind === 'database') return databaseTasks(page.id, page.content);
  if (page.kind === 'document') return documentTasks(page.id, page.content, logDay(appearance));
  return [];
}
