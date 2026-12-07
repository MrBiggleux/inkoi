import { Popover } from '@/components/Popover';
import { useT } from '@/i18n';
import type { PaperColor, PaperStyle } from '@/lib/types';
import { PAPER_CATEGORIES, PAPER_COLORS, PAPERS, paperDataUri } from './paper';

interface PaperPickerProps {
  paper: PaperStyle;
  color: PaperColor;
  anchor: HTMLElement | null;
  onClose: () => void;
  onChange: (paper: PaperStyle, color: PaperColor) => void;
}

/** Choix du papier : miniatures par catégorie et teinte du papier. */
export function PaperPicker({ paper, color, anchor, onClose, onChange }: PaperPickerProps) {
  const t = useT();
  return (
    <Popover anchor={anchor} onClose={onClose} className="paper-picker" placement="bottom-start">
      <div className="paper-colors">
        {PAPER_COLORS.map((c) => (
          <button
            key={c.id}
            className={`paper-color${c.id === color ? ' active' : ''}`}
            style={{ background: c.palette.background }}
            title={t(`ink.paperColors.${c.id}`)}
            onClick={() => onChange(paper, c.id)}
          >
            <span style={{ background: c.palette.line }} />
          </button>
        ))}
        {/* Libellé par accesseur : une teinte inconnue (version plus récente) ne montre rien. */}
        <span className="faint">{PAPER_COLORS.find((c) => c.id === color)?.label}</span>
      </div>
      {PAPER_CATEGORIES.map((category) => (
        <section key={category.id}>
          <div className="menu-label">{t(`ink.categories.${category.id}`)}</div>
          <div className="paper-grid">
            {PAPERS.filter((p) => p.category === category.id).map((p) => (
              <button
                key={p.id}
                className={`paper-option${p.id === paper ? ' active' : ''}`}
                title={t(`ink.papers.${p.id}.description`)}
                onClick={() => onChange(p.id, color)}
              >
                {/* Pas d'image à tirer : WebKit ferait d'un clic qui bouge un fichier déposé sur la page. */}
                <img src={paperDataUri(p.id, color)} alt="" loading="lazy" draggable={false} />
                <span>{t(`ink.papers.${p.id}.label`)}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </Popover>
  );
}
