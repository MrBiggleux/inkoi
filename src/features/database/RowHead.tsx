import { ImagePlus, SmilePlus } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconTile, PageTitleField } from '@/components/PageHead';
import { Popover, useAnchor } from '@/components/Popover';
import { CoverPicker, PageCover } from '@/features/cover/PageCover';
import { IconPicker } from '@/features/icons/IconPicker';
import { describeError, useT } from '@/i18n';
import type { PageCover as Cover } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useDatabase } from './context';
import { useImageUrl } from './files';
import type { Row } from './model';
import { setCell, setRowCover, setRowIcon } from './ops';
import { RowIconImage } from './RowIcon';
import { saveRowCoverImage, storedRowIcon } from './rowImages';
import { rowCover, rowIcon, rowIconImage } from './rowLook';
import { titleProperty } from './values';

/**
 * Ce que l'on peut encore ajouter à l'en-tête d'une ligne, pour son menu : chaque fonction ouvre
 * le choix sous le bouton donné (celui du menu). Absente quand la ligne a déjà l'icône ou la
 * couverture.
 */
export interface RowHeadAdd {
  icon?: (button: HTMLElement) => void;
  cover?: (button: HTMLElement) => void;
}

/** Enregistre la couverture d'une ligne ; `null` la retire. */
function useRowCoverChange(rowId: string) {
  const { change } = useDatabase();
  return (next: Cover | null) => change((d) => setRowCover(d, rowId, next));
}

/**
 * Bandeau de couverture d'une ligne (ADR 0021 §3), celui d'une page (`PageCover`) ; rien sans
 * couverture. À part de l'en-tête : en pleine page, le bandeau prend toute la largeur de la
 * surface quand l'en-tête reste dans la colonne du texte, comme pour une page.
 */
export function RowCover({ row }: { row: Row }) {
  const cover = rowCover(row);
  // Image de la couverture : une pièce jointe est résolue par le moteur, une adresse reste telle quelle.
  const coverUrl = useImageUrl(cover?.type === 'image' ? cover.value : null);
  const changeCover = useRowCoverChange(row.id);
  if (!cover) return null;
  return (
    <PageCover
      cover={cover}
      imageUrl={cover.type === 'image' ? coverUrl : undefined}
      onChange={changeCover}
      saveImage={saveRowCoverImage}
      titleOption={false}
    />
  );
}

/**
 * En-tête d'une ligne ouverte (ADR 0021 §3) : celui d'une page. L'icône et le titre, avec les
 * composants de l'en-tête d'une page (`IconTile`, `PageTitleField`) ; le bandeau est `RowCover`,
 * posé juste avant dans la même fiche (`.row-sheet`). Une ligne sans icône ni couverture montre
 * deux boutons « Ajouter… », comme une page sans couverture.
 *
 * En pleine page (§4), l'en-tête reçoit ce qu'une page a au même endroit : le fil d'Ariane
 * (`before`), la pastille du type (`meta`) et le menu (`actions`). Comme dans l'en-tête d'une
 * page, les boutons « Ajouter… » se rangent alors à droite, quittent la rangée quand elle est
 * étroite, et restent dans le menu (`RowHeadAdd`).
 */
export function RowHead({
  row,
  before,
  meta,
  actions,
}: {
  row: Row;
  /** Au-dessus de la rangée de l'icône : le fil d'Ariane d'une ligne en pleine page. */
  before?: ReactNode;
  /** À droite de l'icône : la pastille « Fiche », comme la pastille du type d'une page. */
  meta?: ReactNode;
  /** Au bout de la rangée, à droite : le menu de la ligne, qui reprend les ajouts possibles. */
  actions?: (add: RowHeadAdd) => ReactNode;
}) {
  const { db, change } = useDatabase();
  const t = useT();
  const titleId = titleProperty(db).id;
  const cover = rowCover(row);
  const icon = rowIcon(row);
  const image = rowIconImage(icon);
  const changeCover = useRowCoverChange(row.id);

  /*
   * Titre : gardé ici pendant la frappe, écrit dans la base en quittant le champ. Chaque lettre
   * écrite dans la base referait le calcul de ses lignes visibles (20 000 dans la base de
   * référence) et pourrait déplacer la ligne dans une vue triée.
   *
   * Astuce React : les `ref` gardent la dernière valeur pour le nettoyage de l'effet, qui écrit
   * un titre encore en attente quand la fiche se ferme ou passe à une autre ligne (Échap ne fait
   * pas toujours perdre le focus au champ avant de le démonter).
   */
  const saved = String(row.cells[titleId] ?? '');
  const [title, setTitle] = useState(saved);
  const pending = useRef({ title, saved });
  useEffect(() => {
    pending.current = { title, saved };
  });
  const rowId = row.id;
  const writeTitle = useRef(() => {});
  useEffect(() => {
    writeTitle.current = () => {
      const value = pending.current.title.trim();
      if (value === pending.current.saved) return;
      pending.current.saved = value;
      change((d) => setCell(d, rowId, titleId, value || null));
    };
  }, [change, rowId, titleId]);
  useEffect(() => {
    return () => writeTitle.current();
  }, []);

  const head = useRef<HTMLElement>(null);
  const tile = useRef<HTMLButtonElement>(null);
  const addIcon = useRef<HTMLButtonElement>(null);
  const addCover = useRef<HTMLButtonElement>(null);
  const iconPicker = useAnchor();
  const coverPicker = useAnchor();
  /** Ferme un choix et rend le focus au bouton qui l'a ouvert (docs/UI.md §4). */
  const closing = (popover: typeof iconPicker) => () => {
    const button = popover.anchor;
    popover.close();
    button?.focus();
  };

  /*
   * Le bouton « Ajouter… » laisse la place à la tuile ou au bandeau, et inversement : le bouton
   * qui portait le focus disparaît, et le focus retomberait sur <body>. Il suit ce qui le remplace.
   */
  const hadIcon = useRef(!!icon);
  const hadCover = useRef(!!cover);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (hadIcon.current !== !!icon) {
      hadIcon.current = !!icon;
      if (lost) (icon ? tile : addIcon).current?.focus();
    }
    if (hadCover.current !== !!cover) {
      hadCover.current = !!cover;
      if (!lost) return;
      if (cover)
        head.current
          ?.closest('.row-sheet')
          ?.querySelector<HTMLButtonElement>('.page-cover .cover-actions button')
          ?.focus();
      else addCover.current?.focus();
    }
  });

  const chooseIcon = async (picked: string | null) => {
    try {
      // Une image du sélecteur (icône personnelle) devient une pièce jointe avant d'être écrite.
      const stored = picked ? await storedRowIcon(picked) : null;
      change((d) => setRowIcon(d, row.id, stored));
    } catch (error) {
      toast(describeError(error), 'error');
    }
  };

  const addButtons = (
    <>
      {!icon && (
        <button ref={addIcon} className="add-cover" onClick={iconPicker.toggle}>
          <SmilePlus size={14} /> {t('database.row.addIcon')}
        </button>
      )}
      {!cover && (
        <button ref={addCover} className="add-cover" onClick={coverPicker.toggle}>
          <ImagePlus size={14} /> {t('cover.add')}
        </button>
      )}
    </>
  );
  /** Ouvre un choix sous le bouton du menu, seul repère resté à l'écran quand la rangée est étroite. */
  const openFrom = (popover: typeof iconPicker) => (button: HTMLElement) => {
    // Le menu vient de se fermer : le focus revient sur son bouton, pas sur `<body>`.
    button.focus();
    popover.open({ currentTarget: button });
  };

  return (
    <header ref={head} className="page-header row-head">
      {before}
      <div className="page-header-top">
        {icon ? (
          <IconTile
            buttonRef={tile}
            current={icon}
            onPick={(picked) => void chooseIcon(picked)}
            label={t('shell.pageHeader.changeIcon')}
            pickerLabel={t('database.row.iconTitle')}
            removeLabel={t('database.row.removeIcon')}
          >
            {image ? <RowIconImage image={image} size={40} /> : icon}
          </IconTile>
        ) : null}
        {meta}
        {actions ? (
          // Pleine page : la rangée de l'en-tête d'une page, qui masque ses boutons « Ajouter… »
          // à l'étroit ; le menu de la ligne les reprend.
          <>
            <span className="spacer" />
            {addButtons}
            {actions({
              icon: icon ? undefined : openFrom(iconPicker),
              cover: cover ? undefined : openFrom(coverPicker),
            })}
          </>
        ) : (
          // Volet : pas de menu dans l'en-tête, les boutons restent là quelle que soit la largeur.
          <div className="row-head-actions">{addButtons}</div>
        )}
        <Popover
          anchor={iconPicker.anchor}
          onClose={closing(iconPicker)}
          className="icon-picker-popover"
        >
          <IconPicker
            current={null}
            label={t('database.row.iconTitle')}
            onPick={(picked) => {
              closing(iconPicker)();
              void chooseIcon(picked);
            }}
          />
        </Popover>
        <CoverPicker
          anchor={coverPicker.anchor}
          onClose={closing(coverPicker)}
          onPick={changeCover}
          current={null}
          saveImage={saveRowCoverImage}
        />
      </div>
      <PageTitleField
        value={title}
        placeholder={t('database.untitled')}
        autoFocus={!saved}
        onChange={setTitle}
        onBlur={() => writeTitle.current()}
        // Entrée ou flèche bas : du titre au contenu de la ligne, s'il est déjà chargé.
        editorOf={(field) =>
          field.closest('.row-sheet')?.querySelector<HTMLElement>('.ProseMirror.row-content')
        }
      />
    </header>
  );
}
