import { Extension, type AnyExtension } from '@tiptap/core';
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
import { DocAttrsSync, FRAGMENT } from './collab';

/**
 * Contenu partagé entre appareils : ce que deux gestes valides, faits chacun de son côté hors
 * ligne, laissent après la fusion de leurs `Y.Doc`.
 *
 * Yjs fusionne sans connaître le schéma. Deux familles de résultats lui échappent :
 *
 * - **marques** : un appareil met un texte en gras, l'autre en code ; Yjs garde les deux, alors
 *   que le code exclut toutes les autres marques (`excludes: '_'`) ;
 * - **conteneurs** : deux appareils suppriment chacun un élément d'une liste, d'une citation ou
 *   d'un tableau qui en avait deux ; il reste un conteneur vide, que le schéma refuse
 *   (`listItem+`, `block+`…). De même une mise en colonnes réduite à une colonne, un élément de
 *   liste qui ne commence plus par un paragraphe.
 *
 * Sans rien, la page passait en lecture seule (marques) ou `y-tiptap` **effaçait du `Y.Doc`** le
 * conteneur refusé et tout son texte (conteneurs), sur chaque appareil qui l'ouvrait.
 *
 * La réparation se fait **à la lecture**, dans la projection du `Y.Doc` vers ProseMirror, par une
 * règle déterministe : le même `Y.Doc` donne le même document sur tous les appareils, et rien
 * n'est écrit à l'ouverture. Un bloc réparé ne rejoint le `Y.Doc` que lorsque l'utilisateur le
 * modifie (`y-tiptap` n'écrit que les blocs changés) ; deux appareils qui le modifient tous deux
 * écrivent la même réparation, que Yjs fusionne sans va-et-vient.
 *
 * Un contenu réellement inconnu (nœud, marque ou attribut obligatoire d'une version plus récente)
 * n'est pas réparé : `onInvalidContent` laisse le `Y.Doc` intact et l'éditeur passe en lecture
 * seule.
 */

/**
 * Marques d'un texte réduites à un ensemble que le schéma accepte. Elles sont ajoutées une à une
 * dans l'ordre du schéma, avec la règle de ProseMirror (`Mark.addToSet`) : le code l'emporte sur
 * toute autre marque, comme si les deux gestes avaient été faits l'un après l'autre sur un seul
 * appareil, dans n'importe quel ordre (le gras ne se pose pas sur du code, le code remplace le
 * gras). Pour deux marques qui s'excluent l'une l'autre, la dernière dans l'ordre du schéma gagne.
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
 * Contenu d'un conteneur que le schéma refuse, ajusté sans rien retirer :
 *
 * - ce qui manque est ajouté (paragraphe vide d'un encadré vidé, paragraphe en tête d'un élément
 *   de liste, seconde colonne) ;
 * - un enfant de trop rejoint le précédent du même type (septième colonne versée dans la
 *   sixième) ;
 * - une marque que le conteneur n'admet pas est retirée (texte d'un bloc de code).
 *
 * `null` si le contenu ne s'ajuste pas ainsi : l'éditeur passe alors en lecture seule.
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
      if (bridge && after) {
        bridge.forEach((node) => out.push(filled(node)));
        match = after;
        next = match.matchType(child.type);
      }
    }
    if (!next) {
      const previous = out.at(-1);
      const joined = previous?.type === child.type ? previous.content.append(child.content) : null;
      if (!previous || !joined || !previous.type.validContent(joined)) return null;
      out[out.length - 1] = previous.copy(joined);
      continue;
    }
    out.push(child);
    match = next;
  }
  const end = match.fillBefore(Fragment.empty, true);
  if (!end) return null;
  end.forEach((node) => out.push(filled(node)));
  const fragment = Fragment.from(out);
  return type.validContent(fragment) ? type.create(attrs, fragment, marks) : null;
}

const tolerant = new WeakSet<Schema>();

/**
 * Rend la projection de `y-tiptap` tolérante pour ce schéma : elle construit les nœuds par
 * `schema.node` et les textes par `schema.text`, que l'on double ici sur l'instance du schéma de
 * l'éditeur (`y-tiptap` n'offre pas d'autre point d'entrée). Un nœud ou un texte que le schéma
 * accepte passe tel quel ; un type inconnu lève toujours une erreur (lecture seule).
 */
export function tolerateSharedContent(schema: Schema): void {
  if (tolerant.has(schema)) return;
  tolerant.add(schema);
  const text = schema.text.bind(schema);
  const node = schema.node.bind(schema);
  schema.text = (value, marks) => text(value, marks && compatibleMarks(marks));
  schema.node = (type, attrs, content, marks) => {
    const nodeType = typeof type === 'string' ? schema.nodes[type] : type;
    // Type inconnu ou d'un autre schéma : l'erreur d'origine.
    if (!nodeType || nodeType.schema !== schema) return node(type, attrs, content, marks);
    const fragment = Fragment.from(content);
    if (nodeType.validContent(fragment)) return nodeType.create(attrs, fragment, marks);
    return (
      fitContent(nodeType, attrs ?? null, fragment, marks) ?? node(nodeType, attrs, fragment, marks)
    );
  };
}

/** Réparation à la lecture, installée avant que l'éditeur ne lise son `Y.Doc`. */
const SharedContent = Extension.create({
  name: 'sharedContent',
  onBeforeCreate() {
    tolerateSharedContent(this.editor.schema);
  },
});

/**
 * Extensions d'un éditeur branché sur un `Y.Doc` : réparation à la lecture, synchronisation
 * (fragment `default`) et attributs du nœud racine. `onInvalidContent` reçoit l'erreur d'un
 * contenu que cette version ne sait pas afficher ; le `Y.Doc` est alors gardé tel quel et
 * l'édition suspendue (sans lui, `y-tiptap` effacerait ce contenu du document partagé).
 */
export function collaborationExtensions(
  ydoc: Y.Doc,
  onInvalidContent: (error: Error) => void,
): AnyExtension[] {
  return [
    SharedContent,
    Collaboration.configure({
      document: ydoc,
      field: FRAGMENT,
      ySyncOptions: { onInvalidContent },
    }),
    DocAttrsSync.configure({ document: ydoc }),
  ];
}
