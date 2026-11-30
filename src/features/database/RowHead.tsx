import { ImagePlus, SmilePlus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IconTile, PageTitleField } from '@/components/PageHead';
import { Popover, useAnchor } from '@/components/Popover';
import { CoverPicker, PageCover } from '@/features/cover/PageCover';
import { IconPicker } from '@/features/icons/IconPicker';
import { describeError, useT } from '@/i18n';
import type { PageCover as Cover } from '@/lib/types';
import { toast } from '@/store/toasts';
import { usePendingEdit } from '@/lib/hooks';
import { useDatabase } from './context';
import { useImageUrl } from './files';
import type { Row } from './model';
import { setCell, setRowCover, setRowIcon } from './ops';
import { RowIconImage } from './RowIcon';
import { saveRowCoverImage, storedRowIcon } from './rowImages';
import { imageOfCover } from './rowImageMove';
import { rowCover, rowIcon, rowIconImage } from './rowLook';
import { useRowEditor, useRowImageMove } from './useRowImageMove';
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
  const { pageId } = useDatabase();
  const cover = rowCover(row);
  // Image de la couverture : une pièce jointe est résolue par le moteur, une adresse reste telle quelle.
  const coverUrl = useImageUrl(cover?.type === 'image' ? cover.value : null);
  const changeCover = useRowCoverChange(row.id);
  // « Déplacer dans le contenu » : une image de couverture, quelle qu'elle soit, une fois le
  // contenu de la fiche chargé. Pas pour un dégradé ou une couleur. Fiche en lecture seule (gel
  // pendant une réécriture, base d'une version plus récente) : le bouton est masqué par la
  // feuille de style (`database.css`), qui suit l'éditeur sans attendre un nouveau rendu.
  const { toContent } = useRowImageMove(row.id);
  const editor = useRowEditor(pageId, row.id);
  const movable = !!editor && !!imageOfCover(row);
  if (!cover) return null;
  return (
    <PageCover
      cover={cover}
      imageUrl={cover.type === 'image' ? coverUrl : undefined}
      onChange={changeCover}
      saveImage={saveRowCoverImage}
      titleOption={false}
      onMoveToContent={movable ? () => void (editor?.isEditable && toContent()) : undefined}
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
   * Titre : gardé ici pendant la frappe (`draft`), écrit dans la base en quittant le champ. Chaque
   * lettre écrite dans la base referait le calcul de ses lignes visibles (20 000 dans la base de
   * référence) et pourrait déplacer la ligne dans une vue triée.
   *
   * Sans saisie en cours (`draft` vaut `null`), le champ montre le titre de la base, et le suit :
   * un en-tête qui n'a rien saisi n'écrit jamais. La même ligne peut avoir deux en-têtes un
   * instant (le volet qui sort, la pleine page qui entre) : celui qui garde un ancien titre en
   * mémoire le réécrirait par-dessus le nouveau.
   *
   * Le champ quitté (`done`), le brouillon reste jusqu'à ce que la base l'ait rejoint.
   * Astuce React : pendant sa sortie animée, l'enfant d'`AnimatePresence` garde les props de son
   * dernier affichage. Le volet qui se ferme reçoit donc la ligne d'avant la saisie : un brouillon
   * vidé dès l'écriture ferait reparaître l'ancien titre le temps de la sortie.
   *
   * Le titre en attente s'écrit aussi avant de changer de page ou d'onglet (`usePendingEdit`), et
   * au démontage : Échap, un raccourci ou un changement d'onglet ne font pas perdre le focus au
   * champ avant de le démonter.
   */
  const saved = String(row.cells[titleId] ?? '');
  const [draft, setDraft] = useState<{ text: string; done: boolean } | null>(null);
  // Astuce React : un état ajusté pendant le rendu relance aussitôt ce rendu, avant tout affichage.
  if (draft?.done && draft.text.trim() === saved) setDraft(null);
  const title = draft ? draft.text : saved;
  const rowId = row.id;
  // Dernier titre écrit par cet en-tête, tant que la base reçue ne l'a pas rejoint (`null` : la
  // comparaison se fait avec elle). Deux appels de suite, ou un en-tête qui sort avec une ligne
  // figée, n'écrivent pas deux fois le même titre.
  const sent = useRef<string | null>(null);
  // Astuce React : la ref garde les valeurs du dernier rendu pour ce qui s'exécute hors de lui
  // (enregistrement en attente, démontage).
  const latest = useRef({ draft, saved });
  useLayoutEffect(() => {
    // Le titre de la base a changé, ou plus rien n'est saisi : on repart d'elle.
    if (latest.current.saved !== saved || !draft) sent.current = null;
    latest.current = { draft, saved };
  });
  /** Écrit le titre saisi s'il a changé ; `done` : le champ est quitté, il suivra la base. */
  const writeTitle = (done: boolean) => {
    const { draft: typed, saved: known } = latest.current;
    if (!typed) return;
    if (done && !typed.done) {
      const left = { text: typed.text, done: true };
      latest.current = { draft: left, saved: known };
      setDraft(left);
    }
    const value = typed.text.trim();
    if (value === (sent.current ?? known)) return;
    sent.current = value;
    change((d) => setCell(d, rowId, titleId, value || null));
  };
  const write = useRef(writeTitle);
  useLayoutEffect(() => {
    write.current = writeTitle;
  });
  // Avant de changer de page : écrit, sans retirer au champ ce que l'on y tape encore.
  usePendingEdit(() => writeTitle(false));
  // Au démontage. Astuce React : nettoyage d'un `useLayoutEffect`, exécuté avant ceux des
  // `useEffect`, donc avant que la vue de la base n'envoie ce qui attendait
  // (`useDebouncedCallback`) : le titre part dans la même écriture, pas dans une seconde.
  useLayoutEffect(() => {
    return () => write.current(true);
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
        onChange={(text) => setDraft({ text, done: false })}
        onBlur={() => writeTitle(true)}
        // Entrée ou flèche bas : du titre au contenu de la ligne, s'il est déjà chargé.
        editorOf={(field) =>
          field.closest('.row-sheet')?.querySelector<HTMLElement>('.ProseMirror.row-content')
        }
      />
    </header>
  );
}
