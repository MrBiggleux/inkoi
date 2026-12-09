import {
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type Viewport,
  ViewportPortal,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { describeError, useT, type Translate } from '@/i18n';
import { AwaitingJournalNotice } from '@/features/sync/AwaitingJournalNotice';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useAwaitsJournal, usePageSaver, useWorkspace } from '@/store/workspace';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { FileInput, Network, PenTool, Sparkles } from 'lucide-react';
import type { JSONContent } from '@tiptap/core';
import type { DiagramContent, DiagramEdge, DiagramNode, ShapeKind, Side } from './model';
import {
  alignmentGuides,
  alignNodes,
  distributeNodes,
  duplicateNodes,
  facingSides,
  nextNode,
  record,
  redo,
  selectionOf,
  undo,
  type Guides,
  type History,
} from './layout';
import {
  addNode,
  connect,
  GRID,
  readDiagram,
  removeItems,
  snap,
  updateEdges,
  updateNodes,
  visibleEdges,
} from './ops';
import { toFlowEdge } from './flow';
import { shapeDefaultText, shapeLabel } from './labels';
import { isShapeId } from './library';
import { rememberShape } from './recentShapes';
import { SHAPE_DRAG_TYPE, ShapePalette } from './ShapePalette';
import { ShapeActionsContext } from './shapeActions';
import { ShapeNode, type ShapeData, type ShapeFlowNode } from './ShapeNode';
import { StylePanel } from './StylePanel';
import { MindmapBar } from './MindmapBar';
import { BoardBar } from './BoardBar';
import { DiagramAiDialog, type TransformKind } from './DiagramAiDialog';
import { BoardInk, type BoardTool } from './BoardInk';
import { frameContents, moveItems, readInk, withInk } from './board';
import { AUTO_COLOR } from '@/features/ink/drawingSvg';
import type { EraserMode } from '@/features/ink/eraser';
import { LATENCY_TARGET, useInkLatency } from '@/features/ink/inkLatency';
import { removeStrokes, restyleStrokes } from '@/features/ink/lasso';
import { HIGHLIGHTERS } from '@/features/theme/contentColors';
import { useDevTools } from '@/store/devtools';
import {
  addChild,
  addSibling,
  boxFor,
  branchSides,
  depths,
  descendantCount,
  estimateMeasure,
  hiddenNodes,
  layoutMindmap,
  mindFontSize,
  mindTree,
  moveHorizontally,
  neighbour,
  outdent,
  removeSubtree,
  reorder,
  sideOf,
  startMindmap,
  toggleFold,
  type Measure,
} from './mindmap';
import type { MindData } from './ShapeNode';
import {
  IMPORT_ACCEPT,
  ImportError,
  isDiagramFile,
  mergeImported,
  readDiagramFile,
  type ImportedDiagram,
  type ImportPage,
} from './import';
import './diagram.css';
import { matchesShortcut, shortcutText } from '@/lib/shortcuts';

const NODE_TYPES = { shape: ShapeNode };

/** Lettre d'un outil du tableau blanc (V, P, H, E, L), sans modificateur. */
const BOARD_KEYS: Record<string, BoardTool> = {
  v: 'select',
  p: 'pen',
  h: 'highlighter',
  e: 'eraser',
  l: 'lasso',
};
const toolKey = (event: KeyboardEvent) =>
  event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
    ? undefined
    : BOARD_KEYS[event.key.toLowerCase()];

/**
 * Mesure du texte d'une carte mentale avec la police de l'interface (canevas 2D hors écran) ;
 * repli sur une estimation quand le canevas manque (tests).
 */
function canvasMeasure(): Measure {
  const context =
    typeof document === 'undefined' || /jsdom/i.test(navigator.userAgent)
      ? null
      : document.createElement('canvas').getContext('2d');
  if (!context) return estimateMeasure;
  const family = getComputedStyle(document.body).fontFamily;
  // Une boîte par texte, taille et graisse : seule la ligne tapée se remesure.
  const cache = new Map<string, { width: number; height: number }>();
  return (node, depth) => {
    const size = mindFontSize(node, depth);
    const weight = node.style?.bold || depth === 0 ? 650 : 400;
    const key = `${Math.min(depth, 1)}|${size}|${weight}|${node.text}`;
    let box = cache.get(key);
    if (!box) {
      context.font = `${weight} ${size}px ${family}`;
      box = boxFor(node.text, size, depth, (line) => context.measureText(line).width);
      if (cache.size > 5000) cache.clear();
      cache.set(key, box);
    }
    return box;
  };
}

/**
 * Nœuds React Flow déjà construits, par forme du modèle : une forme inchangée (même objet) garde
 * son nœud, et `ShapeNode` (memo) ne se redessine pas. La `WeakMap` oublie les formes disparues.
 */
const FLOW_NODES = new WeakMap<DiagramNode, { key: unknown[]; node: ShapeFlowNode }>();
/** Même principe pour les connecteurs : un connecteur inchangé garde son arête React Flow. */
const FLOW_EDGES = new WeakMap<DiagramEdge, { key: unknown[]; edge: Edge }>();

/** Textes d'accessibilité de React Flow, dans la langue de l'interface. */
function ariaLabels(t: Translate) {
  return {
    'node.a11yDescription.default': t('diagram.a11y.node'),
    'node.a11yDescription.keyboardDisabled': t('diagram.a11y.nodeNoKeyboard'),
    'node.a11yDescription.ariaLiveMessage': ({
      direction,
      x,
      y,
    }: {
      direction: string;
      x: number;
      y: number;
    }) => t('diagram.a11y.moved', { direction, x: Math.round(x), y: Math.round(y) }),
    'edge.a11yDescription.default': t('diagram.a11y.edge'),
    'controls.ariaLabel': t('diagram.a11y.controls'),
    'controls.zoomIn.ariaLabel': t('diagram.zoomIn'),
    'controls.zoomOut.ariaLabel': t('diagram.zoomOut'),
    'controls.fitView.ariaLabel': t('diagram.fit'),
    'controls.interactive.ariaLabel': t('diagram.a11y.lock'),
    'minimap.ariaLabel': t('diagram.minimap'),
    'handle.ariaLabel': t('diagram.a11y.handle'),
  };
}

/** Message d'un échec d'import, dans la langue de l'interface. */
function importErrorMessage(t: Translate, error: unknown): string {
  return t(`diagram.import.errors.${error instanceof ImportError ? error.code : 'invalid'}`);
}

interface EditorProps {
  initial: DiagramContent;
  readOnly: boolean;
  onSave: (diagram: DiagramContent) => void;
  /** Transformer en plan ou en tâches (#125) : création de la page ou insertion du contenu. */
  onTransform?: (kind: TransformKind, content: JSONContent) => void;
  transformLabel?: string;
}

/** La touche vise-t-elle un champ de saisie (texte d'une forme, d'un connecteur, liste) ? */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    !!target.closest('.select-popover'));

function Editor({ initial, readOnly, onSave, onTransform, transformLabel }: EditorProps) {
  const t = useT();
  const flow = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const connectId = useId();
  const [diagram, setDiagram] = useState(initial);
  const current = useRef(initial);
  const history = useRef<History>({ past: [], future: [] });
  // Une seule entrée d'historique par glisser ou redimensionnement, prise à son début.
  const gesture = useRef(false);
  const clipboard = useRef<ReturnType<typeof selectionOf> | null>(null);
  const pastes = useRef(0);
  // Échap vide la sélection et rend Tab au reste de la page.
  const releaseTab = useRef(false);
  const [selectedNodes, setSelectedNodes] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(() => new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [guides, setGuides] = useState<Guides | null>(null);
  // Fichier importé de plusieurs pages : page à choisir.
  const [importChoice, setImportChoice] = useState<{
    file: string;
    pages: ImportPage[];
    index: number;
  } | null>(null);
  const [announce, setAnnounce] = useState('');
  // Assistant du diagramme (#125) : générer, compléter, transformer.
  const [aiOpen, setAiOpen] = useState(false);

  const measure = useMemo(() => canvasMeasure(), []);
  /**
   * Applique un changement au diagramme et l'enregistre (sauvegarde retardée). `track: false` :
   * pas d'entrée d'historique (vue du canevas, suite d'un glisser).
   */
  const commit = useCallback(
    (update: (d: DiagramContent) => DiagramContent, track = true) => {
      const before = current.current;
      let next = update(before);
      // Carte mentale : la mise en page suit chaque changement (texte, ajout, repli…).
      if (next.mode === 'mindmap') next = layoutMindmap(next, measure);
      if (next === before) return;
      if (track) history.current = record(history.current, before);
      current.current = next;
      setDiagram(next);
      if (!readOnly) onSave(next);
    },
    [onSave, readOnly, measure],
  );

  const mindmap = diagram.mode === 'mindmap';
  const board = diagram.mode === 'board';
  // Tableau blanc (#122) : outil et encre choisis, tracés pris au lasso.
  const [tool, setTool] = useState<BoardTool>('select');
  const [inkColor, setInkColor] = useState(AUTO_COLOR);
  const [highlight, setHighlight] = useState(HIGHLIGHTERS[0]);
  const [inkSize, setInkSize] = useState(6);
  const [eraserMode, setEraserMode] = useState<EraserMode>('stroke');
  const [inkShapes, setInkShapes] = useState(true);
  const [inkSelection, setInkSelection] = useState<ReadonlySet<string>>(() => new Set());
  const strokes = useMemo(() => readInk(diagram.ink), [diagram.ink]);
  const latency = useInkLatency(useDevTools((s) => s.inkLatency));
  // Cadre déplacé : ce qu'il contenait au début du glisser, qui le suit.
  const frameDrag = useRef<{ nodes: string[]; strokes: string[] } | null>(null);
  // Carte ouverte : mise en page avec la police de cet appareil, une fois les polices chargées.
  useEffect(() => {
    if (initial.mode !== 'mindmap') return;
    let alive = true;
    void (document.fonts?.ready ?? Promise.resolve()).then(() => alive && commit((d) => d, false));
    return () => {
      alive = false;
    };
  }, [commit, initial.mode]);

  /** Arbre de la carte : profondeur, côté, enfants et descendants cachés de chaque nœud. */
  const mind = useMemo(() => {
    if (!mindmap) return null;
    const tree = mindTree(diagram);
    const hidden = hiddenNodes(tree);
    const depth = depths(tree);
    const sides = branchSides(tree);
    const info = new Map<string, MindData>();
    for (const n of diagram.nodes) {
      const children = tree.children.get(n.id)?.length ?? 0;
      info.set(n.id, {
        depth: depth.get(n.id) ?? 0,
        side: sideOf(tree, n.id, sides),
        children,
        hidden: n.collapsed && children ? descendantCount(tree, n.id) : 0,
      });
    }
    return { tree, hidden, info };
  }, [mindmap, diagram]);
  // Texte de départ d'une saisie commencée en tapant une lettre.
  const [seed, setSeed] = useState<string | undefined>(undefined);

  const replace = useCallback(
    (next: DiagramContent) => {
      current.current = next;
      setDiagram(next);
      onSave(next);
      // Une forme disparue ne reste pas sélectionnée.
      const ids = new Set(next.nodes.map((n) => n.id));
      setSelectedNodes((s) => new Set([...s].filter((id) => ids.has(id))));
      setSelectedEdges(new Set());
    },
    [onSave],
  );

  const select = useCallback(
    (nodeIds: Iterable<string>, edgeIds: Iterable<string> = []) => {
      const nodesSet = new Set(nodeIds);
      setSelectedNodes(nodesSet);
      setSelectedEdges(new Set(edgeIds));
      releaseTab.current = false;
      const chosen = current.current.nodes.filter((n) => nodesSet.has(n.id));
      setAnnounce(
        chosen.length === 1
          ? t('diagram.nodeLabel', {
              shape: shapeLabel(t, chosen[0].shape),
              text: chosen[0].text || t('diagram.emptyText'),
            })
          : t('diagram.selection', { count: nodesSet.size }),
      );
    },
    [t],
  );

  const onText = useCallback(
    (id: string, text: string) =>
      commit((d) =>
        d.nodes.find((n) => n.id === id)?.text === text ? d : updateNodes(d, [id], { text }),
      ),
    [commit],
  );
  // Saisie en cours sur une carte mentale : une seule entrée d'historique pour toute la saisie.
  const liveEdit = useRef<string | null>(null);
  const onLive = useCallback(
    (id: string, text: string) => {
      const first = liveEdit.current !== id;
      liveEdit.current = id;
      commit((d) => updateNodes(d, [id], { text }), first);
    },
    [commit],
  );
  const onEditEnd = useCallback(() => {
    liveEdit.current = null;
    setEditing(null);
    setSeed(undefined);
    // Le focus revient au canevas : le clavier continue de piloter la sélection.
    wrapper.current?.focus();
  }, []);

  const nodes = useMemo(
    () =>
      (mind ? diagram.nodes.filter((n) => !mind.hidden.has(n.id)) : diagram.nodes).map((n) => {
        const isEditing = editing === n.id;
        const isSelected = selectedNodes.has(n.id);
        const place = mind?.info.get(n.id);
        const key = [
          isEditing,
          isSelected,
          readOnly,
          t,
          isEditing && seed,
          place?.depth,
          place?.side,
          place?.children,
          place?.hidden,
        ];
        // Nœud React Flow gardé tant que sa forme et son état ne changent pas (memo de ShapeNode).
        const previous = FLOW_NODES.get(n);
        if (previous && previous.key.every((k, i) => k === key[i])) return previous.node;
        const node: ShapeFlowNode = {
          id: n.id,
          type: 'shape',
          position: { x: n.x, y: n.y },
          width: n.width,
          height: n.height,
          selected: isSelected,
          ariaLabel: place
            ? [
                n.text || t('diagram.emptyText'),
                place.hidden ? t('diagram.mindmap.folded', { count: place.hidden }) : '',
              ]
                .filter(Boolean)
                .join(', ')
            : t('diagram.nodeLabel', {
                shape: shapeLabel(t, n.shape),
                text: n.text || t('diagram.emptyText'),
              }),
          data: {
            node: n,
            editing: isEditing,
            readOnly,
            ...(isEditing && seed !== undefined && { seed }),
            ...(place && { mind: place }),
          } satisfies ShapeData,
        };
        FLOW_NODES.set(n, { key, node });
        return node;
      }),
    [diagram.nodes, editing, selectedNodes, readOnly, t, mind, seed],
  );

  const edges = useMemo(() => {
    const shown = visibleEdges(diagram);
    // Carte mentale : branches cachées sous un nœud replié, couleur de la branche par défaut.
    return (
      mind ? shown.filter((e) => !mind.hidden.has(e.source) && !mind.hidden.has(e.target)) : shown
    ).map((e) => {
      const selected = selectedEdges.has(e.id);
      const hue = mind ? (e.hue ?? mind.tree.byId.get(e.target)?.style?.hue) : e.hue;
      const key = [selected, hue, !!mind];
      const previous = FLOW_EDGES.get(e);
      if (previous && previous.key.every((k, i) => k === key[i])) return previous.edge;
      const flowEdge = toFlowEdge(hue === e.hue ? e : { ...e, hue }, selected);
      const edge = mind ? { ...flowEdge, className: `${flowEdge.className} mind` } : flowEdge;
      FLOW_EDGES.set(e, { key, edge });
      return edge;
    });
  }, [diagram, selectedEdges, mind]);

  const onNodesChange = useCallback(
    (changes: NodeChange<ShapeFlowNode>[]) => {
      const removed = changes.flatMap((c) => (c.type === 'remove' ? [c.id] : []));
      if (removed.length) commit((d) => removeItems(d, removed));
      if (changes.some((c) => c.type === 'select')) {
        const applied = applyNodeChanges(changes, nodes);
        select(
          applied.filter((n) => n.selected).map((n) => n.id),
          selectedEdges,
        );
      }

      const moves = changes.flatMap((c) => (c.type === 'position' && c.position ? [c] : []));
      const sizes = changes.flatMap((c) =>
        c.type === 'dimensions' && c.dimensions && c.setAttributes ? [c] : [],
      );
      const ended = changes.some(
        (c) =>
          (c.type === 'position' && c.dragging === false) ||
          (c.type === 'dimensions' && c.resizing === false),
      );
      if (moves.length || sizes.length) {
        const first = !gesture.current;
        gesture.current = true;
        // Une seule forme déplacée : guides d'alignement sur les autres.
        let aligned: Guides | null = null;
        if (moves.length === 1 && !sizes.length) {
          const moving = current.current.nodes.find((n) => n.id === moves[0].id);
          if (moving) {
            aligned = alignmentGuides(
              { ...moving, ...moves[0].position! },
              current.current.nodes.filter((n) => n.id !== moving.id),
            );
          }
        }
        setGuides(
          aligned && (aligned.vertical.length || aligned.horizontal.length) ? aligned : null,
        );
        // Tableau blanc : un cadre emporte les formes et les tracés qu'il contient.
        if (first && board && moves.length === 1 && !sizes.length) {
          const moving = current.current.nodes.find((n) => n.id === moves[0].id);
          frameDrag.current =
            moving?.shape === 'container' ? frameContents(current.current, moving.id) : null;
        }
        const frame = frameDrag.current;
        commit((d) => {
          let next = updateNodes(d, [...moves.map((m) => m.id), ...sizes.map((c) => c.id)], (n) => {
            const move = moves.find((m) => m.id === n.id);
            const size = sizes.find((c) => c.id === n.id);
            return {
              ...(move && (aligned ? { x: aligned.x, y: aligned.y } : move.position)),
              ...(size && {
                width: snap(size.dimensions!.width),
                height: snap(size.dimensions!.height),
              }),
            };
          });
          if (frame) {
            const before = d.nodes.find((n) => n.id === moves[0].id);
            const after = next.nodes.find((n) => n.id === moves[0].id);
            if (before && after)
              next = moveItems(
                next,
                frame.nodes.filter((id) => !moves.some((m) => m.id === id)),
                frame.strokes,
                after.x - before.x,
                after.y - before.y,
              );
          }
          return next;
        }, first);
      }
      if (ended) {
        gesture.current = false;
        frameDrag.current = null;
        setGuides(null);
      }
    },
    [board, commit, nodes, select, selectedEdges],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removed = changes.flatMap((c) => (c.type === 'remove' ? [c.id] : []));
      if (removed.length) commit((d) => removeItems(d, [], removed));
      if (changes.some((c) => c.type === 'select')) {
        const applied = applyEdgeChanges(changes, edges);
        select(
          selectedNodes,
          applied.filter((e) => e.selected).map((e) => e.id),
        );
      }
    },
    [commit, edges, select, selectedNodes],
  );

  const onConnect = useCallback(
    (c: Connection) =>
      commit(
        (d) =>
          connect(d, {
            source: c.source,
            target: c.target,
            sourceSide: (c.sourceHandle as Side | null) ?? undefined,
            targetSide: (c.targetHandle as Side | null) ?? undefined,
          })[0],
      ),
    [commit],
  );

  /** Ajoute une forme au point du canevas donné (ou au centre de la vue) et la sélectionne. */
  const add = useCallback(
    (shape: ShapeKind, at?: { x: number; y: number }) => {
      const box = wrapper.current?.getBoundingClientRect();
      const point =
        at ??
        flow.screenToFlowPosition({
          x: (box?.left ?? 0) + (box?.width ?? 0) / 2,
          y: (box?.top ?? 0) + (box?.height ?? 0) / 2,
        });
      let id = '';
      commit((d) => {
        const [next, node] = addNode(d, shape, point.x, point.y, shapeDefaultText(t, shape));
        id = node.id;
        return next;
      });
      select([id]);
      setEditing(id);
    },
    [commit, flow, select, t],
  );

  // Forme glissée depuis la bibliothèque : posée là où on la lâche.
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    const types = event.dataTransfer.types;
    if (readOnly || !(types.includes(SHAPE_DRAG_TYPE) || types.includes('Files'))) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    // Fichier draw.io ou Visio déposé sur le canevas : importé.
    const file = [...event.dataTransfer.files].find((f) => isDiagramFile(f.name));
    if (!readOnly && file) {
      event.preventDefault();
      void importFile(file);
      return;
    }
    const shape = event.dataTransfer.getData(SHAPE_DRAG_TYPE);
    if (readOnly || !isShapeId(shape)) return;
    event.preventDefault();
    rememberShape(shape);
    add(shape, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  /** Ajoute une page importée (draw.io, Visio) à côté du diagramme, la sélectionne et la cadre. */
  const applyImport = useCallback(
    (page: ImportPage) => {
      setImportChoice(null);
      let imported: ImportedDiagram;
      try {
        imported = page.read();
      } catch (error) {
        toast(importErrorMessage(t, error), 'error');
        return;
      }
      let ids: string[] = [];
      commit((d) => {
        const [next, added] = mergeImported(d, imported);
        ids = added;
        return next;
      });
      if (!ids.length) {
        toast(t('diagram.import.errors.empty'), 'error');
        return;
      }
      select(ids);
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      requestAnimationFrame(
        () =>
          void flow.fitView({
            nodes: ids.map((id) => ({ id })),
            padding: 0.15,
            duration: reduced ? 0 : 300,
          }),
      );
      const done = t('diagram.import.done', {
        shapes: t('diagram.import.shapes', { count: ids.length }),
        edges: t('diagram.import.edges', { count: imported.edges.length }),
      });
      toast(
        imported.skipped
          ? `${done} ${t('diagram.import.skipped', { count: imported.skipped })}`
          : done,
        imported.skipped ? 'info' : 'success',
      );
    },
    [commit, flow, select, t],
  );

  /** Lit un fichier ; plusieurs pages : l'utilisateur choisit laquelle importer. */
  const importFile = useCallback(
    async (file: File) => {
      try {
        const pages = await readDiagramFile(file);
        if (pages.length === 1) applyImport(pages[0]);
        else setImportChoice({ file: file.name, pages, index: 0 });
      } catch (error) {
        toast(importErrorMessage(t, error), 'error');
      }
    },
    [applyImport, t],
  );

  const pickImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMPORT_ACCEPT;
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) void importFile(file);
    };
    input.click();
  };

  const removeSelection = useCallback(() => {
    commit((d) => {
      const left = removeItems(d, selectedNodes, selectedEdges);
      return inkSelection.size
        ? withInk(left, removeStrokes(readInk(left.ink), inkSelection))
        : left;
    });
    select([]);
    setInkSelection(new Set());
  }, [commit, select, selectedNodes, selectedEdges, inkSelection]);

  /** Tableau blanc : choix d'un outil ; la sélection au lasso ne survit qu'au lasso. */
  const chooseTool = useCallback((next: BoardTool) => {
    setTool(next);
    if (next !== 'lasso') setInkSelection(new Set());
  }, []);

  /** Tableau blanc : pose une note, un cadre ou un texte au centre de la vue, à écrire aussitôt. */
  const addOnBoard = (shape: ShapeKind) => {
    setTool('select');
    add(shape);
  };

  const duplicate = useCallback(
    (source = selectionOf(current.current, selectedNodes), offset?: number) => {
      if (!source.nodes.length) return;
      let ids: string[] = [];
      commit((d) => {
        const [next, created] = duplicateNodes(d, source, offset);
        ids = created;
        return next;
      });
      select(ids);
    },
    [commit, select, selectedNodes],
  );

  const connectTo = useCallback(
    (target: string) => {
      const [source] = selectedNodes;
      const from = current.current.nodes.find((n) => n.id === source);
      const to = current.current.nodes.find((n) => n.id === target);
      if (!from || !to) return;
      commit((d) => connect(d, { source: from.id, target: to.id, ...facingSides(from, to) })[0]);
      select([to.id]);
      wrapper.current?.focus();
    },
    [commit, select, selectedNodes],
  );

  /** Garde la forme sélectionnée au clavier dans la partie visible du canevas. */
  const reveal = useCallback(
    (id: string) => {
      const node = current.current.nodes.find((n) => n.id === id);
      const box = wrapper.current?.getBoundingClientRect();
      if (!node || !box) return;
      const topLeft = flow.flowToScreenPosition({ x: node.x, y: node.y });
      const bottomRight = flow.flowToScreenPosition({
        x: node.x + node.width,
        y: node.y + node.height,
      });
      if (
        topLeft.x < box.left ||
        topLeft.y < box.top ||
        bottomRight.x > box.right ||
        bottomRight.y > box.bottom
      )
        void flow.setCenter(node.x + node.width / 2, node.y + node.height / 2, {
          zoom: flow.getZoom(),
        });
    },
    [flow],
  );

  /** Centre de la vue, en coordonnées du canevas. */
  const viewCentre = useCallback(() => {
    const box = wrapper.current?.getBoundingClientRect();
    return flow.screenToFlowPosition({
      x: (box?.left ?? 0) + (box?.width ?? 0) / 2,
      y: (box?.top ?? 0) + (box?.height ?? 0) / 2,
    });
  }, [flow]);

  /** Carte mentale : opération qui crée un nœud ; il est sélectionné, montré et prêt à écrire. */
  const grow = useCallback(
    (op: (d: DiagramContent) => [DiagramContent, string]) => {
      let id = '';
      commit((d) => {
        const [next, created] = op(d);
        id = created;
        return next;
      });
      if (!id) return;
      select([id]);
      setSeed(undefined);
      setEditing(id);
      requestAnimationFrame(() => reveal(id));
    },
    [commit, reveal, select],
  );

  /** Gestes d'une carte mentale, partagés par le clavier, la barre et les nœuds. */
  const mindActions = useMemo(() => {
    const topic = () => t('diagram.mindmap.newTopic');
    return {
      start: () =>
        grow((d) => {
          const centre = viewCentre();
          return startMindmap(d, t('diagram.mindmap.central'), centre.x, centre.y);
        }),
      child: (id: string) => grow((d) => addChild(d, id, topic())),
      sibling: (id: string) => grow((d) => addSibling(d, id, topic())),
      outdent: (id: string) => {
        commit((d) => outdent(d, id));
        requestAnimationFrame(() => reveal(id));
      },
      fold: (id: string) => commit((d) => toggleFold(d, id)),
      remove: (id: string) => {
        const tree = mindTree(current.current);
        // Le sujet central ne part pas avec toute la carte sur une touche.
        if (!tree.parent.has(id) && tree.children.get(id)?.length) {
          toast(t('diagram.mindmap.keepCentral', { undo: shortcutText('undo', t) }), 'info');
          return;
        }
        let next: string | null = null;
        commit((d) => {
          const [left, after] = removeSubtree(d, id);
          next = after;
          return left;
        });
        select(next ? [next] : []);
      },
    };
  }, [commit, grow, reveal, select, t, viewCentre]);

  const onMindKey = useCallback(
    (id: string, key: 'Tab' | 'ShiftTab') =>
      key === 'Tab' ? mindActions.child(id) : mindActions.outdent(id),
    [mindActions],
  );
  const onToggle = useCallback((id: string) => mindActions.fold(id), [mindActions]);
  // Actions des formes, par contexte (voir shapeActions.ts).
  const shapeActions = useMemo(
    () => ({
      onText,
      onEditEnd,
      mindmap,
      onMindKey,
      onToggle,
      onLive: mindmap ? onLive : undefined,
    }),
    [onText, onEditEnd, mindmap, onMindKey, onToggle, onLive],
  );

  /** Clavier d'une carte mentale : la structure se construit sans quitter le clavier. */
  const onMindKeyDown = (event: KeyboardEvent<HTMLDivElement>, run: (a: () => void) => void) => {
    const id = selectedNodes.size === 1 ? [...selectedNodes][0] : null;
    if (event.key === 'Escape')
      return run(() => {
        select([]);
        releaseTab.current = true;
      });
    if (event.key === 'Tab' && releaseTab.current) return;
    const arrow = (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const).find(
      (k) => k === event.key,
    );
    if (!id) {
      // Rien de sélectionné : le premier geste choisit le sujet central (ou le pose).
      if (event.key === 'Tab' || event.key === 'Enter' || arrow)
        run(() => {
          const root = mind?.tree.roots[0];
          if (!root) return mindActions.start();
          select([root]);
          reveal(root);
        });
      return;
    }
    if (event.key === 'Tab')
      return run(() => (event.shiftKey ? mindActions.outdent(id) : mindActions.child(id)));
    if (event.key === 'Enter' && !event.altKey) return run(() => mindActions.sibling(id));
    if (event.key === 'F2') return run(() => setEditing(id));
    if (event.key === ' ') return run(() => mindActions.fold(id));
    if (event.key === 'Delete' || event.key === 'Backspace')
      return run(() => mindActions.remove(id));
    if (arrow && event.altKey)
      return run(() => {
        if (arrow === 'ArrowUp' || arrow === 'ArrowDown')
          commit((d) => reorder(d, id, arrow === 'ArrowUp' ? -1 : 1));
        else commit((d) => moveHorizontally(d, id, arrow === 'ArrowLeft' ? 'left' : 'right'));
        requestAnimationFrame(() => reveal(id));
      });
    if (arrow)
      return run(() => {
        const next = neighbour(current.current, id, arrow);
        if (!next) return;
        select([next]);
        reveal(next);
      });
    // Une lettre tapée commence la saisie du texte, comme dans un tableur.
    if (event.key.length === 1 && !event.altKey)
      return run(() => {
        setSeed(event.key);
        setEditing(id);
      });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (readOnly || editing || typing(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    // Annuler / rétablir : la vue du canevas reste celle du moment.
    const travel = (move: typeof undo) => {
      const step = move(history.current, current.current);
      if (!step) return;
      history.current = step[0];
      replace(step[1]);
    };
    if (matchesShortcut(event, 'undo')) return run(() => travel(undo));
    if (matchesShortcut(event, 'redo')) return run(() => travel(redo));
    if (mod && key === 'a') return run(() => select(current.current.nodes.map((n) => n.id)));
    if (mindmap) return mod ? undefined : onMindKeyDown(event, run);
    if (board && toolKey(event)) return run(() => chooseTool(toolKey(event)!));
    if (matchesShortcut(event, 'duplicate')) return run(() => duplicate());
    if (mod && key === 'c' && selectedNodes.size) {
      clipboard.current = selectionOf(current.current, selectedNodes);
      pastes.current = 0;
      return;
    }
    if (mod && key === 'v' && clipboard.current)
      return run(() => duplicate(clipboard.current!, GRID * 2 * ++pastes.current));
    if (mod) return;

    if (event.key === 'Tab' && current.current.nodes.length && !releaseTab.current)
      return run(() => {
        const [now] = selectedNodes;
        const next = nextNode(current.current, now ?? null, event.shiftKey);
        if (next) {
          select([next]);
          reveal(next);
        }
      });
    if (event.key === 'Escape')
      return run(() => {
        select([]);
        setInkSelection(new Set());
        releaseTab.current = true;
      });
    if (event.key === 'Delete' || event.key === 'Backspace')
      return selectedNodes.size || selectedEdges.size || inkSelection.size
        ? run(removeSelection)
        : undefined;
    if (event.key === 'Enter') {
      if (selectedNodes.size === 1) return run(() => setEditing([...selectedNodes][0]));
      if (selectedEdges.size === 1) return run(() => labelRef.current?.focus());
    }
    if (key === 'c' && selectedNodes.size === 1)
      return run(() => document.getElementById(connectId)?.focus());
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const arrow = arrows[event.key];
    // Tableau blanc : la sélection au lasso (tracés et formes) bouge d'un bloc.
    if (arrow && inkSelection.size)
      return run(() => {
        const step = event.shiftKey ? 1 : GRID;
        commit((d) => moveItems(d, selectedNodes, inkSelection, arrow[0] * step, arrow[1] * step));
      });
    if (arrow && selectedNodes.size)
      return run(() => {
        // Flèches : un pas de grille ; Maj : un pixel.
        const step = event.shiftKey ? 1 : GRID;
        commit((d) =>
          updateNodes(d, selectedNodes, (n) => ({
            x: n.x + arrow[0] * step,
            y: n.y + arrow[1] * step,
          })),
        );
      });
  };

  const onDoubleClick = (event: MouseEvent) => {
    if (readOnly) return;
    const target = event.target as HTMLElement;
    const nodeElement = target.closest('.react-flow__node');
    if (nodeElement) {
      const id = nodeElement.getAttribute('data-id');
      if (id) setEditing(id);
      return;
    }
    // Carte mentale : les nœuds naissent au clavier ou par la barre, pas au double-clic.
    if (mindmap) return;
    if (target.closest('.react-flow__edge')) {
      // Double-clic sur un connecteur : son texte, dans la barre de style.
      requestAnimationFrame(() => labelRef.current?.focus());
      return;
    }
    if (!target.classList.contains('react-flow__pane')) return;
    add('rounded', flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  const onMoveEnd = useCallback(
    (_: unknown, viewport: Viewport) =>
      commit(
        (d) =>
          d.viewport.x === viewport.x &&
          d.viewport.y === viewport.y &&
          d.viewport.zoom === viewport.zoom
            ? d
            : { ...d, viewport },
        false,
      ),
    [commit],
  );

  const chosenNodes = useMemo(
    () => diagram.nodes.filter((n) => selectedNodes.has(n.id)),
    [diagram.nodes, selectedNodes],
  );
  const chosenEdges = useMemo(
    () => diagram.edges.filter((e) => selectedEdges.has(e.id)),
    [diagram.edges, selectedEdges],
  );
  const targets = useMemo(
    () =>
      chosenNodes.length === 1
        ? diagram.nodes
            .filter((n) => n.id !== chosenNodes[0].id)
            .map((n) => ({ id: n.id, label: n.text || shapeLabel(t, n.shape) }))
        : [],
    [chosenNodes, diagram.nodes, t],
  );

  /** Proposition de l'assistant acceptée : un seul pas d'historique, puis tout est cadré. */
  const applyAi = (proposal: DiagramContent) => {
    commit(() => ({ ...proposal, viewport: current.current.viewport }));
    toast(t('diagram.ai.applied'), 'success');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => void flow.fitView({ padding: 0.15, duration: reduced ? 0 : 300 }));
  };

  const aiButton = (
    <button
      type="button"
      className="btn small dg-ai-button"
      title={t('diagram.ai.buttonHint')}
      onClick={() => setAiOpen(true)}
    >
      <Sparkles size={15} aria-hidden /> {t('diagram.ai.button')}
    </button>
  );

  const mindHint = t('diagram.mindmap.keyboardHint', {
    child: shortcutText('mindChild', t),
    sibling: shortcutText('mindSibling', t),
    outdent: shortcutText('mindOutdent', t),
    fold: shortcutText('mindFold', t),
    reorder: shortcutText('mindReorder', t),
    edit: shortcutText('mindEdit', t),
  });

  return (
    <div className="dg-editor-shell">
      {!readOnly && !mindmap && <ShapePalette onAdd={(shape) => add(shape)} />}
      <div className="dg-main">
        {!readOnly && mindmap && (
          <div className="dg-toolbar">
            {chosenNodes.length === 1 && mind ? (
              <MindmapBar
                node={chosenNodes[0]}
                isRoot={!mind.tree.parent.has(chosenNodes[0].id)}
                hasChildren={(mind.info.get(chosenNodes[0].id)?.children ?? 0) > 0}
                onChild={() => mindActions.child(chosenNodes[0].id)}
                onSibling={() => mindActions.sibling(chosenNodes[0].id)}
                onOutdent={() => mindActions.outdent(chosenNodes[0].id)}
                onFold={() => mindActions.fold(chosenNodes[0].id)}
                onHue={(hue) => {
                  // La couleur s'applique à toute la branche.
                  const branch = [chosenNodes[0].id];
                  for (let i = 0; i < branch.length; i++)
                    branch.push(...(mind.tree.children.get(branch[i]) ?? []));
                  commit((d) => updateNodes(d, branch, (n) => ({ style: { ...n.style, hue } })));
                }}
                onBold={() =>
                  commit((d) =>
                    updateNodes(d, selectedNodes, (n) => ({
                      style: { ...n.style, bold: !n.style?.bold },
                    })),
                  )
                }
                onDelete={() => mindActions.remove(chosenNodes[0].id)}
              />
            ) : (
              <p className="dg-hint" aria-hidden>
                {mindHint}
              </p>
            )}
            {aiButton}
          </div>
        )}
        {!readOnly && board && (
          // Tableau blanc : les outils ont leur propre rangée, la barre de style garde la sienne
          // (le canevas ne saute pas quand la sélection change).
          <div
            className="dg-toolbar"
            // Les lettres des outils marchent aussi depuis la barre (après un clic sur un outil).
            onKeyDown={(event) => {
              const next = toolKey(event);
              if (!next || typing(event.target)) return;
              event.preventDefault();
              chooseTool(next);
            }}
          >
            <BoardBar
              tool={tool}
              onTool={chooseTool}
              ink={inkColor}
              onInk={setInkColor}
              highlight={highlight}
              onHighlight={setHighlight}
              size={inkSize}
              onSize={setInkSize}
              eraser={eraserMode}
              onEraser={setEraserMode}
              shapes={inkShapes}
              onShapes={setInkShapes}
              selected={inkSelection.size}
              onRecolor={(color) =>
                commit((d) => withInk(d, restyleStrokes(readInk(d.ink), inkSelection, { color })))
              }
              onDelete={removeSelection}
              onAdd={addOnBoard}
            />
          </div>
        )}
        {!readOnly && !mindmap && (
          // Rangée fixe au-dessus du canevas : la barre de style ne cache jamais une forme.
          <div className="dg-toolbar">
            {chosenNodes.length > 0 || chosenEdges.length > 0 ? (
              <StylePanel
                nodes={chosenNodes}
                edges={chosenEdges}
                labelRef={labelRef}
                onNodes={(patch) => commit((d) => updateNodes(d, selectedNodes, patch))}
                onEdges={(patch) => commit((d) => updateEdges(d, selectedEdges, patch))}
                onAlign={(how) => commit((d) => alignNodes(d, selectedNodes, how))}
                onDistribute={(axis) => commit((d) => distributeNodes(d, selectedNodes, axis))}
                onDuplicate={() => duplicate()}
                onDelete={removeSelection}
                targets={targets}
                onConnectTo={connectTo}
                connectId={connectId}
              />
            ) : (
              <p className="dg-hint" aria-hidden>
                {t('diagram.keyboardHint', {
                  duplicate: shortcutText('duplicate', t),
                  undo: shortcutText('undo', t),
                  redo: shortcutText('redo', t),
                })}
              </p>
            )}
            <button
              type="button"
              className="btn small dg-import"
              title={t('diagram.import.hint')}
              onClick={pickImport}
            >
              <FileInput size={15} aria-hidden /> {t('diagram.import.button')}
            </button>
            {aiButton}
          </div>
        )}
        <div
          ref={wrapper}
          className={`dg-canvas${mindmap ? ' dg-mindmap' : ''}${board ? ` dg-board tool-${tool}` : ''}`}
          role="application"
          tabIndex={0}
          aria-label={t('diagram.canvas')}
          aria-describedby={`${connectId}-hint`}
          onDoubleClick={onDoubleClick}
          onDragOver={onDragOver}
          onDrop={onDrop}
          onKeyDown={onKeyDown}
        >
          <ShapeActionsContext.Provider value={shapeActions}>
            <ReactFlow<ShapeFlowNode>
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onMoveEnd={onMoveEnd}
              defaultViewport={initial.viewport}
              connectionMode={ConnectionMode.Loose}
              snapToGrid
              snapGrid={[GRID, GRID]}
              zoomOnDoubleClick={false}
              // Clavier géré par le canevas (Tab, flèches, Suppr, raccourcis) : voir `onKeyDown`.
              deleteKeyCode={null}
              disableKeyboardA11y
              selectionKeyCode="Shift"
              multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
              nodesDraggable={!readOnly && !editing && !mindmap && tool === 'select'}
              nodesConnectable={!readOnly && !mindmap}
              // Espace replie un nœud de carte mentale : elle ne sert pas à faire glisser la vue.
              panActivationKeyCode={mindmap ? null : 'Space'}
              // Grande carte : seuls les nœuds et connecteurs à l'écran sont dans le DOM.
              onlyRenderVisibleElements={diagram.nodes.length > 150}
              elementsSelectable={!readOnly}
              minZoom={0.1}
              maxZoom={4}
              ariaLabelConfig={ariaLabels(t)}
              // Lien vers le site de React Flow masqué (licence MIT ; crédit dans ARCHITECTURE.md).
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={GRID} size={1.2} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable ariaLabel={t('diagram.minimap')} />
              {board && (
                <BoardInk
                  tool={readOnly ? 'select' : tool}
                  color={tool === 'highlighter' ? highlight : inkColor}
                  size={inkSize}
                  eraser={eraserMode}
                  shapes={inkShapes}
                  strokes={strokes}
                  nodes={diagram.nodes}
                  selection={inkSelection}
                  selectedNodes={selectedNodes}
                  onStrokes={(next) => commit((d) => withInk(d, next))}
                  onSelect={(strokeIds, nodeIds) => {
                    setInkSelection(new Set(strokeIds));
                    select(nodeIds);
                  }}
                  onMove={(dx, dy) =>
                    commit((d) => moveItems(d, selectedNodes, inkSelection, dx, dy))
                  }
                  onStrokeTime={latency.record}
                />
              )}
              {guides && (
                <ViewportPortal>
                  {guides.vertical.map((g, i) => (
                    <span
                      key={`v${i}`}
                      className="dg-guide vertical"
                      style={{
                        transform: `translate(${g.x}px, ${g.from}px)`,
                        height: g.to - g.from,
                      }}
                    />
                  ))}
                  {guides.horizontal.map((g, i) => (
                    <span
                      key={`h${i}`}
                      className="dg-guide horizontal"
                      style={{
                        transform: `translate(${g.from}px, ${g.y}px)`,
                        width: g.to - g.from,
                      }}
                    />
                  ))}
                </ViewportPortal>
              )}
            </ReactFlow>
          </ShapeActionsContext.Provider>
          {diagram.nodes.length === 0 && !readOnly && (board ? !strokes.length : true) && (
            <div className="dg-empty">
              {board ? (
                <p>{t('diagram.board.hint')}</p>
              ) : (
                <>
                  {!mindmap && <p>{t('diagram.empty')}</p>}
                  <span className="dg-start-row">
                    <button type="button" className="btn dg-start" onClick={mindActions.start}>
                      <Network size={16} aria-hidden />{' '}
                      {t(mindmap ? 'diagram.mindmap.placeCentral' : 'diagram.mindmap.start')}
                    </button>
                    {!mindmap && (
                      <button
                        type="button"
                        className="btn dg-start"
                        onClick={() => {
                          commit((d) => ({ ...d, mode: 'board' }));
                          setTool('pen');
                        }}
                      >
                        <PenTool size={16} aria-hidden /> {t('diagram.board.start')}
                      </button>
                    )}
                  </span>
                </>
              )}
            </div>
          )}
          {latency.stats && (
            <p className="ink-latency dg-latency" aria-live="off">
              {t('ink.latency', {
                median: latency.stats.median.toFixed(1),
                p95: latency.stats.p95.toFixed(1),
                max: latency.stats.max.toFixed(1),
                count: latency.stats.count,
              })}
              {latency.stats.p95 > LATENCY_TARGET && <strong> · {t('ink.latencySlow')}</strong>}
            </p>
          )}
          <span id={`${connectId}-hint`} className="dg-live">
            {mindmap
              ? mindHint
              : t('diagram.keyboardHint', {
                  duplicate: shortcutText('duplicate', t),
                  undo: shortcutText('undo', t),
                  redo: shortcutText('redo', t),
                })}
          </span>
          <span className="dg-live" aria-live="polite">
            {announce}
          </span>
        </div>
      </div>
      <Modal
        open={!!importChoice}
        onClose={() => setImportChoice(null)}
        title={t('diagram.import.title')}
        closeLabel={t('common.close')}
        width={460}
        footer={
          <button
            type="button"
            className="btn primary"
            onClick={() => importChoice && applyImport(importChoice.pages[importChoice.index])}
          >
            {t('diagram.import.importPage')}
          </button>
        }
      >
        {importChoice && (
          <div className="modal-body dg-import-choice">
            <p className="faint">{importChoice.file}</p>
            <label className="field">
              <span>{t('diagram.import.choosePage')}</span>
              <Select
                aria-label={t('diagram.import.choosePage')}
                value={String(importChoice.index)}
                options={importChoice.pages.map((page, i) => ({
                  value: String(i),
                  label: page.name,
                }))}
                onChange={(value) => setImportChoice({ ...importChoice, index: Number(value) })}
              />
            </label>
          </div>
        )}
      </Modal>
      {aiOpen && (
        <DiagramAiDialog
          diagram={diagram}
          replaces={diagram.nodes.length > 0}
          transformLabel={transformLabel}
          onApply={applyAi}
          onTransform={onTransform}
          onClose={() => {
            setAiOpen(false);
            wrapper.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** Page Diagramme : organigrammes et flux sur un canevas (React Flow, ADR 0008). */
export function DiagramEditor({ page }: { page: Page }) {
  const t = useT();
  const read = useMemo(() => readDiagram(page.content), [page.content]);
  const save = usePageSaver<DiagramContent>(page, 400);
  // Diagramme reçu d'un autre appareil avant son journal (#646) : il se lit, et ne s'écrit qu'à
  // son arrivée. Le canevas attend la réponse (une ligne lue) pour ne pas changer d'allure.
  const awaiting = useAwaitsJournal(page.id);
  // Plan ou tâches (#125) : une nouvelle page document, sous le diagramme dans l'arbre.
  const transform = useCallback(
    (kind: TransformKind, content: JSONContent) => {
      const title = page.title.trim() || t('common.untitled');
      void useWorkspace
        .getState()
        .create('document', page.id, {
          title: t(`diagram.ai.transform.pageTitle.${kind}`, { title }),
          icon: kind === 'tasks' ? '✅' : '📝',
          content,
        })
        .then(() => toast(t('diagram.ai.transform.created'), 'success'))
        .catch((error: unknown) => toast(describeError(error), 'error'));
    },
    [page.id, page.title, t],
  );
  // Version plus récente ou contenu illisible : rien n'est affiché en écriture, rien n'est remplacé.
  if (!read.ok)
    return (
      <p className={`dg-message${read.reason === 'invalid' ? ' error' : ''}`} role="alert">
        {t(read.reason === 'invalid' ? 'diagram.invalid' : 'diagram.newer')}
      </p>
    );
  if (awaiting === null) return null;
  return (
    <>
      {awaiting && (
        <AwaitingJournalNotice
          pageId={page.id}
          title={page.title}
          message={t('diagram.awaiting')}
        />
      )}
      <ReactFlowProvider>
        <Editor initial={read.diagram} readOnly={awaiting} onSave={save} onTransform={transform} />
      </ReactFlowProvider>
    </>
  );
}

/**
 * Canevas d'édition seul, pour un diagramme qui ne vit pas dans une page Diagramme (bloc
 * diagramme d'un document, #123). `onSave` reçoit chaque version (sauvegarde à la charge de
 * l'appelant).
 */
export function DiagramCanvas({
  initial,
  onSave,
  onTransform,
  transformLabel,
}: {
  initial: DiagramContent;
  onSave: (diagram: DiagramContent) => void;
  onTransform?: (kind: TransformKind, content: JSONContent) => void;
  transformLabel?: string;
}) {
  return (
    <ReactFlowProvider>
      <Editor
        initial={initial}
        readOnly={false}
        onSave={onSave}
        onTransform={onTransform}
        transformLabel={transformLabel}
      />
    </ReactFlowProvider>
  );
}
