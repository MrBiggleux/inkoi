import { ArrowUpRight, Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { useT } from '@/i18n';
import { useDatabase } from './context';
import type { CellValue, Property, Row } from './model';
import { setCell } from './ops';
import {
  isSelfRelation,
  linkedRows,
  relationIds,
  relationTarget,
  rowTitle,
  toggleRelation,
  useRelationVersion,
} from './relations';
import { RowIcon } from './RowIcon';
import { opener, openPage } from '@/app/pageOpener';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Lignes proposées au plus dans le sélecteur (la recherche affine). */
const PICKER_LIMIT = 50;

/**
 * Cellule d'une relation (#128) : les lignes liées en pastilles, un sélecteur avec recherche pour
 * en ajouter ou en retirer. Une pastille ouvre la ligne (même base) ou la base liée.
 */
export function RelationCell({
  row,
  property,
  readOnly,
}: {
  row: Row;
  property: Property;
  readOnly: boolean;
}) {
  const t = useT();
  const { pageId, db, change, openRow } = useDatabase();
  // Les pastilles suivent l'arrivée et les changements de la base liée.
  useRelationVersion((s) => s.version);
  const picker = useAnchor();
  const value = row.cells[property.id];
  const target = relationTarget(db, property);
  const linked = linkedRows(db, property, value);
  const self = isSelfRelation(property, pageId);
  // Ctrl / ⌘ + clic, clic du milieu : dans un nouvel onglet (#518).
  const open = (id: string, newTab: boolean) => {
    if (self) openRow(id, newTab ? 'tab' : undefined);
    else if (property.relation?.databaseId) openPage(property.relation.databaseId, newTab);
  };
  const set = (next: CellValue) => change((d) => setCell(d, row.id, property.id, next));

  return (
    <>
      <span className="cell-relations">
        {linked.map((r) => {
          const gestures = opener((newTab) => open(r.id, newTab));
          return (
            <button
              key={r.id}
              type="button"
              className="relation-chip"
              title={t('database.relation.open')}
              {...gestures}
              onClick={(e) => {
                // La cellule ne s'ouvre pas en plus.
                e.stopPropagation();
                gestures.onClick(e);
              }}
            >
              <ArrowUpRight size={11} aria-hidden />
              <RowIcon icon={r.icon} size={12} />
              {/* Le nom dans son élément : lui seul se coupe, avec des points de suspension. */}
              <span className="relation-chip-label">
                {(target && rowTitle(target, r)) || t('database.untitled')}
              </span>
            </button>
          );
        })}
        {!readOnly && (
          <button
            type="button"
            className="cell-tags relation-edit"
            aria-label={t('database.relation.edit', { name: property.name })}
            onClick={picker.toggle}
          >
            {!linked.length && (
              <span className="cell-placeholder">
                {target ? t('database.empty') : t('database.relation.loading')}
              </span>
            )}
          </button>
        )}
      </span>
      {!readOnly && picker.anchor && (
        <RelationPicker
          property={property}
          rowId={row.id}
          value={value}
          anchor={picker.anchor}
          onClose={picker.close}
          onChange={set}
        />
      )}
    </>
  );
}

function RelationPicker({
  property,
  rowId,
  value,
  anchor,
  onClose,
  onChange,
}: {
  property: Property;
  rowId: string;
  value: CellValue | undefined;
  anchor: HTMLElement;
  onClose: () => void;
  onChange: (value: CellValue) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const { pageId, db } = useDatabase();
  const target = relationTarget(db, property);
  const selected = new Set(relationIds(value));
  const self = isSelfRelation(property, pageId);
  const candidates = useMemo(() => {
    if (!target) return [];
    const q = normalize(query.trim());
    return target.rows
      .filter((r) => !(self && r.id === rowId))
      .map((r) => ({ id: r.id, title: rowTitle(target, r), icon: r.icon }))
      .filter((r) => !q || normalize(r.title).includes(q))
      .slice(0, PICKER_LIMIT);
  }, [target, query, self, rowId]);
  const toggle = (id: string) => onChange(toggleRelation(value, id));

  return (
    <Popover anchor={anchor} onClose={onClose} className="option-picker relation-picker">
      <input
        className="input"
        autoFocus
        placeholder={t('database.relation.search')}
        aria-label={t('database.relation.search')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && candidates[0]) toggle(candidates[0].id);
        }}
      />
      <div className="option-list" role="listbox" aria-multiselectable>
        {candidates.map((c) => (
          <button
            key={c.id}
            type="button"
            role="option"
            aria-selected={selected.has(c.id)}
            className="menu-item"
            onClick={() => toggle(c.id)}
          >
            <span className="label">
              <RowIcon icon={c.icon} />
              {c.title || t('database.untitled')}
            </span>
            <span className="spacer" />
            {selected.has(c.id) && <Check size={14} />}
          </button>
        ))}
        {!candidates.length && (
          <p className="faint option-empty">
            {target ? t('database.relation.none') : t('database.relation.loading')}
          </p>
        )}
      </div>
      {selected.size > 0 && (
        <button className="btn small ghost option-clear" onClick={() => onChange([])}>
          {t('database.optionPicker.clearAll')}
        </button>
      )}
    </Popover>
  );
}
