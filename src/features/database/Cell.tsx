import { Bell, Check, ExternalLink } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Favicon, LinkHover } from '@/components/LinkCard';
import { useAnchor } from '@/components/Popover';
import { isError } from '@/lib/formula';
import { domainOf, faviconOf, openExternal } from '@/lib/links';
import { parseLocalDate } from '@/lib/time';
import { isRowDone } from './agenda';
import { DatePicker } from './DatePicker';
import type { CellValue, Property, Row } from './model';
import { OptionPicker, Tag } from './OptionPicker';
import { FilesCell } from './FilesCell';
import { RelationCell } from './RelationCell';
import { RowIcon } from './RowIcon';
import { useRelationVersion } from './relations';
import { setCell } from './ops';
import { useDatabase } from './context';
import { usePendingEdit } from '@/lib/hooks';
import { cellText, cellValue, formatDate } from './values';
import { useT } from '@/i18n';
import { useNow } from '@/lib/useNow';

interface CellProps {
  row: Row;
  property: Property;
  /** `compact` : rendu en lecture seule pour les cartes du kanban. */
  variant?: 'table' | 'form' | 'compact';
  /** Champ de texte ouvert en saisie dès l'affichage : le titre d'une ligne tout juste créée. */
  autoEdit?: boolean;
}

const LINK_PREFIX: Partial<Record<Property['type'], (v: string) => string>> = {
  url: (v) => (/^https?:\/\//.test(v) ? v : `https://${v}`),
  email: (v) => `mailto:${v}`,
  phone: (v) => `tel:${v.replace(/\s/g, '')}`,
};

export function DateBadge({
  value,
  property,
  done = false,
}: {
  value: string;
  property: Property;
  done?: boolean;
}) {
  const date = parseLocalDate(value);
  if (!value.includes('T')) date.setHours(23, 59);
  // Une échéance passée n'est « en retard » que si la ligne n'est pas terminée.
  const now = useNow();
  const overdue = !done && date.getTime() < now;
  return (
    <span className={`date-badge${overdue ? ' overdue' : ''}`}>
      {formatDate(value, property.withTime)}
      {property.reminder && property.reminder !== 'none' && <Bell size={11} />}
    </span>
  );
}

/**
 * Champ de saisie d'une cellule de texte ou de nombre. La valeur s'écrit en quittant le champ
 * (clic ailleurs, Entrée) ; Échap l'abandonne.
 *
 * Elle s'écrit aussi quand le champ disparaît sans avoir perdu le focus : le navigateur n'envoie
 * pas de `blur` à un champ que l'on démonte. Deux chemins :
 * - avant de changer de page ou d'onglet, la saisie déclarée en attente (`usePendingEdit`) est
 *   écrite par `flushPendingSaves` (onglet fermé ou changé au clavier, clic du milieu) ;
 * - au démontage, pour tout le reste : ligne sortie de la fenêtre du tableau, accueil ou
 *   bibliothèque, page rechargée, verrou du journal.
 */
function CellInput({
  number,
  value,
  onCommit,
  onEnd,
}: {
  number: boolean;
  value: CellValue;
  onCommit: (value: CellValue) => void;
  /** Saisie terminée ; `byKey` : au clavier, le focus revient alors à la cellule. */
  onEnd: (byKey: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // Valeur d'avant la saisie. `value`, elle, change si la saisie est écrite en cours de route.
  const [original] = useState(value);
  const initial =
    number && typeof original === 'number'
      ? String(original).replace('.', ',')
      : String(original ?? '');
  // Dernier texte écrit, et saisie abandonnée (Échap) : ni l'un ni l'autre ne se réécrit.
  const state = useRef({ written: initial.trim(), cancelled: false });
  // Saisie terminée au clavier (Entrée, Échap).
  const byKey = useRef(false);
  const write = (raw: string) => {
    state.current.written = raw;
    if (number) {
      const n = Number(raw.replace(/\s/g, '').replace(',', '.'));
      onCommit(raw === '' || Number.isNaN(n) ? null : n);
    } else onCommit(raw || null);
  };
  /** Écrit la saisie si elle a changé depuis la dernière écriture. */
  const commit = (field: HTMLInputElement | null) => {
    const raw = field?.value.trim();
    if (raw === undefined || state.current.cancelled || raw === state.current.written) return;
    write(raw);
  };
  usePendingEdit(() => commit(input.current));
  /*
   * Astuce React : au démontage, React détache la ref du champ avant de nettoyer les `useEffect` :
   * `input.current` y vaut déjà `null`, et rien ne s'écrivait. Le champ est donc gardé par
   * l'effet, à son montage. Et le nettoyage est celui d'un `useLayoutEffect` : il passe avant
   * ceux des `useEffect`, donc avant que la vue de la base n'envoie ce qui attendait
   * (`useDebouncedCallback`), et la saisie part dans la même écriture.
   */
  const onUnmount = useRef(commit);
  useLayoutEffect(() => {
    onUnmount.current = commit;
  });
  useLayoutEffect(() => {
    const field = input.current;
    return () => onUnmount.current(field);
  }, []);
  return (
    <input
      ref={input}
      className="cell-input"
      autoFocus
      inputMode={number ? 'decimal' : undefined}
      defaultValue={initial}
      onBlur={(e) => {
        // Quitter le champ écrit la valeur, changée ou non (comme avant ce composant).
        if (!state.current.cancelled) write(e.target.value.trim());
        onEnd(byKey.current);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        byKey.current = true;
        if (e.key === 'Enter') return e.currentTarget.blur();
        // Échap : la saisie est abandonnée, rien ne s'écrit, pas même au démontage.
        state.current.cancelled = true;
        // Déjà écrite en cours de route (synchronisation, autre ligne ouverte : la purge écrit
        // ce qui est tapé) : la valeur d'avant la saisie revient.
        if (state.current.written !== initial.trim()) onCommit(original);
        onEnd(true);
      }}
    />
  );
}

/** Affiche et modifie une cellule selon le type de sa propriété. */
export function Cell({ row, property, variant = 'table', autoEdit = false }: CellProps) {
  const { db, change } = useDatabase();
  const t = useT();
  const [editing, setEditing] = useState(autoEdit);
  // Saisie terminée au clavier (Entrée, Échap) : le focus revient à la cellule, pas à la page.
  const textCell = useRef<HTMLSpanElement>(null);
  const endedByKey = useRef(false);
  useEffect(() => {
    if (editing || !endedByKey.current) return;
    endedByKey.current = false;
    textCell.current?.focus();
  }, [editing]);
  const picker = useAnchor();
  const value = row.cells[property.id] ?? null;
  const set = (next: CellValue) => change((d) => setCell(d, row.id, property.id, next));
  const readOnly = variant === 'compact';

  switch (property.type) {
    case 'checkbox':
      return (
        <button
          className={`cell-check${value === true ? ' on' : ''}`}
          aria-label={property.name}
          aria-pressed={value === true}
          onClick={(e) => {
            e.stopPropagation();
            if (!readOnly) set(value !== true);
          }}
        >
          {value === true && <Check size={12} strokeWidth={3} />}
        </button>
      );

    case 'select':
    case 'multiSelect': {
      const ids = Array.isArray(value) ? value : value ? [String(value)] : [];
      const tags = ids.flatMap((id) => property.options?.filter((o) => o.id === id) ?? []);
      return (
        <>
          <button className="cell-tags" disabled={readOnly} onClick={picker.toggle}>
            {tags.map((o) => (
              <Tag key={o.id} option={o} />
            ))}
            {!tags.length && variant !== 'compact' && (
              <span className="cell-placeholder">{t('database.empty')}</span>
            )}
          </button>
          {!readOnly && (
            <OptionPicker
              property={property}
              value={value as string | string[] | null}
              anchor={picker.anchor}
              onClose={picker.close}
              onChange={(next) => set(next)}
            />
          )}
        </>
      );
    }

    case 'date':
      return (
        <>
          <button className="cell-date" disabled={readOnly} onClick={picker.toggle}>
            {typeof value === 'string' && value ? (
              <DateBadge value={value} property={property} done={isRowDone(db, row)} />
            ) : (
              variant !== 'compact' && (
                <span className="cell-placeholder">{t('database.empty')}</span>
              )
            )}
          </button>
          {!readOnly && (
            <DatePicker
              property={property}
              value={typeof value === 'string' ? value : null}
              anchor={picker.anchor}
              onClose={picker.close}
              onChange={(next) => set(next)}
            />
          )}
        </>
      );

    case 'files':
      return (
        <FilesCell
          value={value}
          readOnly={readOnly}
          compact={variant === 'compact'}
          label={property.name}
          onChange={(next) => set(next)}
        />
      );

    case 'relation':
      return <RelationCell row={row} property={property} readOnly={readOnly} />;

    case 'rollup':
      return <RollupCell row={row} property={property} />;

    case 'formula': {
      const result = cellValue(db, row, property);
      return (
        <span className={`cell-text formula${isError(result) ? ' error' : ''}`}>
          {cellText(db, row, property)}
        </span>
      );
    }

    default: {
      const text = cellText(db, row, property);
      if (editing && !readOnly) {
        return (
          <CellInput
            number={property.type === 'number'}
            value={value}
            onCommit={set}
            onEnd={(byKey) => {
              if (byKey) endedByKey.current = true;
              setEditing(false);
            }}
          />
        );
      }
      const link = LINK_PREFIX[property.type];
      const href = link && text ? link(text) : null;
      const isWeb = property.type === 'url' && !!href;
      return (
        <span
          ref={textCell}
          className={`cell-text${property.type === 'number' ? ' number' : ''}${property.type === 'title' ? ' title' : ''}`}
          onClick={() => !readOnly && setEditing(true)}
          tabIndex={readOnly ? undefined : 0}
          onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}
        >
          {isWeb && <Favicon src={faviconOf(href)} size={13} />}
          {/* Icône de la ligne devant son titre (ADR 0021) ; rien sans icône. */}
          {property.type === 'title' && <RowIcon icon={row.icon} />}
          {text ? (
            isWeb ? (
              <LinkHover url={href}>
                <span className="cell-link-text">{domainOf(href)}</span>
              </LinkHover>
            ) : (
              text
            )
          ) : (
            variant !== 'compact' && (
              <span className="cell-placeholder">
                {t(property.type === 'title' ? 'database.untitled' : 'database.empty')}
              </span>
            )
          )}
          {href && (
            <button
              className="cell-link"
              title={t('database.open')}
              onClick={(e) => {
                e.stopPropagation();
                // Les liens web passent par le navigateur du système ; e-mail et téléphone par leur application.
                void openExternal(href);
              }}
            >
              <ExternalLink size={12} />
            </button>
          )}
        </span>
      );
    }
  }
}

/** Cumul (#128) : calculé sur les lignes liées, suit les changements de la base liée. */
function RollupCell({ row, property }: { row: Row; property: Property }) {
  const { db } = useDatabase();
  useRelationVersion((s) => s.version);
  return <span className="cell-text number">{cellText(db, row, property)}</span>;
}
