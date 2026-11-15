import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Calculator, CircleHelp } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  evaluateExpression,
  formatValue,
  FUNCTIONS_HELP,
  isError,
  localizeFormula,
  normalizeInline,
} from '@/lib/formula';
import { useT } from '@/i18n';
import { useLanguageStore } from '@/store/language';

/** Une entrée par fonction (nom français en premier), sans `prop()` réservée aux bases. */
const FUNCTIONS = FUNCTIONS_HELP.filter(
  (f, i, all) => f.name !== 'PROP' && all.findIndex((g) => g.description === f.description) === i,
);

/** Opérateur affiché → texte inséré (espacé pour rester lisible). */
const OPERATORS: [string, string][] = [
  ['+', ' + '],
  ['−', ' - '],
  ['×', ' * '],
  ['÷', ' / '],
  ['^', ' ^ '],
  ['%', ' %'],
  ['(', '('],
  [')', ')'],
  [';', '; '],
];

const EXAMPLES = [
  { expr: '1250 * 12', label: 'multiply' },
  { expr: '(100 + 20) * 1,2', label: 'decimals' },
  { expr: '80 * 15 %', label: 'percent' },
  { expr: 'SOMME(4; 8; 15)', label: 'sum' },
  { expr: 'ARRONDI(10 / 3; 2)', label: 'round' },
  { expr: 'SI(5 > 3; "✓"; "✗")', label: 'condition' },
  { expr: 'JOURS("2026-12-25"; AUJOURDHUI())', label: 'days' },
] as const;

/** Compare sans tenir compte de la casse ni des accents. */
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase();

/** Nom de fonction en cours de saisie juste avant le curseur. */
function wordBefore(value: string, caret: number): string {
  return /[A-Za-zÀ-ÿ.]+$/.exec(value.slice(0, caret))?.[0] ?? '';
}

/** Vue du bloc : saisie de l'expression, autocomplétion, aide et résultat recalculé à chaque frappe. */
function CalcView({ node, updateAttributes, selected }: NodeViewProps) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const expr = String(node.attrs.expr ?? '');
  const result = expr.trim() ? evaluateExpression(normalizeInline(expr)) : null;
  const error = isError(result);
  const input = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(expr.length);
  const [active, setActive] = useState(0);
  const [helpOpen, setHelpOpen] = useState(!expr);
  const [search, setSearch] = useState('');

  // Bloc tout juste inséré (vide et sélectionné) : on peut taper la formule directement.
  useEffect(() => {
    if (!expr && selected) input.current?.focus();
    // Uniquement à l'insertion du bloc.
  }, []);

  const word = wordBefore(expr, caret);
  const suggestions = useMemo(() => {
    if (!word) return [];
    const typed = fold(word);
    return FUNCTIONS_HELP.filter(
      (f) => f.name !== 'PROP' && fold(f.name).startsWith(typed) && fold(f.name) !== typed,
    ).slice(0, 6);
  }, [word]);

  /** Remplace `[from, to)` par `text` et place le curseur après. */
  const insert = (text: string, from = caret, to = caret) => {
    const next = expr.slice(0, from) + text + expr.slice(to);
    updateAttributes({ expr: next });
    const position = from + text.length;
    setCaret(position);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(position, position);
    });
  };

  const complete = (name: string) => insert(`${name}(`, caret - word.length, caret);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Les touches restent dans le champ au lieu de piloter l'éditeur.
    event.stopPropagation();
    if (!suggestions.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + suggestions.length) % suggestions.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      complete(suggestions[Math.min(active, suggestions.length - 1)].name);
    }
  };

  const listed = FUNCTIONS.filter(
    (f) => !search || fold(`${f.name} ${f.description}`).includes(fold(search)),
  );

  return (
    <NodeViewWrapper className={`calc-block${selected ? ' selected' : ''}`} data-calc="">
      <div className="calc-row">
        <Calculator size={15} className="calc-icon" />
        <input
          ref={input}
          className="calc-input"
          value={expr}
          placeholder={t('editor.calc.placeholder')}
          spellCheck={false}
          onChange={(e) => {
            updateAttributes({ expr: e.target.value });
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setActive(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
        />
        {/* Pendant la saisie d'un nom de fonction, l'erreur #NAME? n'apporte rien. */}
        <span
          className={`calc-result${error ? ' error' : ''}`}
          title={error ? result.message : undefined}
        >
          {result === null || (error && suggestions.length) ? '' : `= ${formatValue(result)}`}
        </span>
        <button
          className={`calc-help-toggle${helpOpen ? ' active' : ''}`}
          title={t('editor.calc.help')}
          aria-expanded={helpOpen}
          onClick={() => setHelpOpen((o) => !o)}
        >
          <CircleHelp size={15} />
        </button>
      </div>

      {suggestions.length > 0 && (
        <div className="calc-suggestions" role="listbox">
          {suggestions.map((f, i) => (
            <button
              key={f.name}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => complete(f.name)}
            >
              <code>{f.signature}</code>
              <span>{f.description}</span>
            </button>
          ))}
        </div>
      )}

      <AnimatePresence initial={false}>
        {helpOpen && (
          <motion.div
            className="calc-help"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
          >
            <div className="calc-help-inner">
              <section>
                <h4>{t('editor.calc.operators')}</h4>
                <div className="calc-chips">
                  {OPERATORS.map(([label, text]) => (
                    <button key={label} onClick={() => insert(text)}>
                      {label}
                    </button>
                  ))}
                </div>
                <h4>{t('editor.calc.examples')}</h4>
                <div className="calc-examples">
                  {EXAMPLES.map(({ expr: example, label }) => ({
                    // Noms des fonctions dans la langue de l'interface (`SOMME` / `SUM`).
                    expr: localizeFormula(example, language !== 'fr'),
                    label,
                  })).map((e) => (
                    <button
                      key={e.expr}
                      title={t('editor.calc.useExample')}
                      onClick={() => insert(e.expr, 0, expr.length)}
                    >
                      <code>{e.expr}</code>
                      <span>{t(`editor.calc.example.${e.label}`)}</span>
                    </button>
                  ))}
                </div>
                <p className="calc-tip">
                  {t('editor.calc.tipBefore')} <kbd className="kbd">12 × 3 =</kbd>{' '}
                  {t('editor.calc.tipAfter')}
                </p>
              </section>
              <section>
                <h4>
                  {t('editor.calc.functions')} <span className="faint">({FUNCTIONS.length})</span>
                </h4>
                <input
                  className="input calc-search"
                  placeholder={t('editor.calc.searchFunction')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                />
                <div className="calc-functions">
                  {listed.map((f) => (
                    <button
                      key={f.name}
                      title={t('editor.actions.insert')}
                      onClick={() => insert(`${f.name}(`)}
                    >
                      <code>{f.signature}</code>
                      <span>{f.description}</span>
                    </button>
                  ))}
                  {!listed.length && <p className="faint">{t('editor.calc.noFunction')}</p>}
                </div>
              </section>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </NodeViewWrapper>
  );
}

/** Bloc de calcul : une formule (syntaxe tableur) évaluée en direct. */
export const CalcBlock = Node.create({
  name: 'calc',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return { expr: { default: '' } };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-calc]',
        getAttrs: (el) => ({ expr: (el as HTMLElement).getAttribute('data-expr') ?? '' }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-calc': '', 'data-expr': node.attrs.expr }),
      node.attrs.expr,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalcView);
  },
});
