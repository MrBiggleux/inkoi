import { Printer } from 'lucide-react';
import { useState } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuItem } from '@/components/ui';
import { useCardImage } from '@/features/database/cardImage';
import { useImageUrl } from '@/features/database/files';
import { PropertyIcon } from '@/features/database/icons';
import type { DatabaseContent, Row, View } from '@/features/database/model';
import { titleProperty } from '@/features/database/values';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { PRINT_SIZES, recipeChips, recipePrintContent, type PrintSize } from './model';
import './recipes.css';

/** Vue fictive « galerie » : la photo de la fiche se cherche comme celle d'une carte (#288). */
const PHOTO_VIEW = { id: 'recipe', name: '', type: 'gallery' } as View;

/**
 * Photo en tête de la fiche (D7.4) : la couverture de la ligne, une image d'une propriété
 * Fichiers, sinon la première image du contenu. Rien sans photo : la fiche commence au titre.
 */
export function RecipePhoto({
  pageId,
  db,
  row,
}: {
  pageId: string;
  db: DatabaseContent;
  row: Row;
}) {
  const ref = useCardImage(pageId, db, PHOTO_VIEW, row);
  const url = useImageUrl(ref);
  const title = String(row.cells[titleProperty(db).id] ?? '');
  if (!url) return null;
  return (
    <figure className="recipe-photo">
      <img src={url} alt={title} draggable={false} />
    </figure>
  );
}

/** Pastilles de la recette (personnes, temps, difficulté…), lues par les lecteurs d'écran. */
export function RecipeChips({ db, row }: { db: DatabaseContent; row: Row }) {
  const t = useT();
  const chips = recipeChips(db, row);
  if (!chips.length) return null;
  return (
    <ul className="recipe-chips" aria-label={t('recipes.details')}>
      {chips.map((chip) => (
        <li key={chip.property.id} className="recipe-chip" title={chip.property.name}>
          <PropertyIcon type={chip.property.type} />
          <span className="sr-only">{t('recipes.chipLabel', { name: chip.property.name })}</span>
          <span>{chip.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Image intégrée (data:) pour l'impression : une pièce jointe est lue puis encodée. */
async function inlineImage(url: string | null): Promise<string | null> {
  if (!url) return null;
  if (/^(data:image\/|https:\/\/)/i.test(url)) return url;
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Imprimer la fiche, en A4 ou en A5 (couleurs d'impression des exports). */
export function RecipePrintButton({
  pageId,
  db,
  row,
}: {
  pageId: string;
  db: DatabaseContent;
  row: Row;
}) {
  const t = useT();
  const menu = useAnchor();
  const [busy, setBusy] = useState(false);
  const ref = useCardImage(pageId, db, PHOTO_VIEW, row);
  const url = useImageUrl(ref);
  const print = async (size: PrintSize) => {
    menu.close();
    setBusy(true);
    try {
      const title = String(row.cells[titleProperty(db).id] ?? '') || t('database.untitled');
      const [content, photo, { printPage }] = await Promise.all([
        backend.getRowContent(pageId, row.id),
        inlineImage(url),
        import('@/features/export'),
      ]);
      const page = {
        id: row.id,
        parentId: null,
        title,
        icon: null,
        kind: 'document',
        content: recipePrintContent(recipeChips(db, row), content, photo, title),
        position: 0,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      } as unknown as Page;
      await printPage(page, { size });
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className="icon-btn"
        title={t('recipes.print')}
        aria-label={t('recipes.print')}
        aria-haspopup="true"
        aria-expanded={!!menu.anchor}
        aria-busy={busy}
        disabled={busy}
        onClick={menu.toggle}
      >
        <Printer size={15} />
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close} placement="bottom-end">
        {PRINT_SIZES.map((size) => (
          <MenuItem
            key={size}
            icon={<Printer size={15} />}
            label={t('recipes.printSize', { size })}
            onClick={() => void print(size)}
          />
        ))}
      </Popover>
    </>
  );
}
