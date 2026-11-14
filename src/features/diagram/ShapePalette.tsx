import { memo } from 'react';
import { useT } from '@/i18n';
import type { ShapeKind } from './model';
import { SHAPES } from './ops';
import { shapeGeometry } from './shapes';

/** Aperçu d'une forme pour la palette (même géométrie que sur le canevas). */
function ShapeIcon({ shape }: { shape: ShapeKind }) {
  const geometry = shapeGeometry(shape, 30, 22);
  return (
    <svg width={30} height={22} aria-hidden className={`dg-icon shape-${shape}`}>
      <path className="dg-outline" d={geometry.outline} />
      {geometry.detail && <path className="dg-detail" d={geometry.detail} />}
      {shape === 'text' && (
        <text x={15} y={16} textAnchor="middle">
          T
        </text>
      )}
    </svg>
  );
}

/**
 * Palette des formes : un clic ajoute la forme au centre de la vue (et ouvre la saisie de son
 * texte), comme les gabarits de Visio ou draw.io.
 */
export const ShapePalette = memo(function ShapePalette({
  onAdd,
}: {
  onAdd: (shape: ShapeKind) => void;
}) {
  const t = useT();
  return (
    <div
      className="dg-palette"
      role="toolbar"
      aria-label={t('diagram.shapesLabel')}
      aria-orientation="vertical"
    >
      {SHAPES.map((shape) => (
        <button
          key={shape}
          type="button"
          className="dg-palette-item"
          title={t(`diagram.shapes.${shape}`)}
          aria-label={t('diagram.addShape', { shape: t(`diagram.shapes.${shape}`) })}
          onClick={() => onAdd(shape)}
        >
          <ShapeIcon shape={shape} />
        </button>
      ))}
    </div>
  );
});
