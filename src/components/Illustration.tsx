import type { ReactNode } from 'react';
import './illustrations.css';

/**
 * Illustrations des états vides (#83) : un dessin au trait par type d'objet, recolorable. Le
 * trait suit `currentColor` (couleur discrète du texte), les aplats et l'élément animé suivent
 * l'accent du thème (`--accent`, `--accent-soft`) : aucune couleur en dur, contraste élevé
 * compris. L'élément animé flotte doucement, coupé par « réduire les animations ».
 */
export type IllustrationKind =
  | 'start'
  | 'folder'
  | 'tasks'
  | 'trash'
  | 'search'
  | 'notifications'
  | 'portfolio'
  | 'outline'
  | 'links'
  | 'board';

/** Aplat d'accent (fond doux) et trait d'accent, pour les éléments mis en avant. */
const soft = { fill: 'var(--accent-soft)', stroke: 'none' };
const accent = { stroke: 'var(--accent)' };

const DRAWINGS: Record<IllustrationKind, ReactNode> = {
  // Carnet ouvert et plume : aucune page ouverte.
  start: (
    <>
      <path d="M18 30c12-6 24-6 42 2v46c-18-8-30-8-42-2z" />
      <path d="M102 30c-12-6-24-6-42 2v46c18-8 30-8 42-2z" />
      <path d="M26 42h22M26 50h18M72 42h22M72 50h16" opacity="0.5" />
      <g className="ill-float">
        <path d="M86 14l14-6-6 14-22 22-6 2 2-6z" {...soft} />
        <path d="M86 14l14-6-6 14-22 22-6 2 2-6zM74 38l-4-4" {...accent} />
      </g>
    </>
  ),
  // Pochette vide et étincelle.
  folder: (
    <>
      <path d="M16 30h30l8 8h50v40H16z" />
      <path d="M16 46h88" opacity="0.5" />
      <g className="ill-float">
        <path d="M84 12v10M79 17h10M98 22v6M95 25h6" {...accent} />
      </g>
    </>
  ),
  // Liste cochée : rien à faire.
  tasks: (
    <>
      <rect x="22" y="16" width="64" height="66" rx="6" />
      <path d="M36 34h34M36 48h26M36 62h30" opacity="0.5" />
      <g className="ill-float">
        <circle cx="88" cy="70" r="14" {...soft} />
        <path d="M81 70l5 5 9-10" {...accent} />
      </g>
    </>
  ),
  // Corbeille vide.
  trash: (
    <>
      <path d="M34 30h52M52 30v-6h16v6" />
      <path d="M38 30l4 50h36l4-50" />
      <path d="M52 42v28M68 42v28" opacity="0.5" />
      <g className="ill-float">
        <path d="M92 18l4 4M100 14v6M104 24h-6" {...accent} />
      </g>
    </>
  ),
  // Loupe : rien trouvé.
  search: (
    <>
      <path d="M20 76h50M20 64h36" opacity="0.5" />
      <g className="ill-float">
        <circle cx="66" cy="38" r="18" {...soft} />
        <circle cx="66" cy="38" r="18" {...accent} />
        <path d="M79 51l14 14" {...accent} />
      </g>
    </>
  ),
  // Cloche au repos.
  notifications: (
    <>
      <path d="M42 70V48a18 18 0 0 1 36 0v22l6 6H36z" />
      <path d="M54 82a6 6 0 0 0 12 0" />
      <g className="ill-float">
        <path d="M88 18h10l-10 12h10M96 6h6l-6 7h6" {...accent} />
      </g>
    </>
  ),
  // Cadres accrochés.
  portfolio: (
    <>
      <rect x="16" y="26" width="40" height="32" rx="3" />
      <rect x="64" y="20" width="40" height="52" rx="3" />
      <path d="M22 52l10-10 8 8 6-6 8 8" opacity="0.5" />
      <g className="ill-float">
        <circle cx="84" cy="40" r="8" {...soft} />
        <circle cx="84" cy="40" r="8" {...accent} />
      </g>
    </>
  ),
  // Lignes de titres.
  outline: (
    <>
      <path d="M24 26h46M34 42h40M34 56h30M24 72h44" opacity="0.5" />
      <g className="ill-float">
        <rect x="82" y="20" width="18" height="12" rx="3" {...soft} />
        <path d="M86 26h10" {...accent} />
      </g>
    </>
  ),
  // Deux pages reliées.
  links: (
    <>
      <rect x="16" y="22" width="36" height="46" rx="4" />
      <rect x="68" y="30" width="36" height="46" rx="4" />
      <g className="ill-float">
        <path d="M50 52c6-10 14-10 20-2" {...accent} />
        <circle cx="60" cy="47" r="5" {...soft} />
      </g>
    </>
  ),
  // Colonnes d'un tableau.
  board: (
    <>
      <rect x="14" y="18" width="28" height="62" rx="4" />
      <rect x="46" y="18" width="28" height="62" rx="4" />
      <rect x="78" y="18" width="28" height="62" rx="4" />
      <g className="ill-float">
        <rect x="50" y="30" width="20" height="14" rx="3" {...soft} />
        <rect x="50" y="30" width="20" height="14" rx="3" {...accent} />
      </g>
    </>
  ),
};

/** Illustration d'un état vide, décorative (le texte qui l'accompagne porte le sens). */
export function Illustration({ kind, size = 120 }: { kind: IllustrationKind; size?: number }) {
  return (
    <svg
      className={`illustration ill-${kind}`}
      width={size}
      height={(size * 96) / 120}
      viewBox="0 0 120 96"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {DRAWINGS[kind]}
    </svg>
  );
}

/**
 * État vide : illustration, phrase, aide et actions éventuelles. Astuce React : `children`
 * reçoit les boutons, comme une projection de contenu (`<ng-content>`) en Angular.
 */
export function EmptyState({
  kind,
  title,
  hint,
  children,
  compact = false,
}: {
  kind: IllustrationKind;
  title: string;
  hint?: string;
  children?: ReactNode;
  /** Panneau ou liste étroite : illustration plus petite. */
  compact?: boolean;
}) {
  return (
    <div className={`empty${compact ? ' compact' : ''}`}>
      <Illustration kind={kind} size={compact ? 84 : 140} />
      <p className="empty-title">{title}</p>
      {hint && <p className="empty-hint">{hint}</p>}
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}
