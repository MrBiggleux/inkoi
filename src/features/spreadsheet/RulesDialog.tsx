import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { SHEET_BAR_COLORS, SHEET_RULE_STYLES, SHEET_SCALES } from '@/features/theme/contentColors';
import { useT, type Translate } from '@/i18n';
import { uid } from '@/lib/id';
import { ruleArea, VALUE_KINDS } from './conditional';
import type { ConditionalRule, RuleKind } from './model';

const KINDS: RuleKind[] = [
  'greater',
  'greaterOrEqual',
  'less',
  'lessOrEqual',
  'between',
  'equal',
  'notEqual',
  'contains',
  'empty',
  'notEmpty',
  'formula',
  'scale',
  'bars',
];

interface Props {
  open: boolean;
  onClose: () => void;
  rules: ConditionalRule[];
  /** Plage proposée pour une nouvelle règle : la sélection. */
  selection: string;
  rows: number;
  cols: number;
  onChange: (rules: ConditionalRule[]) => void;
}

/** Résumé d'une règle dans la liste : « B2:B9 · Supérieur à 100 ». */
function summary(t: Translate, rule: ConditionalRule): string {
  const kind = t(`spreadsheet.rules.kinds.${rule.kind}`);
  if (rule.kind === 'between')
    return `${kind} ${rule.value ?? ''} ${t('spreadsheet.rules.value2')} ${rule.value2 ?? ''}`;
  return VALUE_KINDS.includes(rule.kind) ? `${kind} ${rule.value ?? ''}` : kind;
}

/** Aperçu du style d'une règle (couleurs de contenu en variables locales). */
function Preview({ rule }: { rule: ConditionalRule }) {
  const style =
    rule.kind === 'scale'
      ? { ['--rule-low' as string]: rule.low, ['--rule-high' as string]: rule.high }
      : rule.kind === 'bars'
        ? { ['--rule-bar' as string]: rule.bar }
        : { ['--rule-fill' as string]: rule.fill, ['--rule-ink' as string]: rule.color };
  return (
    <span className={`rule-preview ${rule.kind}`} style={style} aria-hidden>
      {rule.kind === 'scale' || rule.kind === 'bars' ? '' : '123'}
    </span>
  );
}

/**
 * Règles de mise en forme conditionnelle de la feuille : liste ordonnée (la première l'emporte),
 * ajout, modification, ordre et suppression. Tout se fait au clavier.
 */
export function RulesDialog({ open, onClose, rules, selection, rows, cols, onChange }: Props) {
  const t = useT();
  const [editing, setEditing] = useState<ConditionalRule | null>(null);
  const close = () => {
    setEditing(null);
    onClose();
  };
  const move = (index: number, by: number) => {
    const next = [...rules];
    const [rule] = next.splice(index, 1);
    next.splice(index + by, 0, rule);
    onChange(next);
  };
  const save = (rule: ConditionalRule) => {
    const exists = rules.some((r) => r.id === rule.id);
    onChange(exists ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule]);
    setEditing(null);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('spreadsheet.rules.title')}
      closeLabel={t('spreadsheet.rules.close')}
      width={560}
    >
      {editing ? (
        <RuleEditor
          initial={editing}
          rows={rows}
          cols={cols}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <div className="rules">
          <p className="hint">{t('spreadsheet.rules.intro')}</p>
          {rules.length === 0 ? (
            <p className="rules-empty">{t('spreadsheet.rules.empty')}</p>
          ) : (
            <ol className="rules-list">
              {rules.map((rule, index) => (
                <li key={rule.id}>
                  <Preview rule={rule} />
                  <span className="rule-text">
                    <code>{rule.range}</code> {summary(t, rule)}
                  </span>
                  <button
                    className="icon-btn"
                    title={t('spreadsheet.rules.moveUp')}
                    aria-label={t('spreadsheet.rules.moveUp')}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    title={t('spreadsheet.rules.moveDown')}
                    aria-label={t('spreadsheet.rules.moveDown')}
                    disabled={index === rules.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    title={t('spreadsheet.rules.edit')}
                    aria-label={t('spreadsheet.rules.edit')}
                    onClick={() => setEditing(rule)}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    className="icon-btn danger"
                    title={t('spreadsheet.rules.delete')}
                    aria-label={t('spreadsheet.rules.delete')}
                    onClick={() => onChange(rules.filter((r) => r.id !== rule.id))}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ol>
          )}
          <div className="modal-actions">
            <button
              className="btn primary"
              onClick={() =>
                setEditing({
                  id: uid(),
                  range: selection,
                  kind: 'greater',
                  value: '',
                  fill: SHEET_RULE_STYLES[0].fill,
                  color: SHEET_RULE_STYLES[0].color,
                })
              }
            >
              <Plus size={14} /> {t('spreadsheet.rules.add')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function RuleEditor({
  initial,
  rows,
  cols,
  onSave,
  onCancel,
}: {
  initial: ConditionalRule;
  rows: number;
  cols: number;
  onSave: (rule: ConditionalRule) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(initial);
  const update = (patch: Partial<ConditionalRule>) => setDraft((d) => ({ ...d, ...patch }));
  const validRange = ruleArea(draft.range, rows, cols) !== null;
  const needsValue = VALUE_KINDS.includes(draft.kind);

  const setKind = (kind: RuleKind) => {
    const patch: Partial<ConditionalRule> = { kind };
    if (kind === 'scale' && !draft.low)
      Object.assign(patch, { low: SHEET_SCALES[0].low, high: SHEET_SCALES[0].high });
    if (kind === 'bars' && !draft.bar) patch.bar = SHEET_BAR_COLORS[0];
    if (kind !== 'scale' && kind !== 'bars' && !draft.fill && !draft.color)
      Object.assign(patch, { fill: SHEET_RULE_STYLES[0].fill, color: SHEET_RULE_STYLES[0].color });
    update(patch);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!validRange) return;
    // Seuls les champs utiles à la condition choisie sont enregistrés.
    const rule: ConditionalRule = {
      id: draft.id,
      range: draft.range.trim().toUpperCase(),
      kind: draft.kind,
    };
    if (needsValue) rule.value = draft.value ?? '';
    if (draft.kind === 'between') rule.value2 = draft.value2 ?? '';
    if (draft.kind === 'scale') Object.assign(rule, { low: draft.low, high: draft.high });
    else if (draft.kind === 'bars') rule.bar = draft.bar;
    else
      Object.assign(rule, { fill: draft.fill, color: draft.color, bold: draft.bold || undefined });
    onSave(JSON.parse(JSON.stringify(rule)) as ConditionalRule);
  };

  const scale = SHEET_SCALES.find((s) => s.low === draft.low && s.high === draft.high);
  return (
    <form className="rule-editor" onSubmit={submit}>
      <label className="field">
        <span>{t('spreadsheet.rules.range')}</span>
        <input
          className="input mono"
          autoFocus
          value={draft.range}
          placeholder={t('spreadsheet.rules.rangeHint')}
          aria-invalid={!validRange || undefined}
          aria-describedby="rule-range-hint"
          onChange={(e) => update({ range: e.target.value })}
        />
        <span id="rule-range-hint" className={`hint${validRange ? '' : ' error'}`}>
          {validRange ? t('spreadsheet.rules.rangeHint') : t('spreadsheet.rules.invalidRange')}
        </span>
      </label>
      <div className="field">
        <span id="rule-kind">{t('spreadsheet.rules.condition')}</span>
        <Select
          value={draft.kind}
          onChange={setKind}
          aria-label={t('spreadsheet.rules.condition')}
          options={KINDS.map((kind) => ({
            value: kind,
            label: t(`spreadsheet.rules.kinds.${kind}`),
          }))}
        />
      </div>
      {needsValue && (
        <div className="rule-values">
          <label className="field">
            <span>{t('spreadsheet.rules.value')}</span>
            <input
              className={`input${draft.kind === 'formula' ? ' mono' : ''}`}
              value={draft.value ?? ''}
              placeholder={draft.kind === 'formula' ? '=B2>C2' : ''}
              onChange={(e) => update({ value: e.target.value })}
            />
          </label>
          {draft.kind === 'between' && (
            <label className="field">
              <span>{t('spreadsheet.rules.value2')}</span>
              <input
                className="input"
                value={draft.value2 ?? ''}
                onChange={(e) => update({ value2: e.target.value })}
              />
            </label>
          )}
          <p className="hint">
            {t(
              draft.kind === 'formula'
                ? 'spreadsheet.rules.formulaHint'
                : 'spreadsheet.rules.valueHint',
            )}
          </p>
        </div>
      )}

      {draft.kind === 'scale' ? (
        <div className="field">
          <span>{t('spreadsheet.rules.scale')}</span>
          <div
            className="rule-swatches"
            role="radiogroup"
            aria-label={t('spreadsheet.rules.scale')}
          >
            {SHEET_SCALES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={scale?.id === s.id}
                className={`rule-choice${scale?.id === s.id ? ' on' : ''}`}
                onClick={() => update({ low: s.low, high: s.high })}
              >
                <span
                  className="rule-preview scale"
                  style={{ ['--rule-low' as string]: s.low, ['--rule-high' as string]: s.high }}
                  aria-hidden
                />
                {t(`spreadsheet.rules.scales.${s.id}`)}
              </button>
            ))}
          </div>
        </div>
      ) : draft.kind === 'bars' ? (
        <div className="field">
          <span>{t('spreadsheet.rules.barColor')}</span>
          <div
            className="rule-swatches"
            role="radiogroup"
            aria-label={t('spreadsheet.rules.barColor')}
          >
            {SHEET_BAR_COLORS.map((color, i) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={draft.bar === color}
                aria-label={t('spreadsheet.rules.bar', { n: i + 1 })}
                className={`rule-choice${draft.bar === color ? ' on' : ''}`}
                onClick={() => update({ bar: color })}
              >
                <span
                  className="rule-preview bars"
                  style={{ ['--rule-bar' as string]: color }}
                  aria-hidden
                />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="field">
          <span>{t('spreadsheet.rules.style')}</span>
          <div
            className="rule-swatches"
            role="radiogroup"
            aria-label={t('spreadsheet.rules.style')}
          >
            {SHEET_RULE_STYLES.map((s) => {
              const on = draft.fill === s.fill && draft.color === s.color;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`rule-choice${on ? ' on' : ''}`}
                  onClick={() => update({ fill: s.fill, color: s.color })}
                >
                  <span
                    className="rule-preview"
                    style={{ ['--rule-fill' as string]: s.fill, ['--rule-ink' as string]: s.color }}
                    aria-hidden
                  >
                    123
                  </span>
                  {t(`spreadsheet.rules.styles.${s.id}`)}
                </button>
              );
            })}
          </div>
          <label className="rule-check">
            <input
              type="checkbox"
              checked={!!draft.bold}
              onChange={(e) => update({ bold: e.target.checked })}
            />
            {t('spreadsheet.rules.bold')}
          </label>
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          {t('spreadsheet.rules.cancel')}
        </button>
        <button type="submit" className="btn primary" disabled={!validRange}>
          {t('spreadsheet.rules.save')}
        </button>
      </div>
    </form>
  );
}
