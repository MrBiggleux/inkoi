import type { Backend } from './index';

/**
 * Une page s'écrit dans l'ordre, et se lit après ses écritures. Aucune lecture du contenu d'une
 * page ne part tant qu'une écriture de cette même page est en cours : elle l'attend, puis lit. Et
 * une écriture n'est envoyée qu'une fois terminées celles de la même page émises avant elle.
 *
 * Le cœur écrit par une connexion et lit par une autre (`db::write`, `db::read` sur un lecteur du
 * pool) : une lecture émise juste après une écriture peut passer devant elle et rendre le contenu
 * d'avant. L'interface afficherait alors une page déjà dépassée et, à la modification suivante,
 * l'enregistrerait par-dessus ce qui venait d'être écrit. Le cas arrive dès qu'une page est écrite
 * par une vue et relue par une autre : une base modifiée dans la vue intégrée à un document, puis
 * ouverte ; une ligne qui passe du volet à la pleine page.
 *
 * Deux écritures émises coup sur coup n'arrivent pas non plus forcément dans l'ordre : chaque
 * commande est une tâche à part, qui prend le verrou de l'écrivain quand elle l'atteint. Un
 * contenu entier écrit après un plus récent le remplacerait. Sans écriture en cours, une commande
 * part tout de suite, comme sans cette règle.
 *
 * Aucune attente n'est bornée. Une écriture lente (une grosse base, l'écrivain pris par une
 * synchronisation) est justement le cas à couvrir : laisser passer la lecture après un délai
 * ramènerait le défaut au moment où il est le plus probable. Une écriture qui ne se termine
 * jamais retient donc les lectures et les écritures suivantes de sa page : la page ne s'ouvre
 * plus, rien n'est écrasé. Si c'est une écriture de contenu, elle retient aussi les lectures des
 * index (`INDEX_READS`, plus bas). Le cœur n'a qu'un écrivain : s'il ne répond plus, aucun autre
 * enregistrement n'aboutit non plus.
 *
 * La règle est posée ici, sur le contrat, pour valoir d'où que parte la commande. Ce qui n'a pas
 * encore été émis (enregistrement retardé, saisie en cours) l'est avant de changer de page
 * (`useWorkspace.open`, `flushPendingSaves`) ou au démontage.
 *
 * Sans dépendance : les moteurs sont chargés par `index.ts`, qui applique cette règle.
 */

/**
 * Écritures d'une page désignée par son identifiant : contenu, champs, place dans l'arbre (ce que
 * rend `getPage`). Premier argument : l'identifiant, ou la liste des pages écrites (`movePages`).
 * N'y sont pas : ce qui crée la page ou la désigne autrement (`createPage`, `restoreVersion` par
 * une version), dont l'identifiant n'est connu qu'au retour ; l'interface les attend avant de lire.
 *
 * « Alléger les pages » (ADR 0020 §4) : `lightenPage` réécrit le contenu de la page et celui de
 * ses lignes, `mergeDocUpdate` celui d'un document. La conversion attend donc les écritures en
 * cours de sa page (celle d'une fiche déjà refermée, que plus personne ne suit, arriverait sinon
 * après elle et remettrait l'ancien contenu), et une page ne se lit pas pendant sa conversion.
 *
 * Pas d'attente mutuelle avec le gel des éditeurs (`editor/editorFreeze.ts`) : un enregistrement
 * retenu par le gel n'est pas encore émis, cette table ne le connaît pas, et la conversion ne
 * l'attend pas. Il part à la fin du gel, donc après elle, et prend alors son rang ici.
 */
const WRITES = [
  'updatePage',
  'updatePageFields',
  'saveDoc',
  'mergeDocUpdate',
  'setRowContent',
  'moveRowImage',
  'movePageImage',
  'writeWhiteboard',
  'lightenPage',
  'movePage',
  'movePages',
  'movePageToSpace',
] as const;
/** Lectures qui rendent ce que ces écritures changent. */
const READS = ['getPage', 'getRowContent', 'getRowContents', 'getWhiteboardRegions'] as const;

/**
 * Lectures des index du cœur (ADR 0021 §5) : ce qui cite une page ou une ligne, le titre d'une
 * ligne citée, les lignes proposées par « [[ ». Elles ne désignent pas la page écrite (une mention
 * tapée dans la fiche d'une base change les rétroliens d'une autre page) : elles attendent donc
 * les écritures de contenu en cours **de toute page** au moment où elles partent (`INDEX_WRITES`),
 * et seulement celles-là. Une saisie continue ailleurs ne les retient pas plus longtemps ; un
 * déplacement, un renommage ou la conversion des images (« Alléger les pages »), qui ne changent
 * ni les liens ni les titres des lignes, ne les retiennent pas du tout.
 */
const INDEX_READS = ['backlinks', 'linkSources', 'rowLabels', 'searchRows'] as const;
/** Écritures qui changent ce que lisent les index : le contenu d'une page ou d'une ligne. */
const INDEX_WRITES = new Set<string>([
  'updatePage',
  'saveDoc',
  'mergeDocUpdate',
  'setRowContent',
  'moveRowImage',
  'movePageImage',
]);

/** Commandes suivies, pour un test : une commande renommée sortirait de la règle sans bruit. */
export const TRACKED: {
  writes: readonly string[];
  reads: readonly string[];
  indexReads: readonly string[];
} = {
  writes: WRITES,
  reads: READS,
  indexReads: INDEX_READS,
};

type AnyCall = (target: string | string[], ...rest: unknown[]) => Promise<unknown>;

export function readAfterWrite(engine: Backend): Backend {
  /** Écritures en cours, par page. */
  const writing = new Map<string, Set<Promise<unknown>>>();
  /** Écritures de contenu en cours, toutes pages : ce qu'attendent les lectures des index. */
  const indexing = new Set<Promise<unknown>>();
  const guarded: Record<string, AnyCall> = {};
  // La commande du moteur est prise à chaque appel, pas une fois pour toutes : un moteur dont une
  // commande est remplacée après coup (sonde, mesure) reste suivi.
  const call =
    (name: string): AnyCall =>
    (target, ...rest) =>
      (engine as unknown as Record<string, AnyCall>)[name](target, ...rest);

  for (const name of WRITES) {
    const write = call(name);
    guarded[name] = (target, ...rest) => {
      const ids = Array.isArray(target) ? target : [target];
      // Écritures en cours des mêmes pages : celle-ci part après elles, réussies ou non.
      const before = ids.flatMap((id) => [...(writing.get(id) ?? [])]);
      const pending = before.length
        ? Promise.allSettled(before).then(() => write(target, ...rest))
        : write(target, ...rest);
      for (const id of ids) {
        const set = writing.get(id) ?? new Set();
        writing.set(id, set);
        set.add(pending);
      }
      if (INDEX_WRITES.has(name)) indexing.add(pending);
      const done = () => {
        for (const id of ids) {
          const set = writing.get(id);
          set?.delete(pending);
          if (set && !set.size) writing.delete(id);
        }
        indexing.delete(pending);
      };
      // Réussie ou non, l'écriture ne retient plus personne.
      pending.then(done, done);
      return pending;
    };
  }
  for (const name of READS) {
    const read = call(name);
    guarded[name] = async (id, ...rest) => {
      // Une écriture émise pendant l'attente compte aussi : on relit la table jusqu'à la trouver
      // vide. Sans écriture en cours, la lecture part tout de suite, comme avant.
      for (
        let pending = writing.get(id as string);
        pending?.size;
        pending = writing.get(id as string)
      )
        await Promise.allSettled([...pending]);
      return read(id, ...rest);
    };
  }
  for (const name of INDEX_READS) {
    const read = call(name);
    guarded[name] = async (target, ...rest) => {
      if (indexing.size) await Promise.allSettled([...indexing]);
      return read(target, ...rest);
    };
  }
  // Copie à plat : les moteurs sont des objets simples, et les tests les recopient de même.
  return { ...engine, ...guarded } as Backend;
}
