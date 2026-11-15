import { Bell } from 'lucide-react';
import { Popover } from '@/components/Popover';
import { isoDate } from '@/lib/time';
import type { Property, ReminderOffset } from './model';
import { updateProperty } from './ops';
import { useDatabase } from './context';
import { Select } from '@/bestiaire/Select';
import { useT } from '@/i18n';
import { REMINDER_KEYS, reminderOptions, translatedLabels } from './labels';

/** Libellés des rappels, dans la langue courante à chaque lecture (lus aussi par l'éditeur). */
export const REMINDER_LABELS: Record<ReminderOffset, string> = translatedLabels(REMINDER_KEYS);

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
  const t = useT();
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
          {t('database.today')}
        </button>
        <button className="chip" onClick={() => setDay(shiftDays(1))}>
          {t('database.datePicker.tomorrow')}
        </button>
        <button className="chip" onClick={() => setDay(shiftDays(7))}>
          {t('database.datePicker.inAWeek')}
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
        {t('database.includeTime')}
      </label>
      <label className="field">
        <span>
          <Bell size={12} /> {t('database.datePicker.reminderFor', { name: property.name })}
        </span>
        <Select
          value={property.reminder ?? 'none'}
          aria-label={t('database.reminder')}
          onChange={(reminder) => change((db) => updateProperty(db, property.id, { reminder }))}
          options={reminderOptions(t)}
        />
      </label>
      {value && (
        <button className="btn small ghost" onClick={() => onChange(null)}>
          {t('database.datePicker.clear')}
        </button>
      )}
    </Popover>
  );
}
