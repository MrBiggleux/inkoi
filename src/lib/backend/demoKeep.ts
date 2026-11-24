import { strFromU8, unzipSync } from 'fflate';
import type { ConvertedExport, ConvertedPage } from '@/lib/notionImport';

/**
 * Import Google Keep du moteur de démonstration : les `.json` d'un export Takeout (texte brut et
 * listes à cocher), sans les fichiers, étiquettes ni archives. Le cœur (`inkoi_core::keep`) fait
 * le vrai travail.
 */

type Block = Record<string, unknown>;

interface KeepNote {
  title?: string;
  textContent?: string;
  listContent?: { text?: string; isChecked?: boolean }[];
  isTrashed?: boolean;
  userEditedTimestampUsec?: number;
}

const paragraph = (text: string): Block =>
  text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };

/** Blocs d'une note : un paragraphe par ligne, puis la liste à cocher. */
export function keepBlocks(note: KeepNote): Block[] {
  const blocks: Block[] = (note.textContent ?? '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, i, all) => line || (i > 0 && all[i - 1]))
    .map(paragraph);
  while (blocks.length && !(blocks.at(-1) as { content?: unknown }).content) blocks.pop();
  if (note.listContent?.length)
    blocks.push({
      type: 'taskList',
      content: note.listContent.map((item) => ({
        type: 'taskItem',
        attrs: { checked: !!item.isChecked },
        content: [paragraph(item.text ?? '')],
      })),
    });
  return blocks.length ? blocks : [{ type: 'paragraph' }];
}

/** Notes d'un export Takeout (ZIP) ; `existing` : pages déjà présentes (ignorées). */
export function readKeep(zip: Uint8Array, existing: Set<string>): ConvertedExport {
  const pages: ConvertedPage[] = [];
  let skipped = 0;
  const entries = Object.entries(unzipSync(zip, { filter: (f) => f.name.endsWith('.json') }));
  const notes = entries
    .map(([path, data]) => {
      try {
        const note = JSON.parse(strFromU8(data)) as KeepNote;
        return 'textContent' in note || 'listContent' in note ? { path, note } : null;
      } catch {
        return null;
      }
    })
    .filter((n): n is { path: string; note: KeepNote } => !!n && !n.note.isTrashed)
    .sort((a, b) => (b.note.userEditedTimestampUsec ?? 0) - (a.note.userEditedTimestampUsec ?? 0));
  notes.forEach(({ path, note }, index) => {
    const id = `keep-${path.toLowerCase()}`;
    if (existing.has(id)) {
      skipped++;
      return;
    }
    pages.push({
      id,
      parentId: null,
      title: note.title?.trim() ?? '',
      icon: null,
      kind: 'document',
      content: { type: 'doc', content: keepBlocks(note) },
      position: index + 1,
    });
  });
  return {
    pages,
    attachments: [],
    report: { databases: 0, rows: 0, attachments: 0, skipped, issues: [], issuesOmitted: 0 },
  };
}
