import { Pipette } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { DEFAULT_SWATCHES } from '@/features/theme/contentColors';
import { useT } from '@/i18n';
import { formatColor, hsvaToRgba, parseColor, rgbaToHsva, toHex, type Hsva } from '@/lib/color';
import { Popover, useAnchor } from './Popover';
import './color-picker.css';

/** Nuancier proposé par défaut (couleurs de contenu, features/theme/contentColors.ts). */
export { DEFAULT_SWATCHES };

interface EyeDropperResult {
  sRGBHex: string;
}
declare global {
  interface Window {
    EyeDropper?: new () => { open: () => Promise<EyeDropperResult> };
  }
}

const toHsva = (value: string): Hsva =>
  rgbaToHsva(parseColor(value) ?? { r: 124, g: 92, b: 255, a: 1 });

interface ColorPickerProps {
  value: string;
  onChange: (value: string) => void;
  /** Affiche le réglage d'opacité (couleurs de sélection, surlignage…). */
  alpha?: boolean;
  swatches?: string[];
  /** Dernières couleurs libres utilisées, reproposées avant le nuancier. */
  recents?: string[];
}

/**
 * Sélecteur de couleur : zone saturation / luminosité, teinte, opacité, saisie
 * hexadécimale ou rgba, nuancier et pipette (si le système la propose).
 */
export function ColorPicker({
  value,
  onChange,
  alpha = false,
  swatches = DEFAULT_SWATCHES,
  recents = [],
}: ColorPickerProps) {
  const t = useT();
  // La teinte est gardée localement : un gris ou un noir n'en a pas, mais l'utilisateur
  // s'attend à la retrouver en remontant la saturation.
  const [hsva, setHsva] = useState(() => toHsva(value));
  // Le champ montre le code hexadécimal ; l'opacité a son propre réglage juste à côté.
  const [text, setText] = useState(() => toHex(hsvaToRgba(toHsva(value))));
  const area = useRef<HTMLDivElement>(null);
  const current = formatColor(hsvaToRgba(hsva));

  // Seule une valeur venue de l'extérieur resynchronise l'état local (pas `current`, qui suit
  // déjà la saisie). Astuce React : comparée à la précédente pendant le rendu, sans `useEffect` ;
  // React refait aussitôt le rendu avec le nouvel état, avant d'afficher quoi que ce soit.
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    if (value !== current) {
      setHsva(toHsva(value));
      setText(toHex(hsvaToRgba(toHsva(value))));
    }
  }

  const commit = (next: Hsva) => {
    setHsva(next);
    setText(toHex(hsvaToRgba(next)));
    onChange(formatColor(hsvaToRgba(next)));
  };

  const pick = (event: PointerEvent) => {
    const rect = area.current!.getBoundingClientRect();
    const s = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const v = 1 - Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    commit({ ...hsva, s, v });
  };

  const nudge = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, Partial<Hsva>> = {
      ArrowLeft: { s: Math.max(0, hsva.s - step) },
      ArrowRight: { s: Math.min(1, hsva.s + step) },
      ArrowUp: { v: Math.min(1, hsva.v + step) },
      ArrowDown: { v: Math.max(0, hsva.v - step) },
    };
    if (!moves[event.key]) return;
    event.preventDefault();
    commit({ ...hsva, ...moves[event.key] });
  };

  const applyText = () => {
    const parsed = parseColor(text);
    // Un code sans opacité (#7c5cff, rgb()) garde l'opacité réglée.
    const withAlpha = /^rgba|^#?([0-9a-f]{4}|[0-9a-f]{8})$/i.test(text.trim());
    if (parsed) commit(rgbaToHsva({ ...parsed, a: alpha ? (withAlpha ? parsed.a : hsva.a) : 1 }));
    else setText(toHex(hsvaToRgba(hsva)));
  };

  const eyeDropper = async () => {
    try {
      const { sRGBHex } = await new window.EyeDropper!().open();
      const parsed = parseColor(sRGBHex);
      if (parsed) commit(rgbaToHsva({ ...parsed, a: hsva.a }));
    } catch {
      // Pipette annulée (Échap) : rien à faire.
    }
  };

  const opaque = toHex(hsvaToRgba(hsva));

  return (
    <div className="color-picker">
      <div
        ref={area}
        className="cp-area"
        role="slider"
        tabIndex={0}
        aria-label={t('shell.colorPicker.area')}
        aria-valuetext={t('shell.colorPicker.areaValue', {
          saturation: Math.round(hsva.s * 100),
          brightness: Math.round(hsva.v * 100),
        })}
        style={{ ['--cp-hue' as string]: `hsl(${hsva.h} 100% 50%)` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pick(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && pick(e)}
        onKeyDown={nudge}
      >
        <span
          className="cp-thumb"
          style={{ left: `${hsva.s * 100}%`, top: `${(1 - hsva.v) * 100}%`, background: opaque }}
        />
      </div>

      <div className="cp-sliders">
        <div className="cp-preview" style={{ ['--swatch' as string]: current }} />
        <div className="cp-ranges">
          <input
            type="range"
            className="cp-hue"
            aria-label={t('shell.colorPicker.hue')}
            min={0}
            max={360}
            value={Math.round(hsva.h)}
            onChange={(e) => commit({ ...hsva, h: Number(e.target.value) })}
          />
          {alpha && (
            <input
              type="range"
              className="cp-alpha"
              aria-label={t('shell.colorPicker.opacity')}
              min={0}
              max={100}
              value={Math.round(hsva.a * 100)}
              style={{ ['--opaque' as string]: opaque }}
              onChange={(e) => commit({ ...hsva, a: Number(e.target.value) / 100 })}
            />
          )}
        </div>
      </div>

      <div className="cp-inputs">
        <input
          className="input mono cp-text"
          aria-label={t('shell.colorPicker.code')}
          value={text}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onBlur={applyText}
          onKeyDown={(e) => e.key === 'Enter' && applyText()}
        />
        {alpha && (
          <span className="cp-percent">
            {t('shell.colorPicker.percent', { value: Math.round(hsva.a * 100) })}
          </span>
        )}
        {window.EyeDropper && (
          <button
            className="icon-btn"
            title={t('shell.colorPicker.eyeDropper')}
            onClick={eyeDropper}
          >
            <Pipette size={15} />
          </button>
        )}
      </div>

      {[
        { id: 'recents', label: t('shell.colorPicker.recents'), colors: recents },
        { id: 'swatches', label: t('shell.colorPicker.swatches'), colors: swatches },
      ]
        .filter((row) => row.colors.length > 0)
        .map((row) => (
          <div key={row.id}>
            {row.id === 'recents' && <p className="cp-label">{row.label}</p>}
            <div className="cp-swatches" role="group" aria-label={row.label}>
              {row.colors.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  className={`cp-swatch${toHex(hsvaToRgba(toHsva(swatch))) === opaque ? ' active' : ''}`}
                  style={{ ['--swatch' as string]: swatch }}
                  title={swatch}
                  aria-label={t('shell.colorPicker.swatch', { color: swatch })}
                  // Le nuancier garde l'opacité choisie : utile pour la couleur de sélection.
                  onClick={() => commit(rgbaToHsva({ ...parseColor(swatch)!, a: hsva.a }))}
                />
              ))}
            </div>
          </div>
        ))}
    </div>
  );
}

interface ColorFieldProps extends ColorPickerProps {
  label: string;
}

/** Pastille cliquable qui ouvre le sélecteur dans une fenêtre flottante. */
export function ColorField({ label, ...picker }: ColorFieldProps) {
  const popover = useAnchor();
  return (
    <>
      <button className="color-field" onClick={popover.toggle} aria-expanded={!!popover.anchor}>
        <span className="color-swatch" style={{ ['--swatch' as string]: picker.value }} />
        <span className="color-field-text">
          <span>{label}</span>
          <small className="mono">{picker.value}</small>
        </span>
      </button>
      <Popover anchor={popover.anchor} onClose={popover.close} className="padded color-popover">
        <ColorPicker {...picker} />
      </Popover>
    </>
  );
}
