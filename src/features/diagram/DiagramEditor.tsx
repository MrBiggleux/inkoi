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
  type EdgeChange,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useT, type Translate } from '@/i18n';
import type { Page } from '@/lib/types';
import { usePageSaver } from '@/store/workspace';
import type { DiagramContent, DiagramNode, ShapeKind, Side } from './model';
import { addNode, connect, GRID, readDiagram, removeItems, updateNodes, visibleEdges } from './ops';
import { toFlowEdge } from './flow';
import { ShapePalette } from './ShapePalette';
import { ShapeNode, type ShapeData, type ShapeFlowNode } from './ShapeNode';
import './diagram.css';

const NODE_TYPES = { shape: ShapeNode };

/**
 * Nœuds React Flow déjà construits, par forme du modèle : une forme inchangée (même objet) garde
 * son nœud, et `ShapeNode` (memo) ne se redessine pas. La `WeakMap` oublie les formes disparues.
 */
const FLOW_NODES = new WeakMap<DiagramNode, { key: unknown[]; node: ShapeFlowNode }>();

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

interface EditorProps {
  initial: DiagramContent;
  readOnly: boolean;
  onSave: (diagram: DiagramContent) => void;
}

function Editor({ initial, readOnly, onSave }: EditorProps) {
  const t = useT();
  const flow = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const [diagram, setDiagram] = useState(initial);
  const current = useRef(initial);
  const [selectedNodes, setSelectedNodes] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(() => new Set());
  const [editing, setEditing] = useState<string | null>(null);

  /** Applique un changement au diagramme et l'enregistre (sauvegarde retardée). */
  const commit = useCallback(
    (update: (d: DiagramContent) => DiagramContent) => {
      const next = update(current.current);
      if (next === current.current) return;
      current.current = next;
      setDiagram(next);
      if (!readOnly) onSave(next);
    },
    [onSave, readOnly],
  );

  const onText = useCallback(
    (id: string, text: string) => commit((d) => updateNodes(d, [id], { text })),
    [commit],
  );
  const onEditEnd = useCallback(() => setEditing(null), []);

  const nodes = useMemo(
    () =>
      diagram.nodes.map((n: DiagramNode) => {
        const isEditing = editing === n.id;
        const isSelected = selectedNodes.has(n.id);
        const key = [isEditing, isSelected, readOnly, onText, onEditEnd, t];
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
          ariaLabel: t('diagram.nodeLabel', {
            shape: t(`diagram.shapes.${n.shape}`),
            text: n.text || t('diagram.emptyText'),
          }),
          data: { node: n, editing: isEditing, readOnly, onText, onEditEnd } satisfies ShapeData,
        };
        FLOW_NODES.set(n, { key, node });
        return node;
      }),
    [diagram.nodes, editing, selectedNodes, readOnly, onText, onEditEnd, t],
  );

  const edges = useMemo(
    () => visibleEdges(diagram).map((e) => toFlowEdge(e, selectedEdges.has(e.id))),
    [diagram, selectedEdges],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<ShapeFlowNode>[]) => {
      const removed = changes.flatMap((c) => (c.type === 'remove' ? [c.id] : []));
      if (removed.length) commit((d) => removeItems(d, removed));
      if (changes.some((c) => c.type === 'select')) {
        const applied = applyNodeChanges(changes, nodes);
        setSelectedNodes(new Set(applied.filter((n) => n.selected).map((n) => n.id)));
      }
      const moves = changes.flatMap((c) => (c.type === 'position' && c.position ? [c] : []));
      if (moves.length)
        commit((d) =>
          updateNodes(
            d,
            moves.map((m) => m.id),
            (n) => {
              const move = moves.find((m) => m.id === n.id)!;
              return { x: move.position!.x, y: move.position!.y };
            },
          ),
        );
    },
    [commit, nodes],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removed = changes.flatMap((c) => (c.type === 'remove' ? [c.id] : []));
      if (removed.length) commit((d) => removeItems(d, [], removed));
      if (changes.some((c) => c.type === 'select')) {
        const applied = applyEdgeChanges(changes, edges);
        setSelectedEdges(new Set(applied.filter((e) => e.selected).map((e) => e.id)));
      }
    },
    [commit, edges],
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
        const [next, node] = addNode(d, shape, point.x, point.y, shape === 'text' ? '' : '');
        id = node.id;
        return next;
      });
      setSelectedNodes(new Set([id]));
      setSelectedEdges(new Set());
      setEditing(id);
    },
    [commit, flow],
  );

  const onDoubleClick = (event: MouseEvent) => {
    if (readOnly) return;
    const target = event.target as HTMLElement;
    if (target.closest('.react-flow__node')) {
      const id = target.closest('.react-flow__node')?.getAttribute('data-id');
      if (id) setEditing(id);
      return;
    }
    if (!target.classList.contains('react-flow__pane')) return;
    add('rounded', flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  const onMoveEnd = useCallback(
    (_: unknown, viewport: Viewport) =>
      commit((d) =>
        d.viewport.x === viewport.x &&
        d.viewport.y === viewport.y &&
        d.viewport.zoom === viewport.zoom
          ? d
          : { ...d, viewport },
      ),
    [commit],
  );

  return (
    <div className="dg-editor-shell">
      {!readOnly && <ShapePalette onAdd={(shape) => add(shape)} />}
      <div
        ref={wrapper}
        className="dg-canvas"
        role="application"
        aria-label={t('diagram.canvas')}
        onDoubleClick={onDoubleClick}
        onKeyDown={(event) => {
          // Entrée sur une forme sélectionnée : modifier son texte.
          if (event.key === 'Enter' && !editing && selectedNodes.size === 1 && !readOnly) {
            const [id] = selectedNodes;
            if ((event.target as HTMLElement).tagName !== 'TEXTAREA') {
              event.preventDefault();
              setEditing(id);
            }
          }
        }}
      >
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
          deleteKeyCode={readOnly || editing ? null : ['Delete', 'Backspace']}
          nodesDraggable={!readOnly && !editing}
          nodesConnectable={!readOnly}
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
        </ReactFlow>
        {diagram.nodes.length === 0 && !readOnly && (
          <p className="dg-empty">{t('diagram.empty')}</p>
        )}
      </div>
    </div>
  );
}

/** Page Diagramme : organigrammes et flux sur un canevas (React Flow, ADR 0008). */
export function DiagramEditor({ page }: { page: Page }) {
  const t = useT();
  const read = useMemo(() => readDiagram(page.content), [page.content]);
  const save = usePageSaver<DiagramContent>(page, 400);
  // Version plus récente ou contenu illisible : rien n'est affiché en écriture, rien n'est remplacé.
  if (!read.ok)
    return (
      <p className={`dg-message${read.reason === 'invalid' ? ' error' : ''}`} role="alert">
        {t(read.reason === 'invalid' ? 'diagram.invalid' : 'diagram.newer')}
      </p>
    );
  return (
    <ReactFlowProvider>
      <Editor initial={read.diagram} readOnly={false} onSave={save} />
    </ReactFlowProvider>
  );
}
