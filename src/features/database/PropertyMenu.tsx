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
import { Popover } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { FUNCTIONS_HELP } from '@/lib/formula';
import { useDatabase } from './context';
import { REMINDER_LABELS } from './DatePicker';
import { PROPERTY_ICONS } from './icons';
import { TAG_COLORS, type Property, type PropertyType, type ReminderOffset } from './model';
import {
  deleteOption,
  deleteProperty,
  moveOption,
  moveProperty,
  PROPERTY_LABELS,
  updateOption,
  updateProperty,
  updateView,
} from './ops';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';

const TYPES = Object.keys(PROPERTY_LABELS).filter((t) => t !== 'title') as PropertyType[];

const COLOR_NAMES: Record<string, string> = {
  gray: 'Gris',
  brown: 'Brun',
  orange: 'Orange',
  yellow: 'Jaune',
  green: 'Vert',
  blue: 'Bleu',
  purple: 'Violet',
  pink: 'Rose',
  red: 'Rouge',
};

const COLOR_OPTIONS = TAG_COLORS.map((value) => ({ value, label: COLOR_NAMES[value] }));
const TYPE_OPTIONS = TYPES.map((value) => ({ value, label: PROPERTY_LABELS[value] }));
const NUMBER_FORMATS: { value: NonNullable<Property['numberFormat']>; label: string }[] = [
  { value: 'number', label: 'Nombre' },
  { value: 'currency', label: 'Monétaire (€)' },
  { value: 'percent', label: 'Pourcentage' },
];
const REMINDER_OPTIONS = (Object.entries(REMINDER_LABELS) as [ReminderOffset, string][]).map(
  ([value, label]) => ({ value, label }),
);

/** Liste éditable des options d'une sélection : nom, couleur, ordre, état « terminé ». */
export function OptionsEditor({ property }: { property: Property }) {
  const { change } = useDatabase();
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
            title="Couleur"
            aria-label="Couleur"
            onChange={(color) => change((db) => updateOption(db, property.id, o.id, { color }))}
            options={COLOR_OPTIONS}
          />
          {property.type === 'select' && (
            <button
              className={`icon-btn small${o.done ? ' active' : ''}`}
              title="Cette option signifie « terminé » (rappels, agenda)"
              onClick={() => change((db) => updateOption(db, property.id, o.id, { done: !o.done }))}
            >
              <CheckCircle2 size={13} />
            </button>
          )}
          <button
            className="icon-btn small"
            title="Monter"
            disabled={index === 0}
            onClick={() => change((db) => moveOption(db, property.id, o.id, -1))}
          >
            <ChevronUp size={13} />
          </button>
          <button
            className="icon-btn small"
            title="Descendre"
            disabled={index === options.length - 1}
            onClick={() => change((db) => moveOption(db, property.id, o.id, 1))}
          >
            <ChevronDown size={13} />
          </button>
          <button
            className="icon-btn small"
            title="Supprimer l'option"
            onClick={() => change((db) => deleteOption(db, property.id, o.id))}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {!options.length && (
        <p className="faint">Aucune option : elles se créent en tapant dans une cellule.</p>
      )}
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
            aria-label="Type"
            onChange={(type) => change((d) => updateProperty(d, property.id, { type }))}
            options={TYPE_OPTIONS}
          />
        )}
      </div>

      {(property.type === 'select' || property.type === 'multiSelect') && (
        <>
          <div className="menu-label">{property.type === 'select' ? 'Options' : 'Étiquettes'}</div>
          <OptionsEditor property={property} />
        </>
      )}

      {property.type === 'number' && (
        <label className="field padded-field">
          <span>Format</span>
          <Select
            value={property.numberFormat ?? 'number'}
            aria-label="Format"
            onChange={(numberFormat) =>
              change((d) => updateProperty(d, property.id, { numberFormat }))
            }
            options={NUMBER_FORMATS}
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
            Inclure l'heure
          </label>
          <label className="field">
            <span>Rappel</span>
            <Select
              value={property.reminder ?? 'none'}
              aria-label="Rappel"
              onChange={(reminder) => change((d) => updateProperty(d, property.id, { reminder }))}
              options={REMINDER_OPTIONS}
            />
          </label>
        </div>
      )}

      {property.type === 'formula' && (
        <label className="field padded-field">
          <span>Formule</span>
          <textarea
            className="input mono"
            rows={2}
            defaultValue={property.formula}
            placeholder={'prop("Prix") * prop("Quantité")'}
            onBlur={(e) =>
              change((d) => updateProperty(d, property.id, { formula: e.target.value }))
            }
          />
          <small className="faint">
            Référencez une colonne avec prop("Nom"). Fonctions :{' '}
            {FUNCTIONS_HELP.slice(0, 8)
              .map((f) => f.name)
              .join(', ')}
            …
          </small>
        </label>
      )}

      <MenuSeparator />
      <MenuItem
        icon={<ArrowUp size={14} />}
        label="Trier par ordre croissant"
        onClick={run(() =>
          change((d) =>
            updateView(d, view.id, { sorts: [{ propertyId: property.id, direction: 'asc' }] }),
          ),
        )}
      />
      <MenuItem
        icon={<ArrowDown size={14} />}
        label="Trier par ordre décroissant"
        onClick={run(() =>
          change((d) =>
            updateView(d, view.id, { sorts: [{ propertyId: property.id, direction: 'desc' }] }),
          ),
        )}
      />
      <MenuItem
        icon={<ArrowLeft size={14} />}
        label="Déplacer à gauche"
        disabled={index <= 0}
        onClick={() => change((d) => moveProperty(d, property.id, -1))}
      />
      <MenuItem
        icon={<ArrowRight size={14} />}
        label="Déplacer à droite"
        disabled={index >= db.properties.length - 1}
        onClick={() => change((d) => moveProperty(d, property.id, 1))}
      />
      {!isTitle && (
        <MenuItem
          icon={<EyeOff size={14} />}
          label="Masquer dans cette vue"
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
            label="Supprimer la propriété"
            danger
            onClick={run(() => {
              void askConfirm({
                title: `Supprimer la propriété « ${property.name} » ?`,
                message: 'Ses valeurs sont supprimées de toutes les lignes.',
                confirmLabel: 'Supprimer',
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
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="menu-label">Nouvelle propriété</div>
      {TYPES.map((type) => {
        const Icon = PROPERTY_ICONS[type];
        return (
          <MenuItem
            key={type}
            icon={<Icon size={14} />}
            label={PROPERTY_LABELS[type]}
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
