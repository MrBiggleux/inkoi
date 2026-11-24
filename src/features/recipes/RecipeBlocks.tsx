import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Minus, Pause, Pencil, Play, Plus, Square, Timer as TimerIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useLocale, useT } from '@/i18n';
import {
  ingredientLine,
  ingredientsText,
  parseIngredients,
  readIngredients,
  scaleFactor,
} from './ingredients';
import { formatClock, parseDuration, parseSteps, readSteps, type Step } from './steps';
import { remaining, useTimers } from './timers';
import './recipes.css';

/**
 * Blocs Ingrédients et Étapes (D7.5) : des nœuds atomiques dont l'état est dans leurs attributs
 * (repris tels quels par Yjs, cherchés par le cœur, rendus par les exports). Affichage par défaut ;
 * « Modifier » ouvre une saisie libre, une ligne par ingrédient ou par étape.
 *
 * Astuce React : le nombre de personnes choisi et les cases cochées en cuisinant sont un état
 * local (`useState`) : ils ne touchent pas le document, donc ni l'historique ni la
 * synchronisation.
 */

/** Saisie libre d'un bloc : un champ multiligne et ses boutons. */
function Editing({
  label,
  hint,
  initial,
  children,
  onDone,
}: {
  label: string;
  hint: string;
  initial: string;
  children?: ReactNode;
  onDone: (text: string | null) => void;
}) {
  const t = useT();
  const [text, setText] = useState(initial);
  const hintId = useId();
  return (
    <div className="recipe-edit">
      {children}
      <label className="recipe-edit-label">
        {label}
        <textarea
          value={text}
          rows={Math.max(4, text.split('\n').length + 1)}
          aria-describedby={hintId}
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onDone(null);
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onDone(text);
          }}
        />
      </label>
      <p id={hintId} className="hint">
        {hint}
      </p>
      <div className="recipe-edit-actions">
        <button className="btn" onClick={() => onDone(null)}>
          {t('common.kit.cancel')}
        </button>
        <button className="btn primary" onClick={() => onDone(text)}>
          {t('editor.recipe.done')}
        </button>
      </div>
    </div>
  );
}

function IngredientsView({ node, updateAttributes, editor }: NodeViewProps) {
  const t = useT();
  const locale = useLocale();
  const { servings, items } = readIngredients(node.attrs);
  const [people, setPeople] = useState<number>(servings ?? 0);
  const [editing, setEditing] = useState(items.length === 0 && editor.isEditable);
  const [base, setBase] = useState(String(servings ?? ''));
  // Cases cochées en cuisinant : non enregistrées.
  const [done, setDone] = useState<ReadonlySet<number>>(new Set());
  const target = servings ? people || servings : 0;
  const factor = scaleFactor(servings, target);

  if (editing)
    return (
      <NodeViewWrapper className="recipe-block recipe-ingredients" contentEditable={false}>
        <Editing
          label={t('editor.recipe.ingredientsLabel')}
          hint={t('editor.recipe.ingredientsHint')}
          initial={ingredientsText(items, locale)}
          onDone={(text) => {
            if (text !== null) {
              const value = Number(base.replace(',', '.'));
              const nextServings = Number.isFinite(value) && value > 0 ? value : null;
              updateAttributes({ servings: nextServings, items: parseIngredients(text) });
              setPeople(nextServings ?? 0);
              setDone(new Set());
            }
            setEditing(false);
          }}
        >
          <label className="recipe-servings-base">
            {t('editor.recipe.baseServings')}
            <input
              type="number"
              min={1}
              inputMode="numeric"
              value={base}
              onChange={(e) => setBase(e.target.value)}
            />
          </label>
        </Editing>
      </NodeViewWrapper>
    );

  return (
    <NodeViewWrapper className="recipe-block recipe-ingredients" contentEditable={false}>
      <div className="recipe-block-head">
        {servings ? (
          <div className="recipe-servings-row">
            <div className="recipe-servings" role="group" aria-label={t('editor.recipe.servings')}>
              <button
                className="icon-btn"
                aria-label={t('editor.recipe.fewer')}
                disabled={target <= 1}
                onClick={() => setPeople(Math.max(1, target - 1))}
              >
                <Minus size={16} aria-hidden />
              </button>
              <span
                className="recipe-servings-count"
                aria-live="polite"
                aria-label={t('editor.recipe.forPeople', { count: target })}
              >
                {target}
              </span>
              <button
                className="icon-btn"
                aria-label={t('editor.recipe.more')}
                onClick={() => setPeople(target + 1)}
              >
                <Plus size={16} aria-hidden />
              </button>
            </div>
            <span className="recipe-servings-unit" aria-hidden>
              {t('editor.recipe.people', { count: target })}
            </span>
          </div>
        ) : (
          <span className="hint">{t('editor.recipe.noServings')}</span>
        )}
        {editor.isEditable && (
          <button
            className="icon-btn"
            aria-label={t('editor.recipe.editIngredients')}
            title={t('editor.recipe.editIngredients')}
            onClick={() => {
              setBase(String(servings ?? ''));
              setEditing(true);
            }}
          >
            <Pencil size={15} aria-hidden />
          </button>
        )}
      </div>
      <ul className="recipe-ingredient-list">
        {items.map((item, i) =>
          item.section ? (
            <li key={i} className="recipe-section">
              {item.text}
            </li>
          ) : (
            <li key={i} className={done.has(i) ? 'done' : ''}>
              <label>
                <input
                  type="checkbox"
                  checked={done.has(i)}
                  onChange={() =>
                    setDone((d) => {
                      const next = new Set(d);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      return next;
                    })
                  }
                />
                <span>{ingredientLine(item, factor, locale)}</span>
              </label>
            </li>
          ),
        )}
      </ul>
    </NodeViewWrapper>
  );
}

/** Minuteur d'une étape : démarrer, mettre en pause, reprendre, arrêter. */
function StepTimer({ step, seconds, label }: { step: Step; seconds: number; label: string }) {
  const t = useT();
  const timer = useTimers((s) => s.timers[step.id]);
  const now = useTimers((s) => s.now);
  const { start, pause, resume, stop } = useTimers.getState();
  if (!timer)
    return (
      <button
        className="btn recipe-timer"
        onClick={() => start(step.id, label, seconds)}
        aria-label={t('editor.recipe.startTimer', { time: formatClock(seconds), step: label })}
      >
        <TimerIcon size={15} aria-hidden /> {formatClock(seconds)}
      </button>
    );
  const left = remaining(timer, now);
  const running = timer.endsAt !== null;
  return (
    <span className={running ? 'recipe-timer running' : 'recipe-timer'}>
      <span
        className="recipe-timer-clock"
        role="timer"
        aria-label={t('editor.recipe.timeLeft', { time: formatClock(left) })}
      >
        {formatClock(left)}
      </span>
      <span className="recipe-timer-bar" aria-hidden>
        <span style={{ inlineSize: `${(1 - left / timer.total) * 100}%` }} />
      </span>
      <button
        className="icon-btn"
        aria-label={t(running ? 'editor.recipe.pause' : 'editor.recipe.resume')}
        onClick={() => (running ? pause(step.id) : resume(step.id))}
      >
        {running ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
      </button>
      <button
        className="icon-btn"
        aria-label={t('editor.recipe.stop')}
        onClick={() => stop(step.id)}
      >
        <Square size={14} aria-hidden />
      </button>
    </span>
  );
}

function StepsView({ node, updateAttributes, editor }: NodeViewProps) {
  const t = useT();
  const steps = readSteps(node.attrs);
  const [editing, setEditing] = useState(steps.length === 0 && editor.isEditable);

  if (editing)
    return (
      <NodeViewWrapper className="recipe-block recipe-steps" contentEditable={false}>
        <Editing
          label={t('editor.recipe.stepsLabel')}
          hint={t('editor.recipe.stepsHint')}
          initial={steps.map((s) => s.text).join('\n')}
          onDone={(text) => {
            if (text !== null) updateAttributes({ items: parseSteps(text, steps) });
            setEditing(false);
          }}
        />
      </NodeViewWrapper>
    );

  return (
    <NodeViewWrapper className="recipe-block recipe-steps" contentEditable={false}>
      {editor.isEditable && (
        <div className="recipe-block-head end">
          <button
            className="icon-btn"
            aria-label={t('editor.recipe.editSteps')}
            title={t('editor.recipe.editSteps')}
            onClick={() => setEditing(true)}
          >
            <Pencil size={15} aria-hidden />
          </button>
        </div>
      )}
      <ol className="recipe-step-list">
        {steps.map((step, i) => {
          const seconds = parseDuration(step.text);
          const label = t('editor.recipe.stepLabel', { n: i + 1 });
          return (
            <li key={step.id}>
              <span className="recipe-step-number" aria-hidden>
                {i + 1}
              </span>
              <span className="recipe-step-text">{step.text}</span>
              {seconds !== null && <StepTimer step={step} seconds={seconds} label={label} />}
            </li>
          );
        })}
      </ol>
    </NodeViewWrapper>
  );
}

/** Le contenu d'un bloc voyage en JSON dans un attribut (copier-coller), son texte reste lisible. */
const jsonAttrs = (el: HTMLElement) => {
  try {
    return JSON.parse(el.getAttribute('data-state') ?? '{}') as Record<string, unknown>;
  } catch {
    return {};
  }
};

const stopEvent = ({ event }: { event: Event }) =>
  !(event.type.startsWith('drag') || event.type === 'drop');

export const IngredientsBlock = Node.create({
  name: 'ingredients',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { servings: { default: null }, items: { default: [] } };
  },
  parseHTML: () => [{ tag: 'div[data-ingredients]', getAttrs: (el) => jsonAttrs(el) }],
  renderHTML({ node, HTMLAttributes }) {
    const { items } = readIngredients(node.attrs);
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-ingredients': '',
        'data-state': JSON.stringify(node.attrs),
      }),
      items.map((i) => [i.qty ?? '', i.unit, i.text].filter((x) => x !== '').join(' ')).join(' · '),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(IngredientsView, { stopEvent });
  },
});

export const StepsBlock = Node.create({
  name: 'steps',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { items: { default: [] } };
  },
  parseHTML: () => [{ tag: 'div[data-steps]', getAttrs: (el) => jsonAttrs(el) }],
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-steps': '',
        'data-state': JSON.stringify(node.attrs),
      }),
      readSteps(node.attrs)
        .map((s) => s.text)
        .join(' · '),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(StepsView, { stopEvent });
  },
});

/** Nœuds vides, insérés par les commandes « / » : ils s'ouvrent en saisie. */
export const ingredientsNode = (servings: number | null = 4) => ({
  type: 'ingredients',
  attrs: { servings, items: [] },
});
export const stepsNode = () => ({ type: 'steps', attrs: { items: [] } });
