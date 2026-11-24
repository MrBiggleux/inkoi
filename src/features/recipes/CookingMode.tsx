import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useLocale, useT } from '@/i18n';
import { readRecipe, stepIngredients } from './cooking';
import { ingredientLine, scaleFactor } from './ingredients';
import { useKitchen } from './kitchen';
import { parseDuration } from './steps';
import { StepTimer } from './StepTimer';
import { useWakeLock } from './wakeLock';
import './cooking.css';

/**
 * Mode « en cuisine » (D7.6) : la recette en plein écran, en gros caractères, une étape à la
 * fois avec les ingrédients qu'elle cite et son minuteur. D'abord les ingrédients (personnes
 * réglables, cases à cocher), puis chaque étape. Flèches, Espace, Page préc./suiv., Début et Fin
 * au clavier ; boutons ; balayage au doigt. L'écran reste allumé tant que le mode est ouvert.
 *
 * Astuce React : la direction du dernier passage (`dir`) est passée à `AnimatePresence` par
 * `custom` : l'étape qui sort la lit encore, alors que ses props ont déjà changé.
 */
export function CookingMode() {
  const t = useT();
  const locale = useLocale();
  const cooking = useKitchen((s) => s.cooking);
  const close = useKitchen((s) => s.closeCooking);
  const recipe = useMemo(() => readRecipe(cooking?.content), [cooking]);
  const ingredients = recipe.ingredients;
  const hasIngredients = ingredients.some((i) => !i.section);
  // Écrans : 0 = ingrédients (s'il y en a), puis une étape par écran.
  const screens = (hasIngredients ? 1 : 0) + recipe.steps.length;
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState(1);
  const [people, setPeople] = useState(recipe.servings ?? 0);
  const [done, setDone] = useState<ReadonlySet<number>>(new Set());
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const factor = scaleFactor(recipe.servings, people || recipe.servings || 0);
  useWakeLock(!!cooking);

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(screens - 1, next));
    if (clamped === index) return;
    setDir(clamped > index ? 1 : -1);
    setIndex(clamped);
  };

  // Clavier : sur toute la fenêtre, sauf dans un champ (aucun ici) ou sur un bouton pour Espace.
  useEffect(() => {
    if (!cooking) return;
    const onKey = (e: KeyboardEvent) => {
      const onButton = (e.target as Element | null)?.closest?.('button');
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !onButton)) {
        e.preventDefault();
        go(index + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        go(index - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        go(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        go(screens - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') swipe.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - start.y) * 1.5)
      go(index + (dx < 0 ? 1 : -1));
  };

  const stepIndex = index - (hasIngredients ? 1 : 0);
  const step = stepIndex >= 0 ? recipe.steps[stepIndex] : null;
  const line = (i: number) => ingredientLine(ingredients[i], factor, locale);

  const screen = step ? (
    <>
      <p className="cooking-kicker">
        {t('recipes.cooking.stepOf', { n: stepIndex + 1, total: recipe.steps.length })}
      </p>
      <p className="cooking-step">{step.text}</p>
      {(() => {
        const used = stepIngredients(step.text, ingredients);
        return used.length > 0 ? (
          <ul className="cooking-used" aria-label={t('recipes.cooking.usedHere')}>
            {used.map((i) => (
              <li key={i}>{line(i)}</li>
            ))}
          </ul>
        ) : null;
      })()}
      {(() => {
        const seconds = parseDuration(step.text);
        const label = t('editor.recipe.stepLabel', { n: stepIndex + 1 });
        return seconds !== null ? (
          <StepTimer step={step} seconds={seconds} label={label} large />
        ) : null;
      })()}
    </>
  ) : (
    <>
      <p className="cooking-kicker">{t('recipes.cooking.ingredients')}</p>
      {recipe.servings ? (
        <div className="cooking-servings" role="group" aria-label={t('editor.recipe.servings')}>
          <button
            className="icon-btn"
            aria-label={t('editor.recipe.fewer')}
            disabled={(people || recipe.servings) <= 1}
            onClick={() => setPeople(Math.max(1, (people || recipe.servings!) - 1))}
          >
            <Minus size={22} aria-hidden />
          </button>
          <span aria-live="polite">
            {t('editor.recipe.forPeople', { count: people || recipe.servings })}
          </span>
          <button
            className="icon-btn"
            aria-label={t('editor.recipe.more')}
            onClick={() => setPeople((people || recipe.servings!) + 1)}
          >
            <Plus size={22} aria-hidden />
          </button>
        </div>
      ) : null}
      <ul className="cooking-ingredients">
        {ingredients.map((item, i) =>
          item.section ? (
            <li key={i} className="section">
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
                <span>{line(i)}</span>
              </label>
            </li>
          ),
        )}
      </ul>
    </>
  );

  return (
    <Modal
      open={!!cooking}
      onClose={close}
      className="cooking"
      title={cooking?.title || t('recipes.cooking.title')}
      closeLabel={t('common.close')}
    >
      {screens === 0 ? (
        <p className="cooking-empty">{t('recipes.cooking.empty')}</p>
      ) : (
        <>
          <div
            className="cooking-progress"
            role="progressbar"
            aria-label={t('recipes.cooking.progress')}
            aria-valuemin={1}
            aria-valuemax={screens}
            aria-valuenow={index + 1}
          >
            <span style={{ inlineSize: `${((index + 1) / screens) * 100}%` }} />
          </div>
          <div
            className="cooking-stage"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (swipe.current = null)}
          >
            <AnimatePresence mode="wait" initial={false} custom={dir}>
              <motion.section
                key={index}
                className="cooking-screen"
                aria-live="polite"
                custom={dir}
                variants={{
                  enter: (d: number) => ({ opacity: 0, x: d * 40 }),
                  center: { opacity: 1, x: 0 },
                  exit: (d: number) => ({ opacity: 0, x: d * -40 }),
                }}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.18 }}
              >
                {screen}
              </motion.section>
            </AnimatePresence>
          </div>
          <nav className="cooking-nav" aria-label={t('recipes.cooking.navigation')}>
            <button className="btn" disabled={index === 0} onClick={() => go(index - 1)}>
              <ChevronLeft size={22} aria-hidden /> {t('recipes.cooking.previous')}
            </button>
            <span className="cooking-count" aria-hidden>
              {index + 1} / {screens}
            </span>
            {index < screens - 1 ? (
              <button className="btn primary" data-autofocus onClick={() => go(index + 1)}>
                {t('recipes.cooking.next')} <ChevronRight size={22} aria-hidden />
              </button>
            ) : (
              <button className="btn primary" data-autofocus onClick={close}>
                {t('recipes.cooking.finish')}
              </button>
            )}
          </nav>
          <p className="cooking-keys hint">{t('recipes.cooking.keys')}</p>
        </>
      )}
    </Modal>
  );
}
