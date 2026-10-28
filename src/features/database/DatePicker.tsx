import { Bell } from 'lucide-react';
import { Popover } from '@/components/Popover';
import { isoDate } from '@/lib/time';
import type { Property, ReminderOffset } from './model';
import { updateProperty } from './ops';
import { useDatabase } from './context';

export const REMINDER_LABELS: Record<ReminderOffset, string> = {
  none: 'Aucun rappel',
  '0': "À l'heure de l'échéance",
  '5': '5 minutes avant',
  '15': '15 minutes avant',
  '60': '1 heure avant',
  '1440': '1 jour avant',
};

interface DatePickerProps {
  property: Property;
  value: string | null;
  anchor: HTMLElement | null;
  onClose: () => void;
  onChange: (value: string | null) => void;
}

function shiftDays(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

/** Saisie d'une date (avec heure en option) et réglage du rappel de la propriété. */
export function DatePicker({ property, value, anchor, onClose, onChange }: DatePickerProps) {
  const { change } = useDatabase();
  const withTime = !!property.withTime;
  const time = value?.includes('T') ? value.slice(11, 16) : '09:00';
  const setDay = (day: string) => onChange(withTime ? `${day}T${time}` : day);

  return (
    <Popover anchor={anchor} onClose={onClose} className="date-picker padded">
      <input
        className="input"
        type={withTime ? 'datetime-local' : 'date'}
        value={
          value
            ? withTime
              ? value.includes('T')
                ? value
                : `${value}T09:00`
              : value.slice(0, 10)
            : ''
        }
        onChange={(e) => onChange(e.target.value || null)}
      />
      <div className="date-shortcuts">
        <button className="chip" onClick={() => setDay(shiftDays(0))}>
          Aujourd'hui
        </button>
        <button className="chip" onClick={() => setDay(shiftDays(1))}>
          Demain
        </button>
        <button className="chip" onClick={() => setDay(shiftDays(7))}>
          Dans une semaine
        </button>
      </div>
      <label className="date-option">
        <input
          type="checkbox"
          checked={withTime}
          onChange={(e) =>
            change((db) => updateProperty(db, property.id, { withTime: e.target.checked }))
          }
        />
        Inclure l'heure
      </label>
      <label className="field">
        <span>
          <Bell size={12} /> Rappel pour « {property.name} »
        </span>
        {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
        <select
          className="select"
          value={property.reminder ?? 'none'}
          onChange={(e) =>
            change((db) =>
              updateProperty(db, property.id, { reminder: e.target.value as ReminderOffset }),
            )
          }
        >
          {Object.entries(REMINDER_LABELS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {value && (
        <button className="btn small ghost" onClick={() => onChange(null)}>
          Effacer la date
        </button>
      )}
    </Popover>
  );
}
