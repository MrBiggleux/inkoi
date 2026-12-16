import { create } from 'zustand';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { libraryRoom, useDecorLibrary, type LibraryImage } from '@/store/decorLibrary';
import { toast } from '@/store/toasts';
import {
  cleanCollectionName,
  imageName,
  planImport,
  samplePicks,
  suggestName,
  type ImportGroup,
  type SizePoint,
  type SourceImage,
} from './collections';
import { pixelCost, prepareImage, sourceHash } from './prepare';
import {
  blobSource,
  isImageName,
  listZip,
  readZipImage,
  ZipError,
  type ZipErrorCode,
  type ZipImage,
} from './zipSource';

/**
 * Import d'une collection d'images (#663) : plusieurs images, un ou plusieurs zips, en une fois.
 *
 * 1. `choose` lit ce qui a été choisi sans rien décompresser et dresse l'aperçu : les dossiers,
 *    leur nombre d'images, les planches probables. Quelques images sont ensuite préparées pour
 *    estimer la place que prendra l'import.
 * 2. `start` importe les dossiers cochés par lots : décompression, empreinte (un fichier déjà
 *    dans la bibliothèque est passé), réduction à 800 px, pièce jointe. Entre deux lots la main
 *    est rendue à l'interface, l'avancement publié, et l'annulation prise en compte.
 *
 * L'import vit dans ce magasin, pas dans le sélecteur : fermer la fenêtre ne l'arrête pas.
 *
 * **Rien hors de la bibliothèque.** Une image enregistrée en pièce jointe entre dans la
 * bibliothèque au plus une seconde après, et toujours quand l'import s'arrête (fin, annulation,
 * erreur) : un arrêt en cours de route garde ce qui est déjà importé, sans fichier perdu.
 *
 * **Mémoire.** Un zip n'est jamais chargé en entier (il peut dépasser 1 Go) : seul son
 * répertoire est lu, puis les images d'un lot, par tranches du fichier. Le décodage est dosé en
 * pixels (`PIXEL_BUDGET`) : une image de 2000 × 2000 px occupe 16 Mo décodée.
 */

/** Images d'un lot, et poids annoncé qu'il ne dépasse pas (une image seule peut le dépasser). */
const BATCH = { images: 16, bytes: 24 * 1024 * 1024 };
/** Pixels décodés en même temps, au plus (quatre octets chacun), et images menées de front. */
const PIXEL_BUDGET = 24_000_000;
const CONCURRENCY = 4;
/** Délai entre deux enregistrements de la bibliothèque pendant un import (ms). */
const COMMIT_EVERY = 1000;
/** Images préparées dans l'aperçu pour estimer la place prise. */
const SAMPLES = 12;

/** Où lire une image : un fichier choisi, ou une entrée d'un zip. */
type Ref = { file: File } | { zip: number; image: ZipImage };

export interface RefusedFile {
  name: string;
  code: ZipErrorCode;
}

export interface ImportPlan {
  sources: SourceImage[];
  groups: ImportGroup[];
  /** Nom proposé pour la collection. */
  name: string;
  /** Zips refusés (illisibles ou piégés), images trop lourdes, fichiers qui ne sont pas des images. */
  refused: RefusedFile[];
  tooLarge: number;
  ignored: number;
}

export interface ImportProgress {
  done: number;
  total: number;
}

export interface ImportReport {
  collection: string;
  added: number;
  /** Fichiers déjà dans la bibliothèque (ou deux fois dans l'import). */
  duplicates: number;
  /** Images illisibles, trop grandes ou SVG refusés. */
  failed: number;
  cancelled: boolean;
  /** Erreur du moteur qui a arrêté l'import (disque plein…). */
  error?: unknown;
}

type Phase = 'idle' | 'scanning' | 'preview' | 'running';

interface ImportState {
  phase: Phase;
  plan: ImportPlan | null;
  /**
   * Échantillon de l'aperçu (poids d'origine, poids préparé) : de quoi estimer la place prise
   * (`estimatePrepared`). `null` tant qu'il n'est pas mesuré.
   */
  estimate: SizePoint[] | null;
  progress: ImportProgress;
  cancelling: boolean;
  /** Dernier import terminé : le sélecteur montre sa collection, puis l'efface. */
  report: ImportReport | null;
  /** Lit les fichiers choisis et dresse l'aperçu. */
  choose: (files: File[]) => Promise<void>;
  /** Importe les dossiers cochés dans la collection nommée. */
  start: (groupIds: readonly string[], name: string) => Promise<ImportReport | null>;
  /** Demande l'arrêt : le lot en cours finit, ce qui est importé reste. */
  cancel: () => void;
  /** Ferme l'aperçu sans importer. */
  dismiss: () => void;
  clearReport: () => void;
}

const isZip = (file: File) =>
  file.name.toLowerCase().endsWith('.zip') ||
  file.type === 'application/zip' ||
  file.type === 'application/x-zip-compressed';

/** Dit ce qu'un import a donné : rien n'est passé sous silence (doublons, images illisibles). */
function announce(report: ImportReport) {
  const parts = [t('decor.importing.added', { count: report.added, name: report.collection })];
  if (report.duplicates) parts.push(t('decor.importing.duplicates', { count: report.duplicates }));
  if (report.failed) parts.push(t('decor.importing.failed', { count: report.failed }));
  if (report.cancelled) parts.push(t('decor.importing.cancelled'));
  if (report.error)
    parts.push(t('decor.importing.error', { message: describeError(report.error) }));
  toast(parts.join(' '), report.error ? 'error' : report.failed ? 'info' : 'success');
}

/** Rend la main à l'interface (dessin, clics, annulation) avant de continuer. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Mène des tâches de front tant que leur coût cumulé tient dans le budget (une au moins). */
function budget(limit: number, max: number) {
  let used = 0;
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(cost: number, task: () => Promise<T>): Promise<T> => {
    while (running > 0 && (used + cost > limit || running >= max))
      await new Promise<void>((resolve) => waiting.push(resolve));
    used += cost;
    running++;
    try {
      return await task();
    } finally {
      used -= cost;
      running--;
      waiting.splice(0).forEach((wake) => wake());
    }
  };
}

export const useDecorImport = create<ImportState>((set, get) => {
  // Hors de l'état : fichiers à relire (un zip de 20 Mo ne reste pas en mémoire entre l'aperçu
  // et l'import) et demande d'arrêt.
  let zips: File[] = [];
  let refs: Ref[] = [];
  let stop = false;
  /** Octets d'une image choisie (fichier ou entrée d'un zip) ; `undefined` : illisible. */
  const bytesOf = async (ref: Ref): Promise<Uint8Array | undefined> => {
    try {
      return 'file' in ref
        ? await blobSource(ref.file).read(0, ref.file.size)
        : await readZipImage(blobSource(zips[ref.zip]), ref.image);
    } catch {
      return undefined;
    }
  };

  /** Prépare quelques images de l'aperçu, du plus léger au plus lourd des fichiers. */
  const sample = async (plan: ImportPlan) => {
    const points: SizePoint[] = [];
    const picks = samplePicks(
      plan.sources.map((source) => source.size),
      SAMPLES,
    );
    // Les fichiers de cet aperçu : un autre choix, ou sa fermeture, les remplace.
    const chosen = refs;
    const current = () => get().plan === plan && get().phase === 'preview' && refs === chosen;
    for (const index of picks) {
      if (!current()) return;
      const data = await bytesOf(chosen[index]);
      const prepared =
        data && (await prepareImage(data, plan.sources[index].path).catch(() => null));
      // Aperçu fermé ou import lancé entre-temps : la mesure ne sert plus.
      if (!current()) return;
      if (data && prepared) points.push([data.length, prepared.data.size]);
      await breathe();
    }
    set({ estimate: points });
  };

  return {
    phase: 'idle',
    plan: null,
    estimate: null,
    progress: { done: 0, total: 0 },
    cancelling: false,
    report: null,

    async choose(files) {
      if (get().phase === 'running' || get().phase === 'scanning') return;
      set({ phase: 'scanning', plan: null, estimate: null, report: null });
      zips = [];
      refs = [];
      const sources: SourceImage[] = [];
      const refused: RefusedFile[] = [];
      let tooLarge = 0;
      let ignored = 0;
      for (const file of files) {
        if (isZip(file)) {
          try {
            const listing = await listZip(blobSource(file));
            const zip = zips.push(file) - 1;
            tooLarge += listing.tooLarge;
            for (const image of listing.images) {
              sources.push({ archive: file.name, path: image.path, size: image.size });
              refs.push({ zip, image });
            }
          } catch (error) {
            refused.push({
              name: file.name,
              code: error instanceof ZipError ? error.code : 'notZip',
            });
          }
          await breathe();
        } else if (isImageName(file.name)) {
          sources.push({ archive: null, path: file.name.normalize('NFC'), size: file.size });
          refs.push({ file });
        } else ignored++;
      }
      const plan: ImportPlan = {
        sources,
        groups: planImport(sources),
        name: suggestName(zips.map((zip) => zip.name)),
        refused,
        tooLarge,
        ignored,
      };
      set({ phase: 'preview', plan });
      void sample(plan);
    },

    async start(groupIds, name) {
      const { plan, phase } = get();
      if (!plan || phase !== 'preview') return null;
      const collection = cleanCollectionName(name);
      const chosen = plan.groups.filter((group) => groupIds.includes(group.id));
      const total = chosen.reduce((sum, group) => sum + group.images.length, 0);
      await useDecorLibrary.getState().load();
      // La place est vérifiée avant de commencer : rien n'est coupé en cours de route.
      if (!collection || !total || total > libraryRoom()) return null;

      stop = false;
      set({ phase: 'running', progress: { done: 0, total }, cancelling: false });
      const report: ImportReport = {
        collection,
        added: 0,
        duplicates: 0,
        failed: 0,
        cancelled: false,
      };
      const library = useDecorLibrary.getState();
      const known = new Set<string>();
      for (const image of library.images) if (image.hash) known.add(image.hash);
      const within = budget(PIXEL_BUDGET, CONCURRENCY);
      let pending: LibraryImage[] = [];
      let committed = Date.now();
      let done = 0;
      const commit = async () => {
        const batch = pending;
        pending = [];
        committed = Date.now();
        if (batch.length) report.added += await library.add(batch);
      };

      /** Une image : empreinte, préparation, pièce jointe. `null` : doublon ou illisible. */
      const importOne = async (
        index: number,
        group: ImportGroup,
        data: Uint8Array | undefined,
      ): Promise<LibraryImage | null> => {
        const source = plan.sources[index];
        if (!data) {
          report.failed++;
          return null;
        }
        const hash = await sourceHash(data);
        if (known.has(hash)) {
          report.duplicates++;
          return null;
        }
        known.add(hash);
        const prepared = await within(pixelCost(data), () =>
          prepareImage(data, source.path).catch(() => null),
        );
        if (!prepared) {
          known.delete(hash);
          report.failed++;
          return null;
        }
        const id = await backend.saveAttachment(prepared.data, `decoration.${prepared.kind}`);
        const image: LibraryImage = {
          id,
          name: imageName(source.path),
          kind: prepared.kind,
          collection,
          hash,
          origin: 'files',
        };
        if (group.tags.length) image.tags = group.tags;
        return image;
      };

      try {
        const items = chosen.flatMap((group) => group.images.map((index) => ({ index, group })));
        for (let at = 0; at < items.length && !stop;) {
          const batch: typeof items = [];
          let weight = 0;
          while (at < items.length && batch.length < BATCH.images) {
            const size = plan.sources[items[at].index].size;
            if (batch.length && weight + size > BATCH.bytes) break;
            weight += size;
            batch.push(items[at++]);
          }
          // Toutes menées à leur terme, même si l'une échoue sur le moteur : celles qui sont
          // déjà enregistrées entrent dans la bibliothèque avant que l'erreur n'arrête l'import.
          const results = await Promise.allSettled(
            batch.map(async ({ index, group }) =>
              importOne(index, group, await bytesOf(refs[index])),
            ),
          );
          for (const result of results)
            if (result.status === 'fulfilled' && result.value) pending.push(result.value);
          const failure = results.find((result) => result.status === 'rejected');
          if (failure) throw failure.reason;
          done += batch.length;
          set({ progress: { done, total } });
          if (Date.now() - committed >= COMMIT_EVERY) await commit();
          await breathe();
        }
        report.cancelled = stop && done < total;
      } catch (error) {
        report.error = error;
      }
      try {
        await commit();
      } catch (error) {
        report.error ??= error;
      }
      zips = [];
      refs = [];
      set({ phase: 'idle', plan: null, estimate: null, cancelling: false, report });
      announce(report);
      return report;
    },

    cancel() {
      if (get().phase !== 'running') return;
      stop = true;
      set({ cancelling: true });
    },

    dismiss() {
      if (get().phase !== 'preview') return;
      zips = [];
      refs = [];
      set({ phase: 'idle', plan: null, estimate: null });
    },

    clearReport: () => set({ report: null }),
  };
});

/**
 * Importe une image seule, hors collection, comme avant #663 : préparée, gardée dans « Mes
 * images », et son identifiant rendu pour la poser aussitôt. Un fichier déjà dans la bibliothèque
 * rend l'image qui y est. Lève une erreur si l'image est illisible ou la bibliothèque pleine.
 */
export async function importSingle(file: File, fallbackName: string): Promise<string> {
  const library = useDecorLibrary.getState();
  await library.load();
  const data = await blobSource(file).read(0, file.size);
  const hash = await sourceHash(data);
  const known = useDecorLibrary.getState().images.find((image) => image.hash === hash);
  if (known) return known.id;
  if (!libraryRoom()) throw new Error('full');
  const prepared = await prepareImage(data, file.name);
  const id = await backend.saveAttachment(prepared.data, `decoration.${prepared.kind}`);
  await library.add([
    { id, name: imageName(file.name) || fallbackName, kind: prepared.kind, hash },
  ]);
  return id;
}
