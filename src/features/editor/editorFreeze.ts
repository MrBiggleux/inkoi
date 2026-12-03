import type { Editor } from '@tiptap/core';
import { flushPendingSaves } from '@/lib/hooks';

/**
 * Gel des éditeurs d'une page le temps qu'une action la réécrive hors d'eux (« Alléger les
 * pages », ADR 0020 §4).
 *
 * Le gel a deux moitiés :
 * - la **saisie** : les éditeurs ouverts passent en lecture seule ;
 * - l'**enregistrement**, qui est la vraie garde. La lecture seule n'arrête ni une transaction
 *   programmée (image en cours d'enregistrement, bloc qui se rafraîchit), ni un champ hors du
 *   texte (légende d'une image), ni un éditeur qui se rend lui-même la saisie. Pendant le gel,
 *   aucun enregistrement ne part : il est retenu (`holdSave`) et repart quand le gel finit, en
 *   sachant si la page a été réécrite. Un document tenu en Yjs envoie alors sa mise à jour
 *   seule, que le moteur fusionne (son JSON d'avant n'est jamais écrit) ; un contenu sans fusion
 *   (fiche d'une ligne) repart tel quel et demande une seconde conversion (`redo`).
 *
 * Les enregistrements retenus repartent **un par un, dans l'ordre**, chacun attendu avant le
 * suivant ; tant qu'il en reste, la page est encore tenue pour gelée : un enregistrement qui se
 * présente alors prend la file, il ne les double pas.
 */
export type FreezeOutcome = 'thawed' | 'rewritten';

/** Ce que sait faire un éditeur suivi, selon son genre. */
export interface EditorHooks {
  /** Attend la fin de son écriture en cours. */
  settle?: () => Promise<void>;
  /**
   * La page a été réécrite hors de lui et rien n'a été retenu pendant le gel : un éditeur que la
   * révision de la page ne remonte pas (fiche d'une ligne) relit son contenu, sans rien
   * enregistrer. Rend vrai s'il a été modifié pendant cette relecture : il garde alors le sien,
   * qui repartira, et la page est à reconvertir.
   */
  reload?: () => Promise<boolean | void>;
  /**
   * Éditeur que la révision de la page remplace par un neuf (document) : après une réécriture,
   * il reste en lecture seule jusqu'à son démontage.
   */
  replaced?: boolean;
  /**
   * Fiche d'une ligne : la ligne qu'elle écrit. Une réécriture d'une seule ligne (tâche cochée
   * depuis la vue Tâches) ne relit que les fiches de cette ligne, et seule une fiche de cette
   * ligne peut demander de la refaire.
   */
  row?: string;
}

interface Tracked extends EditorHooks {
  editor: Editor;
}

type Write = (outcome: FreezeOutcome) => unknown;

/** Enregistrement retenu : l'écriture, et ce qu'on sait de lui pour la fin du gel. */
interface Held {
  write: Write;
  /** Contenu d'avant (sans fusion) : la ligne qu'il écrit, ou `WHOLE_PAGE`. */
  redo?: string | typeof WHOLE_PAGE;
  /** Contenu écrit, quand l'appelant le donne (fiche d'une ligne) ; voir `rewritten`. */
  content?: unknown;
  row?: string;
}

/** Enregistrement retenu sans ligne : il vaut pour toute la page. */
const WHOLE_PAGE = Symbol('page');

interface Freeze {
  /** Enregistrements retenus, dans l'ordre où ils se sont présentés. */
  held: Held[];
  /**
   * Enregistrements repartis qui ont écrit un contenu d'avant par-dessus la page réécrite : la
   * ligne de chacun (fiche), ou `WHOLE_PAGE`.
   */
  redo: Set<string | typeof WHOLE_PAGE>;
  /** Fin du gel : tous les enregistrements retenus sont repartis. */
  over: Promise<void>;
  finish: () => void;
}

const open = new Map<string, Set<Tracked>>();
const freezes = new Map<string, Freeze>();
/** Nombre de réécritures de chaque page hors de ses éditeurs, depuis le lancement. */
const rewrites = new Map<string, number>();

/**
 * Combien de fois la page a été réécrite hors de ses éditeurs. Un éditeur note ce nombre avant de
 * lire l'état de sa page : s'il a changé quand il enregistre, ce qu'il a lu date d'avant une
 * réécriture, et son JSON ne doit plus s'écrire (un document envoie alors sa mise à jour seule).
 */
export const rewritesOf = (pageId: string) => rewrites.get(pageId) ?? 0;

/**
 * Fin du gel de la page (tout de suite si elle n'est pas gelée). Un éditeur qui s'ouvre pendant
 * le gel l'attend avant de lire sa page : il lirait sinon le contenu d'avant la réécriture.
 */
export const freezeEnd = (pageId: string): Promise<void> =>
  freezes.get(pageId)?.over ?? Promise.resolve();

/**
 * Fin de tous les gels en cours : les enregistrements retenus sont repartis (un gel qui commence
 * pendant l'attente est attendu aussi). Avant de quitter (`app/beforeQuit.ts`).
 */
export async function freezesOver(): Promise<void> {
  while (freezes.size) await Promise.all([...freezes.values()].map((f) => f.over));
}

/** La page est-elle gelée (ou ses enregistrements retenus encore en train de repartir) ? */
export const isFrozen = (pageId: string) => freezes.has(pageId);

/** Déclare l'éditeur d'une page, ou de la fiche d'une ligne de cette base ; rend le retrait. */
export function trackEditor(pageId: string, editor: Editor, hooks: EditorHooks = {}): () => void {
  const editors = open.get(pageId) ?? new Set<Tracked>();
  open.set(pageId, editors);
  const entry = { editor, ...hooks };
  editors.add(entry);
  return () => {
    editors.delete(entry);
    if (!editors.size && open.get(pageId) === editors) open.delete(pageId);
  };
}

/** Éditeurs ouverts du document de cette page, ou des fiches de cette ligne de base. */
export const editorsOf = (pageId: string, row?: string): Editor[] =>
  [...(open.get(pageId) ?? [])]
    .filter((entry) => entry.row === row && !entry.editor.isDestroyed)
    .map((entry) => entry.editor);

/** Ce que montre un éditeur ouvert : une page, ou la ligne d'une base ; `null` s'il n'est pas suivi. */
export function placeOf(editor: Editor): { pageId: string; rowId?: string } | null {
  for (const [pageId, editors] of open)
    for (const entry of editors) if (entry.editor === editor) return { pageId, rowId: entry.row };
  return null;
}

/**
 * Garde à l'enregistrement : si la page est gelée, `write` est retenue jusqu'à la fin du gel et
 * la fonction rend vrai ; sinon elle rend faux, et l'appelant écrit tout de suite. `write` rend
 * la promesse de son écriture : la suivante ne part qu'après elle.
 *
 * `redo` : ce qui est retenu est un contenu entier, sans fusion possible. S'il part après une
 * réécriture, il remet l'ancien contenu (avec ce qui a été saisi pendant le gel) : rien n'est
 * perdu, et l'action reconvertit la page. `row` : la ligne de base dont c'est le contenu (fiche) ;
 * il ne remet alors l'ancien que pour elle.
 */
export function holdSave(
  pageId: string,
  write: Write,
  {
    redo = false,
    row,
    content,
  }: {
    redo?: boolean;
    row?: string;
    /**
     * Le contenu que `write` écrit (fiche d'une ligne ; `null` : vide). La réécriture peut alors
     * l'écrire elle-même, changé comme elle a changé la ligne (`rewritten`), au lieu de le laisser
     * remettre l'ancien.
     */
    content?: unknown;
  } = {},
): boolean {
  const freeze = freezes.get(pageId);
  if (!freeze) return false;
  freeze.held.push({ write, redo: redo ? (row ?? WHOLE_PAGE) : undefined, content, row });
  return true;
}

export interface FrozenPage {
  /** Attend les écritures en cours des éditeurs gelés (celles que le magasin des pages ne suit pas). */
  settled: () => Promise<void>;
  /** La page n'a pas été réécrite : les enregistrements retenus partent, la saisie reprend. */
  thaw: () => void;
  /**
   * La page a été réécrite : les enregistrements retenus partent en le sachant, et sont attendus.
   * Rend vrai si l'un d'eux a remis un contenu d'avant (`redo`) : la page est à reconvertir.
   * Sinon, une fiche relit son contenu puis reprend la saisie ; l'éditeur du document reste gelé,
   * la révision de la page le remplace par un neuf.
   *
   * `row` : seul le contenu de cette ligne a été réécrit. Seules ses fiches le relisent, et seul
   * un contenu d'avant de cette ligne demande de refaire la réécriture : une fiche d'une autre
   * ligne qui écrivait pendant le gel n'a rien écrasé.
   *
   * `rewrite` : un contenu retenu de cette ligne dont la fiche a donné le contenu (`holdSave`)
   * n'est pas écrit tel quel : `rewrite` l'écrit, changé comme la réécriture a changé la ligne, en
   * une seule écriture. L'ancien contenu n'est alors jamais enregistré, et il n'y a rien à refaire
   * pour lui. Si `rewrite` échoue, il part tel quel (rien de ce qui a été saisi n'est perdu), et
   * la réécriture est à refaire.
   */
  rewritten: (row?: string, rewrite?: (content: unknown) => Promise<unknown>) => Promise<boolean>;
}

/**
 * Annonce le changement aux vues qui suivent `useEditable` (aperçus de lien) : un évènement à lui,
 * ni `update` (il ferait enregistrer la page) ni transaction (des greffons y modifieraient le
 * document, en plein gel).
 */
const announce = (editor: Editor) => editor.emit('editable', { editor });

/**
 * Gèle la page : ses éditeurs ouverts passent tout de suite en lecture seule, et plus aucun
 * enregistrement ne part d'eux avant la fin du gel. Un éditeur déjà en lecture seule y reste.
 */
export function freezePage(pageId: string): FrozenPage {
  let finish = () => {};
  const freeze: Freeze = {
    held: [],
    redo: new Set(),
    over: new Promise<void>((resolve) => (finish = resolve)),
    finish: () => finish(),
  };
  freezes.set(pageId, freeze);
  const tracked = [...(open.get(pageId) ?? [])].filter(({ editor }) => !editor.isDestroyed);
  const frozen = tracked.filter(({ editor }) => editor.isEditable);
  // Sans évènement `update` : geler n'est pas une modification, rien n'a à s'enregistrer.
  for (const { editor } of frozen) {
    editor.setEditable(false, false);
    announce(editor);
  }
  const release = (editor: Editor) => {
    if (editor.isDestroyed) return;
    editor.setEditable(true, false);
    announce(editor);
  };
  /** Les enregistrements retenus repartent un par un ; ceux qui arrivent entre-temps suivent. */
  const drain = async (
    outcome: FreezeOutcome,
    rewrite?: { row: string; write: (content: unknown) => Promise<unknown> },
  ) => {
    for (let held = freeze.held.shift(); held; held = freeze.held.shift()) {
      const entry = held;
      if (rewrite && entry.row === rewrite.row && entry.content !== undefined) {
        const done = await rewrite.write(entry.content).then(
          () => true,
          () => false,
        );
        if (done) continue;
      }
      if (outcome === 'rewritten' && entry.redo) freeze.redo.add(entry.redo);
      // Une écriture en échec le dit elle-même ; les suivantes partent quand même.
      await Promise.resolve()
        .then(() => entry.write(outcome))
        .catch(() => undefined);
    }
    if (freezes.get(pageId) === freeze) freezes.delete(pageId);
    freeze.finish();
  };
  return {
    settled: async () => {
      await Promise.allSettled(tracked.map(({ settle }) => settle?.()));
    },
    thaw: () => {
      frozen.forEach(({ editor }) => release(editor));
      void drain('thawed');
    },
    rewritten: async (row?: string, rewrite?: (content: unknown) => Promise<unknown>) => {
      // Un enregistrement différé pas encore parti (saisie de moins d'une seconde) partirait
      // après le gel, avec le contenu d'avant : il part maintenant, donc retenu comme les autres.
      flushPendingSaves();
      // Compté avant que les enregistrements retenus ne repartent : ils se savent dépassés.
      rewrites.set(pageId, rewritesOf(pageId) + 1);
      await drain('rewritten', rewrite && row !== undefined ? { row, write: rewrite } : undefined);
      // Contenus d'avant repartis qui écrasent ce qui a été réécrit : toute la page, ou la ligne.
      let redo =
        row === undefined
          ? freeze.redo.size > 0
          : freeze.redo.has(row) || freeze.redo.has(WHOLE_PAGE);
      const unread = new Set<Editor>();
      for (const { editor, reload, replaced, row: of } of tracked) {
        // Une ligne seule réécrite : les fiches des autres lignes n'ont rien à relire.
        if (row !== undefined && of !== row) continue;
        // Un contenu d'avant vient de repartir : cet éditeur le porte, il n'a rien à relire.
        if (redo || replaced || !reload || editor.isDestroyed) continue;
        // Relecture en échec : la fiche reste en lecture seule plutôt que d'enregistrer l'ancien
        // contenu par-dessus ; la rouvrir la relit.
        const changed = await reload().catch(() => void unread.add(editor));
        if (changed === true) redo = true;
      }
      for (const { editor, replaced } of frozen)
        if (!replaced && !unread.has(editor)) release(editor);
      return redo;
    },
  };
}
