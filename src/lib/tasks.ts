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
  /** Ligne de la base, ou identifiant de la date dans le document. */
  rowId: string;
  /** Propriété date de la base, ou `mention` pour un document. */
  propertyId: string;
  title: string;
  /** `YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm`, heure locale. */
  date: string;
  /** `none`, ou minutes avant l'échéance. */
  reminder: string;
  done: boolean;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** `agendaItems` : une tâche par date renseignée de chaque ligne. */
export function databaseTasks(pageId: string, content: unknown): TaskItem[] {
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

interface JsonNode {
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

/**
 * `documentAgendaItems` : les dates avec rappel, et les dates écrites dans une tâche (case à
 * cocher), terminées quand la tâche est cochée.
 */
export function documentTasks(pageId: string, content: unknown): TaskItem[] {
  const items: TaskItem[] = [];
  const visit = (node: JsonNode, task: JsonNode | null, block: JsonNode | null) => {
    if (!node || typeof node !== 'object') return;
    const inTask = node.type === 'taskItem' ? node : task;
    const textBlock = node.content?.some((c) => c.type === 'text' || c.type === 'dateMention')
      ? node
      : block;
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
          done: inTask ? inTask.attrs?.checked === true : node.attrs.done === true,
        });
      }
    }
    for (const child of node.content ?? []) visit(child, inTask, textBlock);
  };
  visit(content as JsonNode, null, null);
  return items.filter((i) => i.rowId);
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
}

/** Inkoi en arrière-plan : zone de notification et lancement avec la session. */
export interface BackgroundSettings {
  tray: boolean;
  autostart: boolean;
  /** Raccourci global de la note rapide (#298), désactivé par défaut. */
  quickNoteShortcut: boolean;
}

/** Tâches d'une page selon son type. */
export function pageTasks(page: { id: string; kind: string; content: unknown }): TaskItem[] {
  if (page.kind === 'database') return databaseTasks(page.id, page.content);
  if (page.kind === 'document') return documentTasks(page.id, page.content);
  return [];
}
