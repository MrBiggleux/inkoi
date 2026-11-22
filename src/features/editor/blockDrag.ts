import type { Node as PMNode, NodeType } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** Éléments de liste : chacun a sa poignée et se déplace seul. */
export const ITEM_TYPES = new Set(['listItem', 'taskItem', 'bulletEntry']);
/** Conteneurs dont chaque enfant a sa propre poignée (page, colonne). */
const CONTAINERS = new Set(['doc', 'column']);

export interface BlockTarget {
  pos: number;
  node: PMNode;
  dom: HTMLElement;
}

/**
 * Bloc visé par le pointeur : élément de liste le plus proche, sinon bloc d'une colonne,
 * sinon bloc de premier niveau. Dans la marge gauche, la recherche se fait au début du texte.
 */
export function blockAt(view: EditorView, x: number, y: number): BlockTarget | null {
  const box = view.dom.getBoundingClientRect();
  const left =
    x < box.left + 8 ? box.left + Math.min(40, box.width / 2) : Math.min(x, box.right - 4);
  const found = view.posAtCoords({ left, top: y });
  if (!found) return null;
  const { doc } = view.state;
  // Chaîne des nœuds traversés, du premier niveau au plus profond.
  const chain: { pos: number; node: PMNode }[] = [];
  const $pos = doc.resolve(found.inside >= 0 ? found.inside : found.pos);
  for (let depth = 1; depth <= $pos.depth; depth++)
    chain.push({ pos: $pos.before(depth), node: $pos.node(depth) });
  if (found.inside >= 0) {
    const inner = doc.nodeAt(found.inside);
    if (inner && !inner.isText && chain.at(-1)?.pos !== found.inside)
      chain.push({ pos: found.inside, node: inner });
  }
  let choice = [...chain].reverse().find((c) => ITEM_TYPES.has(c.node.type.name));
  if (!choice) {
    for (let i = chain.length - 1; i >= 0; i--) {
      const parent = i === 0 ? doc : chain[i - 1].node;
      if (CONTAINERS.has(parent.type.name)) {
        choice = chain[i];
        break;
      }
    }
  }
  if (!choice) return null;
  const dom = view.nodeDOM(choice.pos);
  return dom instanceof HTMLElement ? { ...choice, dom } : null;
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

/** Où déposer : avant ou après le bloc survolé, selon la moitié (haute ou basse) visée. */
export function dropTarget(
  view: EditorView,
  x: number,
  y: number,
  node: PMNode,
  listType: NodeType | null,
): DropTarget | null {
  let hover = blockAt(view, x, y);
  if (!hover) return null;
  const { doc } = view.state;
  const hoverIsItem = ITEM_TYPES.has(hover.node.type.name);
  let fitted = hoverIsItem ? fitNode(node, hover.node.type, null) : fitNode(node, null, listType);
  if (hoverIsItem && !fitted) {
    // Bloc qui ne peut pas devenir un élément : avant ou après la liste entière.
    const $item = doc.resolve(hover.pos);
    const listPos = $item.before($item.depth);
    const listDom = view.nodeDOM(listPos);
    if (!(listDom instanceof HTMLElement)) return null;
    hover = { pos: listPos, node: $item.parent, dom: listDom };
    fitted = fitNode(node, null, listType);
  }
  if (!fitted) return null;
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
  return {
    pos: after ? hover.pos + hover.node.nodeSize : hover.pos,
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
  if (!copy) tr.deleteRange(source.pos, end);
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
