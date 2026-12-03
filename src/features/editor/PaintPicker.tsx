import type { Editor } from '@tiptap/core';
import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ColorPicker } from '@/components/ColorPicker';
import { CONTENT_GRADIENTS, TEXT_COLORS, translucent } from '@/features/theme/contentColors';
import { gradientCss, MAX_STOPS, readGradient, writeGradient } from '@/features/theme/gradients';
import { recentColors, recordColor } from '@/features/theme/recentColors';
import { useT } from '@/i18n';
import { parseColor, toHex } from '@/lib/color';
import { usePendingEdit } from '@/lib/hooks';
import { setBlockBackground } from './blockFormat';
import { setTextPaint, type PaintOptions, type PaintTarget } from './paint';
import { undoGroup, type UndoGroup } from './undoGroup';
import './paint.css';

const DEFAULT_COLORS = TEXT_COLORS.map((c) => c.color);
/** Couleur proposée au premier choix d'une teinte libre : le bleu de la palette. */
const DEFAULT_CUSTOM = DEFAULT_COLORS[5];
/** Écart entre deux écritures pendant un réglage : pas plus d'opérations Yjs qu'en tapant vite. */
const LIVE_DELAY = 80;

/** Pastille du bouton « Dégradé » tant que la sélection n'en porte pas. */
const SAMPLE = gradientCss(CONTENT_GRADIENTS[0]);

const paint = (css: string) => ({ '--paint': css }) as CSSProperties;

/** Retient une couleur libre ou un dégradé personnalisé ; les valeurs proposées d'office, non. */
function remember(value: string) {
  if (readGradient(value)) {
    if (!CONTENT_GRADIENTS.some((g) => g.id === value)) recordColor('gradient', value);
    return;
  }
  const parsed = parseColor(value);
  const hex = parsed && toHex(parsed);
  if (hex && !DEFAULT_COLORS.includes(hex)) recordColor('color', hex);
}

/**
 * Écriture en direct d'un réglage : la page suit le sélecteur, quelques fois par seconde, et le tout
 * ne fait qu'un « Annuler » (`undoGroup`). La dernière valeur part à la fin de chaque geste, jamais
 * après : une autre sélection ne la reçoit pas.
 */
function useLivePaint(editor: Editor, target: PaintTarget, empty: PaintOptions['empty']) {
  const pending = useRef<string | null>(null);
  const last = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const group = useRef<UndoGroup | null>(null);

  const write = () => {
    const value = pending.current;
    pending.current = null;
    if (value === null || editor.isDestroyed) return;
    group.current ??= undoGroup(editor, () => {
      group.current = null;
      pending.current = null;
      if (last.current) remember(last.current);
      last.current = null;
    });
    last.current = value;
    if (target === 'background') setBlockBackground(editor, value, group.current);
    else setTextPaint(editor, target, value, { live: group.current, empty });
  };
  const flush = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    write();
  };
  const end = () => {
    flush();
    group.current?.end();
  };
  usePendingEdit(flush);
  // Astuce React : le nettoyage d'un effet sans dépendance lirait la première version de `end` ;
  // la référence garde la dernière.
  const ending = useRef(end);
  useEffect(() => {
    ending.current = end;
  });
  useEffect(() => {
    return () => ending.current();
  }, []);

  /** Attente entre deux écritures ; relancée tant que des valeurs arrivent. */
  const wait = () => {
    timer.current = setTimeout(() => {
      timer.current = undefined;
      if (pending.current === null) return;
      write();
      wait();
    }, LIVE_DELAY);
  };
  return {
    set(value: string) {
      pending.current = value;
      if (timer.current) return;
      write();
      wait();
    },
    flush,
    end,
  };
}

interface PaintRowProps {
  editor: Editor;
  target: PaintTarget;
  /** Couleur ou dégradé de la sélection, teintes nommées comprises. */
  value: string | null;
  empty?: PaintOptions['empty'];
  /** Le sélecteur s'ouvre ou se referme (un menu flottant se replace). */
  onToggle?: () => void;
}

/**
 * Couleur libre et dégradé, sous les teintes par défaut : deux pastilles qui ouvrent leur réglage sur
 * place. Le même composant sert l'onglet Format et la barre flottante.
 */
export function PaintRow({ editor, target, value, empty, onToggle }: PaintRowProps) {
  const t = useT();
  const [open, setOpen] = useState<'color' | 'gradient' | null>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const live = useLivePaint(editor, target, empty);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onToggle?.();
    // Ouvert sous le bord du panneau ou du menu : il défile jusqu'à lui.
    panel.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open, onToggle]);

  const gradient = readGradient(value);
  const defaults =
    target === 'highlight' ? DEFAULT_COLORS.map((c) => translucent(c)) : DEFAULT_COLORS;
  // Teinte nommée d'un fond (`green`) ou couleur de la palette : pas une couleur libre.
  const named =
    defaults.includes(value ?? '') || (target === 'background' && !parseColor(value ?? ''));
  const free = value && !gradient && !named ? value : null;
  const name = t(`editor.colors.${target}`);

  const toggle = (next: 'color' | 'gradient') => {
    live.end();
    setOpen((current) => (current === next ? null : next));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    live.end();
    buttons.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
    setOpen(null);
  };

  return (
    // `data-own-escape` : Échap ferme d'abord le sélecteur, pas le menu qui le contient.
    <div className="paint" data-own-escape={open ? '' : undefined} onKeyDown={onKeyDown}>
      <div className="paint-buttons" ref={buttons}>
        {(['color', 'gradient'] as const).map((kind) => {
          const shown = kind === 'color' ? free : gradient && gradientCss(gradient);
          // Sans valeur : l'arc des teintes pour la couleur libre, un dégradé nommé pour l'autre.
          const sample = shown ?? (kind === 'gradient' ? SAMPLE : null);
          return (
            <button
              key={kind}
              type="button"
              className="btn paint-button"
              aria-expanded={open === kind}
              aria-pressed={!!shown}
              aria-label={t(
                kind === 'color' ? 'editor.colors.customNamed' : 'editor.colors.gradientNamed',
                { target: name },
              )}
              onClick={() => toggle(kind)}
            >
              <span className="paint-dot" style={sample ? paint(sample) : undefined} aria-hidden />
              {t(kind === 'color' ? 'editor.colors.custom' : 'editor.colors.gradient')}
            </button>
          );
        })}
      </div>
      {open && (
        // Fin d'un geste (pointeur relevé, touche relâchée, champ quitté) : la dernière valeur part.
        <div
          ref={panel}
          className="paint-panel"
          onPointerUp={live.flush}
          onKeyUp={live.flush}
          onBlur={live.flush}
        >
          {open === 'color' ? (
            <FreeColor target={target} value={free} onChange={live.set} />
          ) : (
            <GradientPicker value={gradient && value} onChange={live.set} />
          )}
        </div>
      )}
    </div>
  );
}

interface ChoiceProps {
  value: string | null;
  onChange: (value: string) => void;
}

function FreeColor({ target, value, onChange }: ChoiceProps & { target: PaintTarget }) {
  // Lues à l'ouverture : la liste ne bouge pas sous le pointeur pendant le réglage.
  const [recents] = useState(() => recentColors('color'));
  const alpha = target === 'highlight';
  // Une couleur collée que le sélecteur ne lit pas (`oklch()`) : il part de celle proposée.
  const known = value && parseColor(value) ? value : null;
  return (
    <ColorPicker
      value={known ?? (alpha ? translucent(DEFAULT_CUSTOM) : DEFAULT_CUSTOM)}
      alpha={alpha}
      recents={recents}
      onChange={onChange}
    />
  );
}

/** Dégradés prêts à l'emploi, derniers utilisés, et réglage des couleurs et de l'angle. */
function GradientPicker({ value, onChange }: ChoiceProps) {
  const t = useT();
  const [recents] = useState(() => recentColors('gradient'));
  const [stop, setStop] = useState<number | null>(null);
  // Sans dégradé sur la sélection, le réglage part du premier proposé ; rien n'est posé avant un choix.
  const current = readGradient(value) ?? readGradient(CONTENT_GRADIENTS[0].id)!;
  const { angle, stops } = current;
  const change = (next: Partial<typeof current>) =>
    onChange(writeGradient({ ...current, ...next }));

  const swatch = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      className="paint-gradient"
      style={paint(gradientCss(readGradient(id)!))}
      title={label}
      aria-label={label}
      aria-pressed={value === id}
      onClick={() => onChange(id)}
    />
  );

  return (
    <div className="paint-gradient-picker">
      <div className="paint-swatches" role="group" aria-label={t('editor.colors.gradientPresets')}>
        {CONTENT_GRADIENTS.map((g) =>
          swatch(
            g.id,
            t('editor.colors.gradientName', { name: t(`appearance.gradients.${g.id}`) }),
          ),
        )}
        {recents.map((id, i) => swatch(id, t('editor.colors.recentGradient', { index: i + 1 })))}
      </div>
      <div className="paint-stops" role="group" aria-label={t('editor.colors.gradientCustom')}>
        {stops.map((color, i) => (
          <button
            key={i}
            type="button"
            className="paint-stop"
            style={paint(color)}
            title={t('editor.colors.stop', { index: i + 1 })}
            aria-label={t('editor.colors.stop', { index: i + 1 })}
            aria-expanded={stop === i}
            onClick={() => setStop((open) => (open === i ? null : i))}
          />
        ))}
        <button
          type="button"
          className="icon-btn"
          title={t(stops.length < MAX_STOPS ? 'editor.colors.addStop' : 'editor.colors.removeStop')}
          aria-label={t(
            stops.length < MAX_STOPS ? 'editor.colors.addStop' : 'editor.colors.removeStop',
          )}
          onClick={() => {
            const adding = stops.length < MAX_STOPS;
            change({ stops: adding ? [...stops, DEFAULT_CUSTOM] : stops.slice(0, -1) });
            setStop(adding ? stops.length : null);
          }}
        >
          {stops.length < MAX_STOPS ? (
            <Plus size={15} aria-hidden />
          ) : (
            <Minus size={15} aria-hidden />
          )}
        </button>
      </div>
      <label className="paint-angle">
        <span>{t('editor.colors.angle')}</span>
        <input
          type="range"
          min={0}
          max={355}
          step={5}
          value={angle}
          aria-valuetext={t('editor.colors.angleValue', { angle })}
          onChange={(e) => change({ angle: Number(e.target.value) })}
        />
        <output>{t('editor.colors.angleValue', { angle })}</output>
      </label>
      {stop !== null && stop < stops.length && (
        <ColorPicker
          key={stop}
          value={stops[stop]}
          recents={recentColors('color')}
          onChange={(color) => change({ stops: stops.map((c, i) => (i === stop ? color : c)) })}
        />
      )}
    </div>
  );
}
