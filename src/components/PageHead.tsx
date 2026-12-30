import { ChevronRight } from 'lucide-react';
import { Fragment, useRef, type CSSProperties, type ReactNode, type Ref } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { oneLine } from '@/app/pageTitle';
import { PageIcon } from '@/components/PageIcon';
import { Popover, useAnchor } from '@/components/Popover';
import { IconPicker } from '@/features/icons/IconPicker';
import { useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { ancestorsOf, useWorkspace } from '@/store/workspace';
import { pageOpener } from '@/app/pageOpener';

/*
 * Pièces de l'en-tête d'une page, partagées avec la fiche d'une ligne de base (ADR 0021 §3) : le
 * fil d'Ariane, la tuile de l'icône et le titre. Une ligne a ainsi le même en-tête qu'une page,
 * sans second composant à maintenir ; la couverture est `PageCover` (features/cover).
 */

const NO_PAGES: PageSummary[] = [];

/**
 * Fil d'Ariane (ADR 0019 §2) : les pages parentes, au-dessus du titre. Il a quitté la barre de
 * titre, qui porte les onglets ; une page à la racine n'en a pas. `self` : la page elle-même en
 * dernier maillon, pour une ligne de cette base ouverte en pleine page (ADR 0021 §4), que ce
 * maillon ramène à sa base.
 *
 * Astuce React : `useShallow` compare le tableau élément par élément ; l'en-tête ne se redessine
 * que si le chemin change, pas à chaque enregistrement d'une autre page.
 */
export function PageBreadcrumb({ pageId, self = false }: { pageId: string; self?: boolean }) {
  const t = useT();
  const crumbs = useWorkspace(
    useShallow((s) => {
      const path = ancestorsOf(s.pages, pageId);
      const shown = self ? path : path.slice(0, -1);
      return shown.length ? shown : NO_PAGES;
    }),
  );
  if (!crumbs.length) return null;
  return (
    <nav className="breadcrumb" aria-label={t('shell.pageHeader.breadcrumb')}>
      {crumbs.map((crumb, index) => (
        <Fragment key={crumb.id}>
          {index > 0 && <ChevronRight size={14} className="faint" aria-hidden />}
          <button
            type="button"
            className="crumb"
            // Le maillon disparaît avec l'en-tête qu'il quitte : le focus va à la page ouverte
            // (`openFrom`). Ctrl / ⌘ + clic, clic du milieu : dans un nouvel onglet (#518).
            {...pageOpener(crumb.id)}
          >
            <PageIcon kind={crumb.kind} icon={crumb.icon} size={14} />
            <span>{crumb.title || t('common.untitled')}</span>
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

/**
 * Le curseur est-il sur la dernière ligne affichée du titre ? Lu dans la réplique du champ, qui
 * passe à la ligne aux mêmes endroits : une zone de texte ne dit pas où est son curseur à l'écran.
 */
function onLastLine(replica: HTMLElement | null, offset: number): boolean {
  const text = replica?.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE || !text.textContent) return true;
  const length = text.textContent.length;
  const lineTop = (at: number) => {
    const start = Math.max(0, Math.min(at, length - 1));
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + 1);
    // Sans moteur de mise en page (tests), pas de rectangles : une seule ligne.
    const rects = range.getClientRects?.();
    return rects?.length ? rects[rects.length - 1].top : 0;
  };
  return lineTop(offset) >= lineTop(length - 1) - 1;
}

/**
 * Titre d'une page ou d'une ligne : un champ d'une seule ligne de texte, mais qui passe à la ligne
 * à l'écran et grandit avec son contenu, pour rester entier quand la place manque. La réplique
 * invisible, superposée dans la même case de grille, lui donne sa hauteur (shell.css).
 *
 * Astuce React : c'est le pendant d'un `cdkTextareaAutosize` d'Angular, sans mesure en
 * JavaScript : la grille CSS suit seule la largeur disponible.
 */
export function PageTitleField({
  value,
  placeholder,
  onChange,
  onBlur,
  editorOf,
  inputRef,
  autoFocus,
}: {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** Texte qui suit le titre : Entrée, ou flèche bas sur la dernière ligne, y mène. */
  editorOf: (field: HTMLTextAreaElement) => HTMLElement | null | undefined;
  inputRef?: Ref<HTMLTextAreaElement>;
  autoFocus?: boolean;
}) {
  const replica = useRef<HTMLDivElement>(null);
  return (
    <div className="page-title-box">
      <div
        ref={replica}
        className="page-title page-title-replica"
        // Titre vide : la réplique porte le texte d'attente (visible à sa place sur un canevas).
        data-empty={value ? undefined : ''}
        aria-hidden
      >
        {value || placeholder}
      </div>
      <textarea
        ref={inputRef}
        className="page-title"
        rows={1}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => onChange(oneLine(e.target.value))}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if ((e.key !== 'Enter' && e.key !== 'ArrowDown') || e.nativeEvent.isComposing) return;
          // Flèche bas dans un titre sur plusieurs lignes : d'abord la ligne suivante du titre.
          if (
            e.key === 'ArrowDown' &&
            value &&
            !onLastLine(replica.current, e.currentTarget.selectionStart)
          )
            return;
          // Entrée ou flèche bas : du titre au texte, comme sur une feuille. Entrée n'insère
          // jamais de saut de ligne, qu'il y ait un texte à rejoindre ou non.
          const editor = editorOf(e.currentTarget);
          if (e.key === 'Enter') e.preventDefault();
          if (!editor) return;
          e.preventDefault();
          editor.focus();
        }}
      />
    </div>
  );
}

/**
 * Tuile de l'icône, qui ouvre le choix d'une icône. `children` : le dessin de l'icône en cours
 * (emoji, image ou icône du type). Le choix fait ou abandonné, le focus revient à la tuile.
 */
export function IconTile({
  current,
  onPick,
  label,
  pickerLabel,
  removeLabel,
  className = '',
  style,
  buttonRef,
  children,
}: {
  /** Icône en cours, telle que le sélecteur la connaît (emoji ou image) ; `null` : aucune. */
  current: string | null;
  onPick: (icon: string | null) => void;
  /** Nom accessible de la tuile (« Changer l'icône »). */
  label: string;
  /** Nom du sélecteur et de son bouton de retrait, quand ce ne sont pas ceux d'une page. */
  pickerLabel?: string;
  removeLabel?: string;
  className?: string;
  style?: CSSProperties;
  buttonRef?: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  const picker = useAnchor();
  const close = () => {
    const tile = picker.anchor;
    picker.close();
    // Le sélecteur disparaît avec le focus qu'il portait : il revient à la tuile, pas à <body>.
    tile?.focus();
  };
  return (
    <>
      <button
        ref={buttonRef}
        className={`page-icon${className ? ` ${className}` : ''}`}
        style={style}
        onClick={picker.toggle}
        aria-label={label}
      >
        {children}
      </button>
      <Popover anchor={picker.anchor} onClose={close} className="icon-picker-popover">
        <IconPicker
          current={current}
          label={pickerLabel}
          removeLabel={removeLabel}
          onPick={(icon) => {
            close();
            onPick(icon);
          }}
        />
      </Popover>
    </>
  );
}
