import { ChevronRight, PanelLeftClose, PanelLeftOpen, Search, Type } from 'lucide-react';
import { memo, useMemo, useState, type DragEvent } from 'react';
import { useT } from '@/i18n';
import { shapeLabel } from './labels';
import { CATEGORIES, SHAPE_DRAG_TYPE, SHAPE_IDS, shapeDef, type ShapeId } from './library';
import { rememberShape, setLibraryOpen, toggleCategory, useLibraryState } from './recentShapes';
import { shapeGeometry } from './shapes';
import { foldedIncludes, foldQuery } from '@/lib/fold';
import './shapePalette.css';

// Type de donnée d'un glisser-déposer de forme vers le canevas : défini avec la bibliothèque,
// pour qu'un canevas le lise sans charger ce panneau.
export { SHAPE_DRAG_TYPE };

/** Aperçu d'une forme (même géométrie que sur le canevas, réduite à la vignette). */
const ShapeIcon = memo(function ShapeIcon({ shape }: { shape: ShapeId }) {
  const def = shapeDef(shape);
  if (shape === 'text')
    return <Type size={22} strokeWidth={1.6} aria-hidden className="dg-icon-picto" />;
  if (def.layout === 'icon' && def.icon) {
    const Icon = def.icon;
    return <Icon size={24} strokeWidth={1.6} aria-hidden className="dg-icon-picto" />;
  }
  const g = shapeGeometry(shape, def.width, def.height);
  const sections = def.layout === 'compartments';
  return (
    <svg
      viewBox={`-2 -2 ${def.width + 4} ${def.height + 4}`}
      width={34}
      height={26}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
      className="dg-icon"
    >
      <path
        className={`dg-outline${g.ghost ? ' ghost' : ''}${g.dashed ? ' dashed' : ''}`}
        d={g.outline}
      />
      {g.solid && <path className="dg-solid" d={g.solid} />}
      {g.detail && <path className="dg-detail" d={g.detail} />}
      {sections && (
        <path
          className="dg-detail"
          d={`M0,${def.height / 3} H${def.width} M0,${(def.height * 2) / 3} H${def.width}`}
        />
      )}
    </svg>
  );
});

interface TileProps {
  shape: ShapeId;
  label: string;
  addLabel: string;
  onAdd: (shape: ShapeId) => void;
}

const ShapeTile = memo(function ShapeTile({ shape, label, addLabel, onAdd }: TileProps) {
  const drag = (event: DragEvent) => {
    event.dataTransfer.setData(SHAPE_DRAG_TYPE, shape);
    event.dataTransfer.effectAllowed = 'copy';
  };
  return (
    <button
      type="button"
      className="dg-palette-item"
      title={label}
      aria-label={addLabel}
      draggable
      onDragStart={drag}
      onClick={() => {
        rememberShape(shape);
        onAdd(shape);
      }}
    >
      <ShapeIcon shape={shape} />
    </button>
  );
});

/**
 * Bibliothèque des formes, façon Visio / draw.io : recherche, formes récentes, catégories
 * repliables par type de diagramme. Un clic ajoute la forme au centre de la vue (et ouvre la
 * saisie de son texte) ; un glisser la pose où on la lâche.
 *
 * `embedded` : posée dans un panneau de la coque (onglet Insérer d'un tableau blanc, ADR 0023
 * § 7) plutôt qu'à côté d'un canevas. Elle ne se replie pas (le panneau a déjà ses onglets) et
 * n'affiche pas de phrase d'aide en permanence (docs/UI.md § 3).
 */
export const ShapePalette = memo(function ShapePalette({
  onAdd,
  embedded = false,
}: {
  onAdd: (shape: ShapeId) => void;
  embedded?: boolean;
}) {
  const t = useT();
  const { recent, open, panelOpen } = useLibraryState();
  const [query, setQuery] = useState('');

  const labels = useMemo(() => new Map(SHAPE_IDS.map((id) => [id, shapeLabel(t, id)])), [t]);
  const found = useMemo(() => {
    const q = foldQuery(query);
    return q ? SHAPE_IDS.filter((id) => foldedIncludes(labels.get(id) ?? id, q)) : null;
  }, [query, labels]);

  const tiles = (shapes: readonly ShapeId[]) => (
    <div className="dg-palette-grid">
      {shapes.map((shape) => (
        <ShapeTile
          key={shape}
          shape={shape}
          label={labels.get(shape) ?? shape}
          addLabel={t('diagram.addShape', { shape: labels.get(shape) ?? shape })}
          onAdd={onAdd}
        />
      ))}
    </div>
  );

  if (!panelOpen && !embedded)
    return (
      <div className="dg-palette collapsed">
        <button
          type="button"
          className="icon-btn dg-tool"
          title={t('diagram.showLibrary')}
          aria-label={t('diagram.showLibrary')}
          aria-expanded={false}
          onClick={() => setLibraryOpen(true)}
        >
          <PanelLeftOpen size={17} aria-hidden />
        </button>
      </div>
    );

  return (
    <aside className={`dg-palette${embedded ? ' embedded' : ''}`} aria-label={t('diagram.library')}>
      <div className="dg-palette-head">
        <label className="dg-palette-search">
          <Search size={14} aria-hidden />
          <input
            type="search"
            className="input"
            placeholder={t('diagram.searchShapes')}
            aria-label={t('diagram.searchShapes')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
          />
        </label>
        {!embedded && (
          <button
            type="button"
            className="icon-btn dg-tool"
            title={t('diagram.hideLibrary')}
            aria-label={t('diagram.hideLibrary')}
            aria-expanded
            onClick={() => setLibraryOpen(false)}
          >
            <PanelLeftClose size={17} aria-hidden />
          </button>
        )}
      </div>
      <div className="dg-palette-scroll">
        {found ? (
          found.length ? (
            tiles(found)
          ) : (
            <p className="dg-palette-empty">{t('diagram.noShape')}</p>
          )
        ) : (
          <>
            {recent.length > 0 && (
              <section className="dg-palette-section">
                <h3 className="dg-palette-title static">{t('diagram.recent')}</h3>
                {tiles(recent)}
              </section>
            )}
            {CATEGORIES.map((category) => {
              const expanded = open.includes(category.id);
              const id = `dg-category-${category.id}`;
              return (
                <section key={category.id} className="dg-palette-section">
                  <h3 className="dg-palette-title">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={id}
                      onClick={() => toggleCategory(category.id)}
                    >
                      <ChevronRight size={14} aria-hidden className="chevron" />
                      {t(`diagram.categories.${category.id}`)}
                      <span className="count">{category.shapes.length}</span>
                    </button>
                  </h3>
                  {expanded && <div id={id}>{tiles(category.shapes)}</div>}
                </section>
              );
            })}
          </>
        )}
      </div>
      {!embedded && <p className="dg-palette-hint">{t('diagram.dragHint')}</p>}
    </aside>
  );
});
