import { Check } from 'lucide-react';
import { Popover } from '@/components/Popover';
import { MenuItem } from '@/components/ui';
import { useT } from '@/i18n';
import { ADDABLE_ROLES, BOOK_ROLES, roleOf, ROLE_ICONS } from '@/lib/book';
import { useLibrary } from '@/store/library';
import { addBookPart } from './actions';

/**
 * Menus du livre dans l'arborescence (L1.3) : ajouter une partie (couverture, page de titre,
 * chapitre, index…) et changer le rôle d'une partie. Navigation au clavier par `Popover` et
 * `MenuItem` (flèches, Entrée, Échap), comme les autres menus de l'arbre.
 */

interface MenuProps {
  anchor: HTMLElement | null;
  onClose: () => void;
}

/** « Ajouter au livre… » : une partie de chaque rôle, rangée à sa place dans le livre. */
export function BookAddMenu({ parentId, anchor, onClose }: MenuProps & { parentId: string }) {
  const t = useT();
  return (
    <Popover anchor={anchor} onClose={onClose} placement="right-start">
      <p className="menu-label" role="presentation">
        {t('pages.book.addToBook')}
      </p>
      {ADDABLE_ROLES.map((role) => (
        <MenuItem
          key={role}
          icon={<span aria-hidden>{ROLE_ICONS[role]}</span>}
          label={t(`pages.book.roles.${role}`)}
          onClick={() => {
            onClose();
            void addBookPart(parentId, role);
          }}
        />
      ))}
    </Popover>
  );
}

/** « Rôle dans le livre… » : le rôle actuel est coché ; « Chapitre » retire le rôle. */
export function BookRoleMenu({ pageId, anchor, onClose }: MenuProps & { pageId: string }) {
  const t = useT();
  const current = useLibrary((s) => roleOf(s.metas.get(pageId)?.appearance));
  return (
    <Popover anchor={anchor} onClose={onClose} placement="right-start">
      <p className="menu-label" role="presentation">
        {t('pages.book.role')}
      </p>
      {BOOK_ROLES.map((role) => (
        <MenuItem
          key={role}
          icon={
            role === current ? <Check size={15} /> : <span aria-hidden>{ROLE_ICONS[role]}</span>
          }
          label={t(`pages.book.roles.${role}`)}
          active={role === current}
          onClick={() => {
            onClose();
            void useLibrary.getState().setBookRole(pageId, role);
          }}
        />
      ))}
    </Popover>
  );
}
