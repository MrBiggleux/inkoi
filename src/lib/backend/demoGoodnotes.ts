import type {
  GoodnotesBackup,
  GoodnotesImportRequest,
  GoodnotesLine,
  GoodnotesNotTaken,
  GoodnotesProgress,
  GoodnotesReport,
} from '../goodnotes';
import type { NotebookPage, Page } from '../types';
import { BackendError } from './errors';
import type { Backend } from './index';

/*
 * Import GoodNotes simulé (#559) : même règle que `inkoi_core::goodnotes`, sur une sauvegarde
 * fictive (aucun fichier n'est lu) : dossiers recréés sous un dossier daté, un carnet par carnet
 * de la sauvegarde, ses pages à la taille du fond, ce qui n'est pas repris compté, un carnet
 * illisible qui n'arrête pas l'import. Un carnet déjà importé n'est pas recréé ; l'annulation
 * laisse complets les carnets arrivés et liste le reste. Les fonds PDF ne sont pas simulés : la
 * démo ne garde aucun PDF, ses pages sont blanches à la taille du fond.
 */

interface DemoNotebook {
  /** Identifiant GoodNotes : le même à chaque import (le cœur en tire celui du carnet). */
  id: string;
  path: string;
  title: string;
  pages: number;
  /** Fond en paysage (planificateur) : pages à la taille d'un A4 en paysage (ADR 0022). */
  landscape?: boolean;
  notTaken: Partial<GoodnotesNotTaken>;
  /** Carnet illisible : ligne en échec, l'import continue. */
  broken?: string;
}

const FOLDER_ICONS: Record<string, string> = { Travail: '💼', Études: '🎓', 'Études/2026': '🟩' };

const NOTEBOOKS: DemoNotebook[] = [
  {
    id: 'gn-agenda',
    path: 'Travail/Agenda 2027.goodnotes',
    title: 'Agenda 2027',
    pages: 24,
    landscape: true,
    notTaken: { strokes: 86, images: 4 },
  },
  {
    id: 'gn-reunions',
    path: 'Travail/Réunions.goodnotes',
    title: 'Réunions',
    pages: 12,
    notTaken: { strokes: 312, texts: 2 },
  },
  {
    id: 'gn-physique',
    path: 'Études/2026/Physique.goodnotes',
    title: 'Physique',
    pages: 18,
    notTaken: { strokes: 540, images: 9, unknown: 1 },
  },
  {
    id: 'gn-croquis',
    path: 'Croquis.goodnotes',
    title: 'Croquis',
    pages: 6,
    notTaken: { strokes: 75 },
  },
  {
    id: 'gn-ancien',
    path: 'Études/Ancien carnet.goodnotes',
    title: 'Ancien carnet',
    pages: 0,
    notTaken: {},
    broken: 'goodnotes.unsupportedVersion',
  },
];

const A4_LANDSCAPE = { width: 841.89, height: 595.28 };
const TOKEN = 'demo-goodnotes';

const notTaken = (n: Partial<GoodnotesNotTaken>): GoodnotesNotTaken => ({
  strokes: n.strokes ?? 0,
  texts: n.texts ?? 0,
  images: n.images ?? 0,
  unknown: n.unknown ?? 0,
  unreadablePages: n.unreadablePages ?? 0,
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createDemoGoodnotes(exists: (id: string) => boolean) {
  const runs = new Map<string, { cancelled: boolean }>();
  /** Carnet GoodNotes → carnet créé (le cœur le tire de l'identifiant GoodNotes). */
  const imported = new Map<string, string>();
  const tokens = new Set<string>();

  const choose = (): GoodnotesBackup => {
    const token = `${TOKEN}-${tokens.size + 1}`;
    tokens.add(token);
    const folders = new Set<string>();
    for (const nb of NOTEBOOKS) {
      const parts = nb.path.split('/').slice(0, -1);
      parts.forEach((_, i) => folders.add(parts.slice(0, i + 1).join('/')));
    }
    return {
      token,
      name: 'GoodNotes.zip',
      notebooks: NOTEBOOKS.length,
      folders: folders.size,
      bytes: 187_400_000,
    };
  };

  const run = async (
    backend: Backend,
    request: GoodnotesImportRequest,
    onProgress: (progress: GoodnotesProgress) => void,
  ): Promise<GoodnotesReport> => {
    // Un seul import à la fois, comme le cœur (`GoodnotesError::Busy`).
    if (runs.size > 0) throw new BackendError('goodnotesImportRunning');
    if (!tokens.delete(request.token)) throw new BackendError('pathNotAllowed');
    const state = { cancelled: false };
    runs.set(request.opId, state);
    const report: GoodnotesReport = {
      pages: 0,
      databases: 0,
      rows: 0,
      attachments: 0,
      attachmentsReused: 0,
      skipped: 0,
      updated: 0,
      updatedIds: [],
      kept: 0,
      unchanged: 0,
      folderId: null,
      issues: [{ page: '', code: 'emptyFolder', detail: 'Archives' }],
      issuesOmitted: 0,
      notebooks: 0,
      folders: 0,
      notebookPages: 0,
      notTaken: notTaken({}),
      lines: [],
      cancelled: false,
      stopped: null,
      remaining: [],
    };
    const folders = new Map<string, string>();
    const folder = async (path: string[]): Promise<string> => {
      if (!report.folderId || !exists(report.folderId)) {
        report.folderId = (
          await backend.createPage(
            { parentId: null, title: request.folderTitle, icon: '✍️', kind: 'folder' },
            request.spaceId,
          )
        ).id;
        report.pages++;
      }
      let parent = report.folderId;
      for (let i = 1; i <= path.length; i++) {
        const key = path.slice(0, i).join('/');
        let id = folders.get(key);
        if (!id) {
          id = (
            await backend.createPage({
              parentId: parent,
              title: path[i - 1],
              icon: FOLDER_ICONS[key] ?? '📁',
              kind: 'folder',
            })
          ).id;
          folders.set(key, id);
          report.pages++;
          report.folders++;
        }
        parent = id;
      }
      return parent;
    };
    try {
      for (const [index, nb] of NOTEBOOKS.entries()) {
        if (state.cancelled) {
          report.cancelled = true;
          report.remaining.push(nb.path);
          continue;
        }
        const line: GoodnotesLine = {
          title: nb.title,
          path: nb.path,
          status: 'created',
          pages: nb.pages,
          pagesAdded: 0,
          pagesUpdated: 0,
          pagesKept: 0,
          pagesDeleted: 0,
          pagesMissing: 0,
          pagesUnknown: 0,
          backgroundsMissing: 0,
          // Compté seulement pour un carnet lu (comme le cœur).
          notTaken: notTaken({}),
          error: null,
          pageId: null,
        };
        const progress = (pagesDone: number) =>
          onProgress({
            notebook: index + 1,
            notebooks: NOTEBOOKS.length,
            title: nb.title,
            pagesDone,
            pages: nb.pages,
          });
        progress(0);
        if (nb.broken) {
          await wait(200);
          line.status = 'failed';
          line.error = nb.broken;
          report.lines.push(line);
          continue;
        }
        const already = imported.get(nb.id);
        if (already && exists(already)) {
          line.status = request.reimport ? 'unchanged' : 'alreadyThere';
          line.pageId = already;
          if (request.reimport) report.unchanged++;
          else report.skipped++;
          report.lines.push(line);
          continue;
        }
        // Lecture du carnet, page par page : c'est là que l'annulation se voit.
        let cancelled = false;
        for (let done = 0; done < nb.pages; done += 3) {
          progress(done);
          await wait(120);
          if (state.cancelled) {
            cancelled = true;
            break;
          }
        }
        if (cancelled) {
          report.cancelled = true;
          report.remaining.push(nb.path);
          continue;
        }
        progress(nb.pages);
        line.notTaken = notTaken(nb.notTaken);
        const parent = await folder(nb.path.split('/').slice(0, -1));
        const page: Page = await backend.createPage({
          parentId: parent,
          title: nb.title,
          icon: null,
          kind: 'notebook',
        });
        const pages: NotebookPage[] = Array.from({ length: nb.pages }, (_, i) => ({
          id: `${nb.id}-p${i + 1}`,
          paper: 'blank',
          paperColor: 'white',
          strokes: [],
          ...(nb.landscape && { size: { ...A4_LANDSCAPE } }),
        }));
        await backend.updatePage(page.id, {
          content: { paper: 'blank', paperColor: 'white', pages },
        });
        imported.set(nb.id, page.id);
        line.pageId = page.id;
        line.pagesAdded = nb.pages;
        report.pages++;
        report.notebooks++;
        report.notebookPages += nb.pages;
        report.attachments++;
        report.lines.push(line);
      }
    } finally {
      runs.delete(request.opId);
    }
    for (const line of report.lines) {
      report.notTaken.strokes += line.notTaken.strokes;
      report.notTaken.texts += line.notTaken.texts;
      report.notTaken.images += line.notTaken.images;
      report.notTaken.unknown += line.notTaken.unknown;
      report.notTaken.unreadablePages += line.notTaken.unreadablePages;
    }
    return report;
  };

  const cancel = (opId: string) => {
    const state = runs.get(opId);
    if (state) state.cancelled = true;
  };

  return { choose, run, cancel };
}
