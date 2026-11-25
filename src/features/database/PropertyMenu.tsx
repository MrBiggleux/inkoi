import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  EyeOff,
  Trash2,
  X,
} from 'lucide-react';
import { CURRENCIES, currencyLabel, currencyOf } from './currency';
import { Popover } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { FUNCTIONS_HELP } from '@/lib/formula';
import { useDatabase } from './context';
import { RelationSettings, RollupSettings } from './RelationSettings';
import { reminderOptions } from './labels';
import { PROPERTY_ICONS } from './icons';
import { TAG_COLORS, type Property, type PropertyType, type TagColor } from './model';
import {
  deleteOption,
  deleteProperty,
  moveOption,
  moveProperty,
  PROPERTY_KEYS,
  updateOption,
  updateProperty,
  updateView,
} from './ops';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';
import { useT, type MessageKey, type Translate } from '@/i18n';

const TYPES = Object.keys(PROPERTY_KEYS).filter((type) => type !== 'title') as PropertyType[];

const COLOR_KEYS: Record<TagColor, MessageKey> = {
  gray: 'database.colors.gray',
  brown: 'database.colors.brown',
  orange: 'database.colors.orange',
  yellow: 'database.colors.yellow',
  green: 'database.colors.green',
  blue: 'database.colors.blue',
  purple: 'database.colors.purple',
  pink: 'database.colors.pink',
  red: 'database.colors.red',
};

const NUMBER_FORMAT_KEYS: Record<NonNullable<Property['numberFormat']>, MessageKey> = {
  number: 'database.numberFormats.number',
  currency: 'database.numberFormats.currency',
  percent: 'database.numberFormats.percent',
};

// Listes construites à l'affichage, dans la langue courante.
const colorOptions = (t: Translate) =>
  TAG_COLORS.map((value) => ({ value, label: t(COLOR_KEYS[value]) }));
const typeOptions = (t: Translate) =>
  TYPES.map((value) => ({ value, label: t(PROPERTY_KEYS[value]) }));
const numberFormatOptions = (t: Translate) =>
  (Object.keys(NUMBER_FORMAT_KEYS) as NonNullable<Property['numberFormat']>[]).map((value) => ({
    value,
    label: t(NUMBER_FORMAT_KEYS[value]),
  }));

/** Liste éditable des options d'une sélection : nom, couleur, ordre, état « terminé ». */
export function OptionsEditor({ property }: { property: Property }) {
  const { change } = useDatabase();
  const t = useT();
  const options = property.options ?? [];
  return (
    <div className="options-editor">
      {options.map((o, index) => (
        <div key={o.id} className="option-row">
          <span className="swatch-dot" style={{ ['--hue' as string]: `var(--hue-${o.color})` }} />
          <input
            className="input bare"
            defaultValue={o.name}
            onBlur={(e) =>
              e.target.value.trim() &&
              change((db) => updateOption(db, property.id, o.id, { name: e.target.value.trim() }))
            }
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <Select
            className="color-select"
            value={o.color}
            title={t('database.propertyMenu.color')}
            aria-label={t('database.propertyMenu.color')}
            onChange={(color) => change((db) => updateOption(db, property.id, o.id, { color }))}
            options={colorOptions(t)}
          />
          {property.type === 'select' && (
            <button
              className={`icon-btn small${o.done ? ' active' : ''}`}
              title={t('database.propertyMenu.doneOption')}
              onClick={() => change((db) => updateOption(db, property.id, o.id, { done: !o.done }))}
            >
              <CheckCircle2 size={13} />
            </button>
          )}
          <button
            className="icon-btn small"
            title={t('database.propertyMenu.moveUp')}
            disabled={index === 0}
            onClick={() => change((db) => moveOption(db, property.id, o.id, -1))}
          >
            <ChevronUp size={13} />
          </button>
          <button
            className="icon-btn small"
            title={t('database.propertyMenu.moveDown')}
            disabled={index === options.length - 1}
            onClick={() => change((db) => moveOption(db, property.id, o.id, 1))}
          >
            <ChevronDown size={13} />
          </button>
          <button
            className="icon-btn small"
            title={t('database.propertyMenu.deleteOption')}
            onClick={() => change((db) => deleteOption(db, property.id, o.id))}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {!options.length && <p className="faint">{t('database.propertyMenu.noOptions')}</p>}
    </div>
  );
}

/** Réglages d'une propriété (colonne) : nom, type, options, tri, visibilité. */
export function PropertyMenu({
  property,
  anchor,
  onClose,
}: {
  property: Property;
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const { db, view, change } = useDatabase();
  const t = useT();
  const isTitle = property.type === 'title';
  const index = db.properties.findIndex((p) => p.id === property.id);
  const run = (action: () => void) => () => {
    action();
    onClose();
  };

  return (
    <Popover anchor={anchor} onClose={onClose} className="property-menu">
      <div className="property-menu-head">
        <input
          className="input"
          defaultValue={property.name}
          autoFocus
          onBlur={(e) =>
            e.target.value.trim() &&
            change((d) => updateProperty(d, property.id, { name: e.target.value.trim() }))
          }
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {!isTitle && (
          <Select
            value={property.type}
            aria-label={t('database.propertyMenu.type')}
            onChange={(type) =>
              change((d) =>
                updateProperty(d, property.id, {
                  type,
                  // Relation : vers la base elle-même par défaut ; cumul : sur la première relation.
                  ...(type === 'relation' && !property.relation && { relation: {} }),
                  ...(type === 'rollup' &&
                    !property.rollup && {
                      rollup: {
                        relationId: d.properties.find((p) => p.type === 'relation')?.id ?? '',
                        fn: 'count' as const,
                      },
                    }),
                }),
              )
            }
            options={typeOptions(t)}
          />
        )}
      </div>

      {(property.type === 'select' || property.type === 'multiSelect') && (
        <>
          <div className="menu-label">
            {t(
              property.type === 'select'
                ? 'database.propertyMenu.options'
                : 'database.propertyMenu.tags',
            )}
          </div>
          <OptionsEditor property={property} />
        </>
      )}

      {property.type === 'number' && (
        <label className="field padded-field">
          <span>{t('database.propertyMenu.format')}</span>
          <Select
            value={property.numberFormat ?? 'number'}
            aria-label={t('database.propertyMenu.format')}
            onChange={(numberFormat) =>
              change((d) => updateProperty(d, property.id, { numberFormat }))
            }
            options={numberFormatOptions(t)}
          />
        </label>
      )}

      {property.type === 'number' && property.numberFormat === 'currency' && (
        <label className="field padded-field">
          <span>{t('database.propertyMenu.currency')}</span>
          <Select
            value={currencyOf(property)}
            aria-label={t('database.propertyMenu.currency')}
            onChange={(currency) => change((d) => updateProperty(d, property.id, { currency }))}
            options={CURRENCIES.map((value) => ({ value, label: currencyLabel(value) }))}
          />
        </label>
      )}

      {property.type === 'date' && (
        <div className="padded-field">
          <label className="date-option">
            <input
              type="checkbox"
              checked={!!property.withTime}
              onChange={(e) =>
                change((d) => updateProperty(d, property.id, { withTime: e.target.checked }))
              }
            />
            {t('database.includeTime')}
          </label>
          <label className="field">
            <span>{t('database.reminder')}</span>
            <Select
              value={property.reminder ?? 'none'}
              aria-label={t('database.reminder')}
              onChange={(reminder) => change((d) => updateProperty(d, property.id, { reminder }))}
              options={reminderOptions(t)}
            />
          </label>
        </div>
      )}

      {property.type === 'relation' && <RelationSettings property={property} />}
      {property.type === 'rollup' && <RollupSettings property={property} />}

      {property.type === 'formula' && (
        <label className="field padded-field">
          <span>{t('database.propertyMenu.formula')}</span>
          <textarea
            className="input mono"
            rows={2}
            defaultValue={property.formula}
            placeholder={t('database.propertyMenu.formulaPlaceholder')}
            onBlur={(e) =>
              change((d) => updateProperty(d, property.id, { formula: e.target.value }))
            }
          />
          <small className="faint">
            {t('database.propertyMenu.formulaHelp', {
              functions: FUNCTIONS_HELP.slice(0, 8)
                .map((f) => f.name)
                .join(', '),
            })}
          </small>
        </label>
      )}

      <MenuSeparator />
      <MenuItem
        icon={<ArrowUp size={14} />}
        label={t('database.propertyMenu.sortAsc')}
        onClick={run(() =>
          change((d) =>
            updateView(d, view.id, { sorts: [{ propertyId: property.id, direction: 'asc' }] }),
          ),
        )}
      />
      <MenuItem
        icon={<ArrowDown size={14} />}
        label={t('database.propertyMenu.sortDesc')}
        onClick={run(() =>
          change((d) =>
            updateView(d, view.id, { sorts: [{ propertyId: property.id, direction: 'desc' }] }),
          ),
        )}
      />
      <MenuItem
        icon={<ArrowLeft size={14} />}
        label={t('database.propertyMenu.moveLeft')}
        disabled={index <= 0}
        onClick={() => change((d) => moveProperty(d, property.id, -1))}
      />
      <MenuItem
        icon={<ArrowRight size={14} />}
        label={t('database.propertyMenu.moveRight')}
        disabled={index >= db.properties.length - 1}
        onClick={() => change((d) => moveProperty(d, property.id, 1))}
      />
      {!isTitle && (
        <MenuItem
          icon={<EyeOff size={14} />}
          label={t('database.propertyMenu.hide')}
          onClick={run(() =>
            change((d) =>
              updateView(d, view.id, { hidden: [...(view.hidden ?? []), property.id] }),
            ),
          )}
        />
      )}
      {!isTitle && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<Trash2 size={14} />}
            label={t('database.propertyMenu.deleteProperty')}
            danger
            onClick={run(() => {
              void askConfirm({
                title: t('database.propertyMenu.deleteTitle', { name: property.name }),
                message: t('database.propertyMenu.deleteMessage'),
                confirmLabel: t('database.delete'),
                danger: true,
              }).then((ok) => ok && change((d) => deleteProperty(d, property.id)));
            })}
          />
        </>
      )}
    </Popover>
  );
}

/** Liste des types pour l'ajout d'une propriété. */
export function AddPropertyMenu({
  anchor,
  onClose,
  onAdd,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  onAdd: (type: PropertyType) => void;
}) {
  const t = useT();
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="menu-label">{t('database.propertyMenu.newProperty')}</div>
      {TYPES.map((type) => {
        const Icon = PROPERTY_ICONS[type];
        return (
          <MenuItem
            key={type}
            icon={<Icon size={14} />}
            label={t(PROPERTY_KEYS[type])}
            onClick={() => {
              onAdd(type);
              onClose();
            }}
          />
        );
      })}
    </Popover>
  );
}
