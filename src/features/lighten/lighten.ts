import { create } from 'zustand';
import { freezePage } from '@/features/editor/editorFreeze';
import { describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import { flushPendingSaves } from '@/lib/hooks';
import type { LightenedPage } from '@/lib/types';
import { settleWrites, useWorkspace } from '@/store/workspace';

/** Image nommée dans le compte rendu : sa page et son texte de remplacement. */
export interface ReportedImage {
  title: string;
  alt: string;
}

/** Compte rendu d'un passage de « Alléger les pages ». */
export interface LightenReport {
  /** Pages réécrites, images sorties de leur contenu, poids de ce contenu avant et après. */
  pages: number;
  images: number;
  before: number;
  after: number;
  /** Images illisibles, restées dans leur page. */
  kept: ReportedImage[];
  /** Images dont le fichier garde ses métadonnées. */
  metadataKept: ReportedImage[];
  /** Pages que cette version ne peut pas réécrire. */
  readOnly: number;
  /** Pages restées comme elles étaient après une erreur. */
  failed: { title: string; message: string }[];
  /** Pages modifiées pendant leur conversion, et dont une fiche a gardé ses images : à relancer. */
  busy: string[];
  /** Pages qui restaient à faire quand le passage a été interrompu. */
  remaining: number;
}

interface LightenState {
  /** Passage en cours : pages faites, à faire, titre de la page en cours (`null` : recherche). */
  run: { done: number; total: number; title: string | null } | null;
  /** Compte rendu du dernier passage sur toutes les pages (Réglages › Données). */
  report: LightenReport | null;
}

export const useLighten = create<LightenState>(() => ({ run: null, report: null }));

let stopped = false;

/** Arrête le passage en cours après la page qu'il traite : elle finit, les suivantes restent. */
export function stopLighten() {
  stopped = true;
}

const titleOf = (id: string) =>
  useWorkspace.getState().pages.find((page) => page.id === id)?.title ?? '';

/**
 * La page réécrite se recharge. Document : la révision remplace son éditeur par un neuf, qui part
 * du nouvel état. Base : ses cellules n'ont pas changé, sa grille reste en place (une cellule
 * modifiée pendant la conversion ne part donc pas dans une copie « saisie périmée ») ; ses fiches
 * ouvertes ont déjà relu leur contenu. La liste des pages est relue au mieux : un échec ici ne
 * défait pas la conversion et ne laisse aucun éditeur gelé.
 */
async function reloadPage(id: string) {
  const workspace = useWorkspace.getState();
  if (workspace.pages.find((page) => page.id === id)?.kind !== 'database')
    useWorkspace.setState({
      revisions: { ...workspace.revisions, [id]: (workspace.revisions[id] ?? 0) + 1 },
    });
  await workspace.refresh([]).catch(() => undefined);
}

/**
 * Allège une page, ouverte ou non.
 *
 * Ce qui reste à l'écran part d'abord dans la base, puis la page est gelée, dans le même tour :
 * rien ne peut s'intercaler. Pendant le gel aucun enregistrement ne part de ses éditeurs
 * (`editorFreeze.ts`) ; le cœur convertit la page en une transaction ; les enregistrements
 * retenus repartent alors, un document par la fusion de sa mise à jour Yjs, jamais avec son JSON
 * d'avant. Rien ne peut donc écrire l'ancien contenu par-dessus, et rien de ce qui a été saisi
 * pendant la conversion n'est perdu.
 *
 * `again` : la fiche d'une ligne, sans fusion possible, a remis son contenu d'avant avec ce qui
 * y a été saisi pendant le gel ; la page est convertie une seconde fois, pas davantage.
 */
async function lightenOne(id: string, again = true): Promise<LightenedPage & { redo?: boolean }> {
  flushPendingSaves();
  const frozen = freezePage(id);
  let done: LightenedPage;
  try {
    await settleWrites();
    await frozen.settled();
    done = await backend.lightenPage(id);
  } catch (error) {
    frozen.thaw();
    throw error;
  }
  if (!done.images) {
    frozen.thaw();
    return done;
  }
  const redo = await frozen.rewritten();
  // Les enregistrements retenus sont dans la base avant qu'un nouvel éditeur ne la lise.
  await settleWrites();
  await reloadPage(id);
  if (!redo) return done;
  if (!again) return { ...done, redo: true };
  const second = await lightenOne(id, false);
  // Mêmes images, converties deux fois : le compte du premier passage, les restes du second.
  return { ...done, kept: second.kept, metadataKept: second.metadataKept, redo: second.redo };
}

/**
 * « Alléger les pages » (ADR 0020 §4) : les pages données, ou toutes celles qui portent encore
 * des images dans leur contenu (`null`). Une page à la fois ; `stopLighten` arrête entre deux
 * pages, et relancer reprend où le passage s'est arrêté (une page allégée n'a plus rien à sortir).
 * Rend le compte rendu, `null` si un passage est déjà en cours.
 */
export async function lightenPages(ids: string[] | null): Promise<LightenReport | null> {
  if (useLighten.getState().run) return null;
  stopped = false;
  const report: LightenReport = {
    pages: 0,
    images: 0,
    before: 0,
    after: 0,
    kept: [],
    metadataKept: [],
    readOnly: 0,
    failed: [],
    busy: [],
    remaining: 0,
  };
  useLighten.setState({ run: { done: 0, total: ids?.length ?? 0, title: null }, report: null });
  try {
    const targets = ids ?? (await backend.lightenCandidates());
    for (const [index, id] of targets.entries()) {
      if (stopped) {
        report.remaining = targets.length - index;
        break;
      }
      const title = titleOf(id);
      useLighten.setState({ run: { done: index, total: targets.length, title } });
      try {
        const done = await lightenOne(id);
        const named = (alt: string) => ({ title: done.title, alt });
        if (done.images) {
          report.pages += 1;
          report.images += done.images;
          report.before += done.before;
          report.after += done.after;
        }
        report.kept.push(...done.kept.map(named));
        report.metadataKept.push(...done.metadataKept.map(named));
        if (done.skipped === 'readOnly') report.readOnly += 1;
        if (done.redo) report.busy.push(done.title);
      } catch (error) {
        // La page est restée comme elle était (transaction) : les suivantes se font quand même.
        report.failed.push({ title, message: describeError(error) });
      }
    }
    return report;
  } finally {
    // Toutes les pages (`null`) : le compte rendu reste affiché dans les Réglages.
    useLighten.setState({ run: null, report: ids === null ? report : null });
  }
}
