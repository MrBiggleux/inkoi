import type { Node as PMNode, NodeType } from '@tiptap/pm/model';
import { NodeSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { blockDepth, handledIndex, holdsBlocks, ITEM_TYPES } from './nesting';

export { ITEM_TYPES };

export interface BlockTarget {
  pos: number;
  node: PMNode;
  dom: HTMLElement;
}

interface Link {
  pos: number;
  node: PMNode;
}

/**
 * Lignée des nœuds d'une position rendue par `posAtCoords`, du premier niveau au plus profond ;
 * `inside` : bloc sans texte (image, carte…) sous le pointeur.
 */
export function blockChain(doc: PMNode, found: { pos: number; inside: number }): Link[] {
  const chain: Link[] = [];
  const $pos = doc.resolve(found.inside >= 0 ? found.inside : found.pos);
  for (let depth = 1; depth <= $pos.depth; depth++)
    chain.push({ pos: $pos.before(depth), node: $pos.node(depth) });
  if (found.inside >= 0) {
    const inner = doc.nodeAt(found.inside);
    if (inner && !inner.isText && chain.at(-1)?.pos !== found.inside)
      chain.push({ pos: found.inside, node: inner });
  }
  return chain;
}

/**
 * Bloc de la lignée visé depuis la marge de la page : l'élément de liste le plus proche, sinon le
 * bloc de la page ou de la colonne (un encadré ou un bloc dépliant entier se prend par là).
 */
export function marginIndex(doc: PMNode, chain: readonly Link[]): number {
  for (let i = chain.length - 1; i >= 0; i--) if (ITEM_TYPES.has(chain[i].node.type.name)) return i;
  for (let i = chain.length - 1; i >= 0; i--) {
    const parent = i === 0 ? doc : chain[i - 1].node;
    if (parent.type.name === 'doc' || parent.type.name === 'column') return i;
  }
  return -1;
}

/**
 * Bloc de la lignée où déposer : le plus profond dont le parent est un conteneur de blocs, le
 * premier paragraphe d'un élément de liste étant l'élément. À la différence de la poignée
 * (`handledIndex`), le premier paragraphe d'un encadré compte : on dépose à côté de lui, dans
 * l'encadré.
 */
export function dropIndex(doc: PMNode, chain: readonly Link[], below = chain.length): number {
  for (let i = Math.min(below, chain.length) - 1; i >= 0; i--) {
    const { node } = chain[i];
    if (ITEM_TYPES.has(node.type.name)) return i;
    const parent = i === 0 ? doc : chain[i - 1].node;
    if (!holdsBlocks(parent)) continue;
    if (ITEM_TYPES.has(parent.type.name) && parent.firstChild === node) continue;
    return i;
  }
  return -1;
}

/**
 * Bloc visé par le pointeur, à toute profondeur : le bloc d'un encadré, d'un bloc dépliant, d'une
 * citation, d'une colonne ou d'une cellule a sa poignée et reçoit un dépôt, comme un bloc de la
 * page. Dans la marge gauche, la recherche se fait au début du texte et rend le bloc entier
 * (`marginIndex`). Un pointeur hors du bloc le plus profond (dans la marge intérieure d'un
 * encadré, à gauche de son contenu) vise le conteneur.
 */
export function blockAt(
  view: EditorView,
  x: number,
  y: number,
  purpose: 'handle' | 'drop' = 'handle',
): BlockTarget | null {
  const box = view.dom.getBoundingClientRect();
  const margin = x < box.left + 8;
  const left = margin ? box.left + Math.min(40, box.width / 2) : Math.min(x, box.right - 4);
  const found = view.posAtCoords({ left, top: y });
  if (!found) return null;
  const { doc } = view.state;
  const chain = blockChain(doc, found);
  const pick = (below: number) =>
    purpose === 'drop' ? dropIndex(doc, chain, below) : handledIndex(doc, chain.slice(0, below));
  let index = margin ? marginIndex(doc, chain) : pick(chain.length);
  while (index >= 0) {
    const choice = chain[index];
    const dom = view.nodeDOM(choice.pos);
    if (!(dom instanceof HTMLElement)) return null;
    if (margin || ITEM_TYPES.has(choice.node.type.name)) return { ...choice, dom };
    const rect = dom.getBoundingClientRect();
    const outside = x < rect.left - 2 || y < rect.top - 2 || y > rect.bottom + 2;
    const up = outside ? pick(index) : -1;
    if (up < 0) return { ...choice, dom };
    index = up;
  }
  return null;
}

let indicator: HTMLDivElement | null = null;

interface DropTarget {
  /** Position d'insertion. */
  pos: number;
  /** Nœud à insérer (converti si besoin : élément de liste ↔ bloc). */
  node: PMNode;
  line: { top: number; left: number; width: number };
}

/** Le bloc déplacé, adapté à l'endroit où il arrive. */
function fitNode(
  node: PMNode,
  intoItem: NodeType | null,
  listType: NodeType | null,
): PMNode | null {
  const isItem = ITEM_TYPES.has(node.type.name);
  if (intoItem) {
    if (isItem) return node.type === intoItem ? node : intoItem.createAndFill(null, node.content);
    // Un paragraphe déposé dans une liste en devient un élément.
    return node.type.name === 'paragraph' ? intoItem.createAndFill(null, node) : null;
  }
  if (isItem && listType) return listType.create(null, node);
  return node;
}

/**
 * Où poser, dans une liste, un bloc qui ne peut pas devenir un élément (image, encadré, bloc
 * dépliant…) : dans l'élément du dessus, à la fin de son contenu ; au-dessus du premier élément,
 * avant la liste. Avant, il partait avant ou après la liste entière, loin du pointeur.
 */
export function dropInList(doc: PMNode, itemPos: number, after: boolean): number {
  const $item = doc.resolve(itemPos);
  const item = doc.nodeAt(itemPos);
  if (after && item) return itemPos + item.nodeSize - 1;
  // Fin du contenu de l'élément d'avant, ou début de la liste.
  return $item.index() > 0 ? itemPos - 1 : $item.before($item.depth);
}

/** Où déposer : avant ou après le bloc survolé, selon la moitié (haute ou basse) visée. */
export function dropTarget(
  view: EditorView,
  x: number,
  y: number,
  node: PMNode,
  listType: NodeType | null,
): DropTarget | null {
  const hover = blockAt(view, x, y, 'drop');
  if (!hover) return null;
  const { doc } = view.state;
  const hoverIsItem = ITEM_TYPES.has(hover.node.type.name);
  const rect = hover.dom.getBoundingClientRect();
  // Un élément de liste englobe ses sous-éléments : la moitié se mesure sur sa première ligne.
  const firstLine = hoverIsItem
    ? Math.min(
        rect.height,
        (hover.dom.firstElementChild as HTMLElement | null)?.getBoundingClientRect().height ??
          rect.height,
      )
    : rect.height;
  const after = y > rect.top + firstLine / 2;
  const asItem = hoverIsItem ? fitNode(node, hover.node.type, null) : null;
  const fitted = asItem ?? fitNode(node, null, listType);
  if (!fitted) return null;
  const pos =
    hoverIsItem && !asItem
      ? dropInList(doc, hover.pos, after)
      : after
        ? hover.pos + hover.node.nodeSize
        : hover.pos;
  // Le schéma a le dernier mot (boîte à fichiers, titre d'un bloc dépliant…).
  const $pos = doc.resolve(pos);
  if (!$pos.parent.canReplaceWith($pos.index(), $pos.index(), fitted.type)) return null;
  return {
    pos,
    node: fitted,
    line: { top: after ? rect.bottom : rect.top, left: rect.left, width: rect.width },
  };
}

function showIndicator(line: DropTarget['line'] | null) {
  if (!line) {
    indicator?.remove();
    indicator = null;
    return;
  }
  indicator ??= Object.assign(document.createElement('div'), { className: 'block-drop-indicator' });
  if (!indicator.isConnected) document.body.append(indicator);
  Object.assign(indicator.style, {
    top: `${line.top - 1}px`,
    left: `${line.left}px`,
    width: `${line.width}px`,
  });
}

/** Type de liste d'un élément déplacé (pour l'envelopper s'il sort de sa liste). */
function listTypeOf(view: EditorView, pos: number): NodeType | null {
  const $pos = view.state.doc.resolve(pos);
  return ITEM_TYPES.has(view.state.doc.nodeAt(pos)?.type.name ?? '') ? $pos.parent.type : null;
}

/**
 * Retire un bloc de son conteneur sans jamais emporter celui-ci : le dernier bloc d'un encadré, du
 * contenu d'un bloc dépliant, d'une colonne ou d'une cellule laisse un paragraphe vide (`deleteRange`
 * supprimait le conteneur vidé, et avec lui le titre du bloc dépliant). Le dernier élément d'une
 * liste emporte sa liste, retirée de la même façon : seule dans un encadré, elle y laisse un
 * paragraphe vide ; sous la première ligne d'un élément, elle part seule.
 */
export function removeBlock(tr: Transaction, from: number, to: number): Transaction {
  const $from = tr.doc.resolve(from);
  const parent = $from.parent;
  if (parent.childCount > 1) return tr.delete(from, to);
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  if (holdsBlocks(parent) && paragraph) return tr.replaceWith(from, to, paragraph.create());
  // Seul enfant d'un nœud qui ne peut pas rester vide (une liste) : ce nœud part à sa place.
  return $from.depth ? removeBlock(tr, $from.before(), $from.after()) : tr.delete(from, to);
}

/**
 * Monte ou descend le bloc `pos` d'un cran parmi ses voisins ; au bord de son conteneur (premier
 * ou dernier bloc d'un encadré, du contenu d'un bloc dépliant, d'une citation), il en sort, juste
 * avant ou juste après lui. Dans une liste, il passe à l'élément voisin : à la fin de celui d'avant,
 * sous la première ligne de celui d'après ; depuis le dernier élément, il sort après la liste. Rend
 * sa nouvelle position, ou `null` si rien ne bouge (bord de la page, d'une colonne ou d'une
 * cellule ; élément de liste en bout de liste ; deuxième ligne du premier élément, vers le haut).
 */
export function shiftBlock(tr: Transaction, pos: number, direction: -1 | 1): number | null {
  const node = tr.doc.nodeAt(pos);
  if (!node) return null;
  const $pos = tr.doc.resolve(pos);
  const end = pos + node.nodeSize;
  const sibling = $pos.parent.maybeChild($pos.index() + direction);
  if (sibling) {
    // Le premier bloc d'un élément de liste reste un paragraphe.
    const head =
      ITEM_TYPES.has($pos.parent.type.name) && $pos.index() + Math.min(direction, 0) === 0;
    // Monter depuis la deuxième ligne : à la fin de l'élément d'avant, s'il y en a un (le pendant
    // de la descente sous la première ligne de l'élément suivant).
    if (head && direction === -1 && $pos.index(-1) > 0) {
      tr.delete(pos, end);
      const at = $pos.before() - 1;
      tr.insert(at, node);
      return at;
    }
    if (head) return null;
    tr.delete(pos, end);
    const at = direction === -1 ? pos - sibling.nodeSize : pos + sibling.nodeSize;
    tr.insert(at, node);
    return at;
  }
  if (ITEM_TYPES.has(node.type.name) || ISOLATED.has($pos.parent.type.name)) return null;
  // Dernier bloc d'un élément de liste qui a un élément après lui : il descend sous la première
  // ligne de cet élément (avant : il sautait après toute la liste).
  if (direction === 1 && ITEM_TYPES.has($pos.parent.type.name) && $pos.index() > 0) {
    const next = $pos.node(-1).maybeChild($pos.index(-1) + 1);
    if (next?.firstChild) {
      tr.delete(pos, end);
      const at = $pos.after() + 1 + next.firstChild.nodeSize - node.nodeSize;
      tr.insert(at, node);
      return at;
    }
  }
  // Hors du conteneur : avant ou après le bloc qui le porte (le bloc dépliant, pas son contenu).
  const depth = blockDepth($pos);
  if (!depth) return null;
  const target = direction === -1 ? $pos.before(depth) : $pos.after(depth);
  const $target = tr.doc.resolve(target);
  if (!$target.parent.canReplaceWith($target.index(), $target.index(), node.type)) return null;
  removeBlock(tr, pos, end);
  const at = tr.mapping.map(target, direction === -1 ? -1 : 1);
  tr.insert(at, node);
  return at;
}

/** Conteneurs dont on ne sort pas en montant ou en descendant : la page, une colonne, une cellule. */
const ISOLATED = new Set(['doc', 'column', 'tableCell', 'tableHeader']);

/** Déplace (ou copie) le bloc source à l'endroit visé ; renvoie faux si rien ne change. */
export function moveBlock(
  view: EditorView,
  source: { pos: number; node: PMNode },
  target: DropTarget,
  copy: boolean,
): boolean {
  const end = source.pos + source.node.nodeSize;
  if (!copy && target.pos >= source.pos && target.pos <= end) return false;
  const tr = view.state.tr;
  if (!copy) removeBlock(tr, source.pos, end);
  const at = tr.mapping.map(target.pos);
  tr.insert(at, target.node);
  if (tr.doc.nodeAt(at)?.eq(target.node)) tr.setSelection(NodeSelection.create(tr.doc, at));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

/** Distance (px) à parcourir avant que l'appui sur la poignée devienne un glisser (sinon : clic). */
const THRESHOLD = 4;
/** Bande (px) près des bords de la page qui la fait défiler pendant le glisser. */
const EDGE = 56;

/**
 * Glisser d'un bloc par sa poignée, aux événements de pointeur (souris, doigt, stylet) plutôt
 * qu'au glisser-déposer HTML5 : celui-ci dépend du WebView (sous macOS, Tauri l'intercepte pour
 * les dépôts de fichiers) et ignore le tactile. Renvoie vrai si un glisser a eu lieu (le clic qui
 * suit doit alors être ignoré).
 */
export function beginBlockDrag(
  view: EditorView,
  source: BlockTarget,
  down: PointerEvent,
  onEnd: (dragged: boolean) => void,
) {
  const startX = down.clientX;
  const startY = down.clientY;
  const listType = listTypeOf(view, source.pos);
  const scroller = view.dom.closest('.page-scroll') as HTMLElement | null;
  let ghost: HTMLElement | null = null;
  let mask: HTMLElement | null = null;
  let last = { x: startX, y: startY, copy: false };
  let frame = 0;

  const target = () => {
    const found = dropTarget(view, last.x, last.y, source.node, listType);
    const inside =
      found &&
      !last.copy &&
      found.pos >= source.pos &&
      found.pos <= source.pos + source.node.nodeSize;
    return inside ? null : found;
  };

  const start = () => {
    const box = source.dom.getBoundingClientRect();
    ghost = document.createElement('div');
    ghost.className = 'block-drag-ghost';
    ghost.append(source.dom.cloneNode(true));
    document.body.append(ghost);
    document.body.classList.add('block-dragging');
    // Bloc d'origine estompé par un voile (le DOM de l'éditeur, surveillé par ProseMirror, n'est pas touché).
    mask = Object.assign(document.createElement('div'), { className: 'block-drag-source' });
    Object.assign(mask.style, {
      top: `${box.top}px`,
      left: `${box.left - 4}px`,
      width: `${box.width + 8}px`,
      height: `${box.height}px`,
    });
    document.body.append(mask);
    // Défilement automatique près des bords, même sans bouger le pointeur.
    const tick = () => {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        const speed =
          last.y < r.top + EDGE
            ? -(r.top + EDGE - last.y) / 3
            : last.y > r.bottom - EDGE
              ? (last.y - (r.bottom - EDGE)) / 3
              : 0;
        if (speed) {
          scroller.scrollBy(0, speed);
          mask?.remove();
          mask = null;
          showIndicator(target()?.line ?? null);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };

  const onMove = (event: PointerEvent) => {
    last = { x: event.clientX, y: event.clientY, copy: event.altKey || event.ctrlKey };
    if (!ghost) {
      if (Math.hypot(last.x - startX, last.y - startY) < THRESHOLD) return;
      start();
    }
    event.preventDefault();
    // Décalé sous le pointeur : le repère d'insertion reste visible.
    ghost!.style.transform = `translate(${last.x + 16}px, ${last.y + 14}px)`;
    ghost!.classList.toggle('copy', last.copy);
    showIndicator(target()?.line ?? null);
  };

  const finish = (drop: boolean) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    cancelAnimationFrame(frame);
    const dragged = !!ghost;
    if (dragged && drop) {
      const found = target();
      if (found) moveBlock(view, source, found, last.copy);
    }
    ghost?.remove();
    mask?.remove();
    showIndicator(null);
    document.body.classList.remove('block-dragging');
    onEnd(dragged);
  };
  const onUp = (event: PointerEvent) => {
    last = { ...last, x: event.clientX, y: event.clientY, copy: event.altKey || event.ctrlKey };
    finish(true);
  };
  const onCancel = () => finish(false);
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
}
