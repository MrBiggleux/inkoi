import { AlertTriangle, Check } from 'lucide-react';
import { useLocale, useT } from '@/i18n';
import { checkContrast } from './contrast';
import { resolveColors } from './probe';
import type { ThemeColors } from './tokens';

/**
 * Contrastes des couleurs affichées, recalculés à chaque changement (#67) : chaque paire dit
 * son rapport et le minimum attendu, par une icône et un texte (jamais la seule couleur).
 */
export function ContrastPanel({ colors }: { colors: ThemeColors }) {
  const t = useT();
  const locale = useLocale();
  // Mesure légère (quinze couleurs) refaite à chaque rendu : l'éditeur ne se redessine que
  // quand une couleur change.
  const results = checkContrast(resolveColors(colors));
  const failing = results.filter((r) => !r.pass).length;
  const ratio = (value: number) =>
    value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  return (
    <div className="contrast-panel">
      <p className={`contrast-summary${failing ? ' failing' : ''}`} aria-live="polite">
        {failing ? <AlertTriangle size={14} aria-hidden /> : <Check size={14} aria-hidden />}
        {failing
          ? t('appearance.contrast.failing', { count: failing })
          : t('appearance.contrast.allGood')}
      </p>
      <ul className="contrast-list" aria-label={t('appearance.contrast.title')}>
        {results.map((r) => (
          <li key={r.id} className={r.pass ? '' : 'failing'}>
            <span
              className="contrast-sample"
              aria-hidden
              style={{ color: colors[r.foreground], background: colors[r.background] }}
            >
              Aa
            </span>
            <span className="contrast-name">{t(`appearance.contrast.pairs.${r.id}`)}</span>
            <span className="contrast-ratio">
              {r.ratio === null
                ? t('appearance.contrast.unreadable')
                : t('appearance.contrast.ratio', { ratio: ratio(r.ratio) })}
            </span>
            <span className="contrast-state">
              {r.pass ? <Check size={13} aria-hidden /> : <AlertTriangle size={13} aria-hidden />}
              {r.pass
                ? t('appearance.contrast.pass')
                : t('appearance.contrast.expected', { minimum: ratio(r.minimum) })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
