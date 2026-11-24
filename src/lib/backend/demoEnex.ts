import type { ConvertedExport, ConvertedPage } from '@/lib/notionImport';

/**
 * Import Evernote du moteur de démonstration : une conversion simple d'un `.enex` (titres,
 * paragraphes, listes, cases à cocher), sans les fichiers. Le cœur (`inkoi_core::enex`) fait le
 * vrai travail : images, pièces jointes, étiquettes, dates, carnets multiples.
 */

type Block = Record<string, unknown>;

const text = (value: string) => (value.trim() ? [{ type: 'text', text: value.trim() }] : []);
const paragraph = (value: string): Block => ({ type: 'paragraph', content: text(value) });

/** Identifiant stable (FNV-1a) : un second import ne duplique rien. */
function stableId(key: string): string {
  let hash = 0x811c9dc5;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return `evernote-${hash.toString(16).padStart(8, '0')}`;
}

/** Blocs d'un contenu ENML (`<en-note>`). */
export function enmlBlocks(enml: string): Block[] {
  const doc = new DOMParser().parseFromString(enml, 'text/html');
  const root = doc.querySelector('en-note') ?? doc.body;
  const blocks: Block[] = [];
  let tasks: Block[] = [];
  const flush = () => {
    if (tasks.length) blocks.push({ type: 'taskList', content: tasks });
    tasks = [];
  };
  for (const element of Array.from(root.children)) {
    const name = element.tagName.toLowerCase();
    const todo = element.querySelector(':scope > en-todo');
    if (todo) {
      tasks.push({
        type: 'taskItem',
        attrs: { checked: todo.getAttribute('checked') === 'true' },
        content: [paragraph(element.textContent ?? '')],
      });
      continue;
    }
    flush();
    if (/^h[1-3]$/.test(name))
      blocks.push({
        type: 'heading',
        attrs: { level: Number(name[1]) },
        content: text(element.textContent ?? ''),
      });
    else if (name === 'ul' || name === 'ol')
      blocks.push({
        type: name === 'ul' ? 'bulletList' : 'orderedList',
        content: Array.from(element.querySelectorAll(':scope > li')).map((li) => ({
          type: 'listItem',
          content: [paragraph(li.textContent ?? '')],
        })),
      });
    else if ((element.textContent ?? '').trim()) blocks.push(paragraph(element.textContent ?? ''));
  }
  flush();
  return blocks.length ? blocks : [{ type: 'paragraph' }];
}

/** Notes d'un `.enex`, converties ; `existing` : pages déjà présentes (ignorées). */
export function readEnex(xml: string, existing: Set<string>): ConvertedExport {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const pages: ConvertedPage[] = [];
  let skipped = 0;
  Array.from(doc.getElementsByTagName('note')).forEach((note, index) => {
    const field = (name: string) => note.getElementsByTagName(name)[0]?.textContent ?? '';
    const title = field('title').trim();
    const id = stableId(`${title}/${field('created')}/${index}`);
    if (existing.has(id)) {
      skipped++;
      return;
    }
    pages.push({
      id,
      parentId: null,
      title,
      icon: null,
      kind: 'document',
      content: { type: 'doc', content: enmlBlocks(field('content')) },
      position: index + 1,
    });
  });
  return {
    pages,
    attachments: [],
    report: { databases: 0, rows: 0, attachments: 0, skipped, issues: [], issuesOmitted: 0 },
  };
}
