import { MarkerType, type Edge } from '@xyflow/react';
import type { DiagramEdge } from './model';

/** Connecteur du modèle → arête React Flow (tracé, flèches, pointillés, teinte). */
export function toFlowEdge(edge: DiagramEdge, selected: boolean): Edge {
  const marker = { type: MarkerType.ArrowClosed, width: 18, height: 18, color: 'var(--dg-edge)' };
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceSide ?? null,
    targetHandle: edge.targetSide ?? null,
    type: edge.path === 'straight' ? 'straight' : edge.path === 'curve' ? 'default' : 'smoothstep',
    label: edge.label || undefined,
    selected,
    markerEnd: edge.arrow === 'none' ? undefined : marker,
    markerStart: edge.arrow === 'both' ? marker : undefined,
    className: `dg-edge${edge.dashed ? ' dashed' : ''}${edge.hue ? ` hue-${edge.hue}` : ''}`,
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 4,
  };
}
