import { Baseline, PaintBucket } from 'lucide-react';
import { useState } from 'react';
import { ColorPicker } from '@/components/ColorPicker';
import { Popover } from '@/components/Popover';
import { SHEET_FILLS, SHEET_INKS } from '@/features/theme/contentColors';
import { useT } from '@/i18n';

interface Props {
  target: 'text' | 'fill';
  /** Couleur de la cellule active (`undefined` : aucune). */
  value: string | undefined;
  onChange: (color: string | undefined) => void;
}

/**
 * Couleur du texte ou du fond des cellules sélectionnées : nuancier des couleurs de contenu
 * (fixes quel que soit le thème, comme dans un fichier Excel), couleur libre et « Aucune ».
 */
export function CellColorMenu({ target, value, onChange }: Props) {
  const t = useT();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const label = t(target === 'text' ? 'spreadsheet.colors.text' : 'spreadsheet.colors.fill');
  const Icon = target === 'text' ? Baseline : PaintBucket;
  return (
    <>
      <button
        className="icon-btn cell-color-btn"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <Icon size={15} />
        {/* Couleur choisie : un trait sous l'icône (couleur de contenu, variable locale). */}
        <span
          className="cell-color-bar"
          style={value ? { ['--cell-color' as string]: value } : undefined}
        />
      </button>
      <Popover anchor={anchor} onClose={() => setAnchor(null)} className="cell-color-popover">
        <div role="dialog" aria-label={label}>
          <button
            className="btn small ghost cell-color-none"
            onClick={() => {
              onChange(undefined);
              setAnchor(null);
            }}
          >
            {t(target === 'text' ? 'spreadsheet.colors.automatic' : 'spreadsheet.colors.none')}
          </button>
          <ColorPicker
            value={value ?? (target === 'text' ? SHEET_INKS[0] : SHEET_FILLS[2])}
            swatches={target === 'text' ? SHEET_INKS : SHEET_FILLS}
            onChange={(color) => onChange(color)}
          />
        </div>
      </Popover>
    </>
  );
}
