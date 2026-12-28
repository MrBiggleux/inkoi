import { Select } from '@/bestiaire/Select';
import { useT, type MessageKey } from '@/i18n';
import type { Drafts, ToolField } from './model';

/** Champs dont le nom est traduit ; un autre garde celui du service. */
const NAMED = new Set([
  'accountId',
  'assignees',
  'body',
  'comment',
  'description',
  'key',
  'labels',
  'number',
  'project',
  'repo',
  'siteId',
  'state',
  'summary',
  'title',
]);

/**
 * Paramètres d'une action de connecteur, d'après son schéma. `asked` : dans le réglage, un champ
 * obligatoire vide sera demandé au clic, l'invite le dit.
 */
export function ToolFields({
  fields,
  drafts,
  invalid,
  asked = false,
  focus,
  onChange,
}: {
  fields: readonly ToolField[];
  drafts: Drafts;
  invalid: readonly string[];
  asked?: boolean;
  /** Champ à qui donner le focus à l'ouverture. */
  focus?: string;
  onChange: (drafts: Drafts) => void;
}) {
  const t = useT();
  return fields.map(({ key, kind, required, description, choices }) => {
    // `accountId` : le compte du service à utiliser, facultatif ; obligatoire, c'est la personne visée
    // (assigner un ticket Jira).
    const known = key === 'accountId' && required ? 'person' : key;
    const name = NAMED.has(key) ? t(`editor.actionButton.fields.${known}` as MessageKey) : key;
    const placeholder =
      asked && required
        ? t('editor.actionButton.askedOnClick')
        : required
          ? undefined
          : t('editor.actionButton.optional');
    const set = (value: string) => onChange({ ...drafts, [key]: value });
    const common = {
      className: 'input',
      value: drafts[key] ?? '',
      placeholder,
      'aria-label': name,
      'aria-invalid': invalid.includes(key) || undefined,
      'data-autofocus': focus === key || undefined,
    };
    return (
      <label key={key} className="field full" title={description || undefined}>
        <span>{name}</span>
        {kind === 'choice' || kind === 'boolean' ? (
          <Select
            className="setting-select wide"
            aria-label={name}
            value={drafts[key] ?? ''}
            options={[
              { value: '', label: placeholder ?? '—' },
              ...(kind === 'boolean'
                ? [
                    { value: 'true', label: t('editor.actionButton.yes') },
                    { value: 'false', label: t('editor.actionButton.no') },
                  ]
                : choices.map((value) => ({ value, label: value }))),
            ]}
            onChange={set}
          />
        ) : kind === 'long' || kind === 'json' ? (
          <textarea {...common} rows={3} onChange={(e) => set(e.target.value)} />
        ) : (
          <input
            {...common}
            inputMode={kind === 'integer' || kind === 'number' ? 'decimal' : undefined}
            onChange={(e) => set(e.target.value)}
          />
        )}
        {invalid.includes(key) && (
          <span className="action-button-error">{t('editor.actionButton.invalid')}</span>
        )}
        {!invalid.includes(key) && kind === 'list' && (
          <span className="hint">{t('editor.actionButton.listHint')}</span>
        )}
      </label>
    );
  });
}
