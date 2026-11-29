import { ImagePlus, SmilePlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
 * En-tête de la fiche d'une ligne (ADR 0021 §3) : celui d'une page. De haut en bas, la couverture,
 * l'icône et le titre, avec les composants de l'en-tête d'une page (`PageCover`, `IconTile`,
 * `PageTitleField`). Une ligne sans icône ni couverture montre deux boutons « Ajouter… », comme
 * une page sans couverture.
 */
export function RowHead({ row }: { row: Row }) {
  const { db, change } = useDatabase();
  const t = useT();
  const titleId = titleProperty(db).id;
  const cover = rowCover(row);
  const icon = rowIcon(row);
  const image = rowIconImage(icon);
  // Image de la couverture : une pièce jointe est résolue par le moteur, une adresse reste telle quelle.
  const coverUrl = useImageUrl(cover?.type === 'image' ? cover.value : null);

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
        head.current?.parentElement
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
  const changeCover = (next: Cover | null) => change((d) => setRowCover(d, row.id, next));

  return (
    <>
      {cover && (
        <PageCover
          cover={cover}
          imageUrl={cover.type === 'image' ? coverUrl : undefined}
          onChange={changeCover}
          saveImage={saveRowCoverImage}
          titleOption={false}
        />
      )}
      <header ref={head} className="page-header row-head">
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
          {/* Hors de la rangée de l'en-tête d'une page, qui masque ses boutons « Ajouter… » à
              l'étroit (ils restent dans le menu de la page) : la fiche n'a pas ce menu. */}
          <div className="row-head-actions">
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
          </div>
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
          // Entrée ou flèche bas : du titre au contenu de la fiche, s'il est déjà chargé.
          editorOf={(field) =>
            field.closest('.drawer-body')?.querySelector<HTMLElement>('.ProseMirror.row-content')
          }
        />
      </header>
    </>
  );
}
