import { Extension, type AnyExtension } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap';
import Collaboration from '@tiptap/extension-collaboration';
import {
  Fragment,
  Mark,
  type Attrs,
  type Node as PMNode,
  type NodeType,
  type Schema,
} from '@tiptap/pm/model';
import type * as Y from 'yjs';
import { BlockMoves } from './blockMoves';
import { DocAttrsSync, FRAGMENT, isDocAttrsFromY } from './collab';

/**
 * Contenu partagé entre appareils : ce que deux gestes valides, faits chacun de son côté hors
 * ligne, laissent après la fusion de leurs `Y.Doc`.
 *
 * Yjs fusionne sans connaître le schéma. Deux familles de résultats lui échappent :
 *
 * - **marques** : un appareil met un texte en gras, l'autre en code ; Yjs garde les deux, alors
 *   que le code exclut les marques d'apparence (`CODE_EXCLUDES`) ;
 * - **conteneurs** : deux appareils suppriment chacun un élément d'une liste, d'une citation ou
 *   d'un tableau qui en avait deux ; il reste un conteneur vide, que le schéma refuse
 *   (`listItem+`, `block+`…). De même un élément de liste qui ne commence plus par un paragraphe.
 *   (Les colonnes, elles, acceptent tout nombre de colonnes : rien à réparer.)
 *
 * Sans rien, la page passait en lecture seule (marques) ou `y-tiptap` **effaçait du `Y.Doc`** le
 * conteneur refusé et tout son texte (conteneurs), sur chaque appareil qui l'ouvrait.
 *
 * La réparation se fait **à la lecture**, dans la projection du `Y.Doc` vers ProseMirror, par une
 * règle déterministe : le même `Y.Doc` donne le même document sur tous les appareils, et rien
 * n'est écrit à l'ouverture. Une réparation **ne déplace ni ne retire aucun contenu** : elle
 * ajoute un bloc vide ou retire une marque d'apparence. Elle rejoint le `Y.Doc` quand
 * l'utilisateur modifie le bloc (`y-tiptap` écrit le bloc changé en entier) ; chaque appareil qui
 * l'écrit garde son ajout (un bloc vide par appareil), sans va-et-vient.
 *
 * Un contenu réellement inconnu (nœud ou marque d'une version plus récente) n'est pas réparé :
 * l'éditeur passe en lecture seule et n'écrit plus rien dans le `Y.Doc` (`ContentGuard`). Une
 * marque inconnue est seulement masquée (son texte reste affiché) ; un nœud inconnu n'est pas
 * affiché.
 */

/** Contenu que cette version ne sait pas afficher, signalé à l'éditeur (lecture seule). */
export type ContentProblem =
  { kind: 'mark' | 'node'; name: string } | { kind: 'other'; message: string };

/**
 * Marques d'un texte réduites à un ensemble que le schéma accepte. Elles sont ajoutées une à une
 * dans l'ordre du schéma, avec la règle de ProseMirror (`Mark.addToSet`) : le code l'emporte sur
 * les marques d'apparence, comme si les deux gestes avaient été faits l'un après l'autre sur un
 * seul appareil, dans n'importe quel ordre (le gras ne se pose pas sur du code, le code remplace
 * le gras). Le lien et le terme d'index restent. Pour deux marques qui s'excluent l'une l'autre,
 * la dernière dans l'ordre du schéma gagne.
 */
export function compatibleMarks(marks: readonly Mark[]): readonly Mark[] {
  if (marks.length < 2) return marks;
  return Mark.setFrom(marks).reduce<readonly Mark[]>(
    (set, mark) => mark.addToSet(set as Mark[]),
    Mark.none,
  );
}

/**
 * Nœud de remplissage complété en profondeur : une ligne de tableau ajoutée reçoit une cellule
 * (son contenu `(tableCell | tableHeader)*` en permettrait zéro), jamais un bloc atomique sans
 * attributs (pièce jointe d'une boîte à fichiers).
 */
function filled(node: PMNode): PMNode {
  if (node.isLeaf || node.inlineContent) return node;
  if (node.childCount) {
    const children: PMNode[] = [];
    node.forEach((child) => children.push(filled(child)));
    return node.copy(Fragment.from(children));
  }
  const match = node.type.contentMatch;
  const first = match.edgeCount ? match.edge(0).type : null;
  const child = first && !first.isLeaf ? first.createAndFill() : null;
  return child ? node.copy(Fragment.from(filled(child))) : node;
}

/**
 * Contenu d'un conteneur que le schéma refuse, complété sans rien déplacer ni retirer :
 *
 * - ce qui manque est ajouté (paragraphe vide d'un encadré vidé, cellule d'un tableau vidé,
 *   paragraphe en tête d'un élément de liste) ;
 * - une marque que le conteneur n'admet pas est retirée (texte d'un bloc de code).
 *
 * `null` si le contenu ne se complète pas ainsi (un enfant de trop, un enfant d'un type que le
 * conteneur n'accepte nulle part) : l'éditeur passe alors en lecture seule. Chaque enfant gardé
 * suit le modèle de contenu et la fin est complétée : le résultat est valide par construction.
 */
export function fitContent(
  type: NodeType,
  attrs: Attrs | null,
  content: Fragment,
  marks?: readonly Mark[],
): PMNode | null {
  const out: PMNode[] = [];
  let match = type.contentMatch;
  for (let i = 0; i < content.childCount; i++) {
    const source = content.child(i);
    const child = source.mark(type.allowedMarks(source.marks));
    let next = match.matchType(child.type);
    if (!next) {
      const bridge = match.fillBefore(Fragment.from(child));
      const after = bridge && match.matchFragment(bridge);
      next = after ? after.matchType(child.type) : null;
      if (!bridge || !next) return null;
      bridge.forEach((node) => out.push(filled(node)));
    }
    out.push(child);
    match = next;
  }
  const end = match.fillBefore(Fragment.empty, true);
  if (!end) return null;
  end.forEach((node) => out.push(filled(node)));
  return type.create(attrs, Fragment.from(out), marks);
}

const tolerant = new WeakSet<Schema>();

/** Marque inconnue d'un texte reçu : écartée du texte affiché (`schema.text`). */
const UNKNOWN_MARK = Object.freeze({ unknown: true }) as unknown as Mark;

/**
 * Rend la projection de `y-tiptap` tolérante pour ce schéma : elle construit les nœuds par
 * `schema.node`, les marques par `schema.mark` et les textes par `schema.text`, que l'on double
 * ici sur l'instance du schéma de l'éditeur (`y-tiptap` n'offre pas d'autre point d'entrée).
 *
 * - texte : marques compatibles (`compatibleMarks`), marque inconnue écartée ;
 * - marque inconnue : signalée, puis écartée du texte (le texte reste affiché) ;
 * - nœud : un contenu refusé est complété (`fitContent`) ; un type inconnu, des attributs
 *   refusés ou un contenu qui ne se complète pas sont signalés et lèvent l'erreur d'origine
 *   (`y-tiptap` n'affiche pas le nœud et suspend ses écritures).
 *
 * Un nœud ou un texte que le schéma accepte passe tel quel. Doubler `schema.text` vaut aussi pour
 * un contenu JSON inséré dans cet éditeur (modèle, IA) : gras + code y donne du code, comme la
 * commande qui pose le code sur du gras.
 */
export function tolerateSharedContent(schema: Schema, report: (problem: ContentProblem) => void) {
  if (tolerant.has(schema)) return;
  tolerant.add(schema);
  const text = schema.text.bind(schema);
  const mark = schema.mark.bind(schema);
  const node = schema.node.bind(schema);
  schema.mark = (type, attrs) => {
    if (typeof type === 'string' && !schema.marks[type]) {
      report({ kind: 'mark', name: type });
      return UNKNOWN_MARK;
    }
    return mark(type, attrs);
  };
  schema.text = (value, marks) =>
    text(value, marks && compatibleMarks(marks.filter((m) => m !== UNKNOWN_MARK)));
  schema.node = (type, attrs, content, marks) => {
    // Appel par type (et non par nom) : celui du code de l'éditeur, inchangé.
    if (typeof type !== 'string') return node(type, attrs, content, marks);
    const nodeType = schema.nodes[type];
    try {
      if (!nodeType) return node(type, attrs, content, marks);
      const fragment = Fragment.from(content);
      if (nodeType.validContent(fragment)) return nodeType.create(attrs, fragment, marks);
      return (
        fitContent(nodeType, attrs ?? null, fragment, marks) ??
        node(nodeType, attrs, fragment, marks)
      );
    } catch (error) {
      report({ kind: 'node', name: type });
      throw error;
    }
  };
}

/** Ce que l'éditeur fait savoir à la page (`DocumentEditor`). */
export interface ContentHandlers {
  /** Contenu reçu que cette version ne sait pas afficher : la page passe en lecture seule. */
  onProblem: (problem: ContentProblem) => void;
  /** Insertion faite ici que le schéma refuse : rien n'a été écrit, la page reste modifiable. */
  onRefused: (error: Error) => void;
}

interface GuardOptions extends ContentHandlers {
  /**
   * Reçoit le signalement de la garde, pour `onInvalidContent` de `y-tiptap` configuré à côté. Une
   * fonction, et non un objet : `configure` de TipTap copie les objets des options.
   */
  connect: (report: (problem: ContentProblem) => void) => void;
}

interface GuardStorage {
  /** Édition suspendue : plus aucune écriture locale n'atteint le document ni le `Y.Doc`. */
  locked: boolean;
}

const guardKey = new PluginKey('inkoiContentGuard');

/** Transaction de `y-tiptap` qui applique le `Y.Doc` au document (et non une écriture d'ici). */
const fromYjs = (tr: Transaction) =>
  (tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin === true;

/**
 * Réparation à la lecture et garde d'écriture. Trois sources signalent un contenu reçu que cette
 * version ne sait pas afficher, toutes par le même chemin (`report`) : la projection
 * (`tolerateSharedContent`), `onInvalidContent` de `y-tiptap` et le `contentError` du contrôle de
 * `Collaboration` (contenu reçu, reconnu à `storage.collaboration.isDisabled`, posé juste avant).
 * Dès lors, toute transaction qui change le document est refusée, commandes et `dispatch` compris,
 * sauf celles qui appliquent le `Y.Doc` (`isChangeOrigin` de `y-tiptap`, attributs du nœud racine
 * de `DocAttrsSync`). L'historique d'annulation est vidé, pour qu'aucune annulation n'écrive dans
 * le `Y.Doc`.
 *
 * Une insertion faite ici que le schéma refuse (`contentError` de `insertContent`) n'a rien écrit :
 * elle ne verrouille rien, elle est seulement signalée (`onRefused`).
 */
const ContentGuard = Extension.create<GuardOptions, GuardStorage>({
  name: 'contentGuard',
  addOptions: () => ({ onProblem: () => {}, onRefused: () => {}, connect: () => {} }),
  addStorage: () => ({ locked: false }),
  onBeforeCreate() {
    const seen = new Set<string>();
    const report = (problem: ContentProblem) => {
      this.storage.locked = true;
      const key = problem.kind === 'other' ? problem.message : `${problem.kind}:${problem.name}`;
      if (seen.has(key)) return;
      seen.add(key);
      this.options.onProblem(problem);
    };
    this.options.connect(report);
    tolerateSharedContent(this.editor.schema, report);
    this.editor.on('contentError', ({ editor, error }) => {
      const collaboration = (editor.storage as { collaboration?: { isDisabled?: boolean } })
        .collaboration;
      if (collaboration?.isDisabled) report({ kind: 'other', message: error.message || '?' });
      else this.options.onRefused(error);
    });
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: guardKey,
        filterTransaction: (tr) =>
          !storage.locked || !tr.docChanged || fromYjs(tr) || isDocAttrsFromY(tr),
        view: (view) => {
          const clearHistory = () => {
            if (!storage.locked) return;
            const undo = yUndoPluginKey.getState(view.state) as
              { undoManager?: { clear: () => void } } | undefined;
            undo?.undoManager?.clear();
          };
          clearHistory();
          return { update: clearHistory };
        },
      }),
    ];
  },
});

/**
 * Extensions d'un éditeur branché sur un `Y.Doc` : réparation à la lecture et garde d'écriture,
 * synchronisation (fragment `default`) et attributs du nœud racine. Un contenu reçu que cette
 * version ne sait pas afficher laisse le `Y.Doc` tel quel et suspend l'édition (sans
 * `onInvalidContent`, `y-tiptap` effacerait ce contenu du document partagé).
 */
export function collaborationExtensions(ydoc: Y.Doc, handlers: ContentHandlers): AnyExtension[] {
  let report: ((problem: ContentProblem) => void) | null = null;
  return [
    ContentGuard.configure({ ...handlers, connect: (guard) => (report = guard) }),
    Collaboration.configure({
      document: ydoc,
      field: FRAGMENT,
      // `y-tiptap` garde le `Y.Doc` intact et suspend aussi ses propres écritures.
      ySyncOptions: {
        onInvalidContent: (error: Error) =>
          (report ?? handlers.onProblem)({ kind: 'other', message: error.message }),
      },
    }),
    DocAttrsSync.configure({ document: ydoc }),
    // Blocs déplacés : notés dans le `Y.Doc`, pour qu'une frappe faite ailleurs au même moment
    // soit reportée dans le bloc déplacé à la fusion (#592).
    BlockMoves.configure({ document: ydoc }),
  ];
}
