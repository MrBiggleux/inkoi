import { Check, ChevronDown, FolderCog, Plus } from 'lucide-react';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { spaceName, useHasSpaces, useSpaces } from '@/store/spaces';
import { useSpacePageCounts } from './counts';
import { openSpaceDialog } from './dialogs';
import './spaces.css';

/** Pastille de la teinte d'un espace (nom de la palette des étiquettes, jamais une couleur). */
export function SpaceDot({ color }: { color: string | null | undefined }) {
  return <span className="space-dot" data-color={color ?? undefined} aria-hidden />;
}

/**
 * Sélecteur d'espace en tête du panneau Pages (E1.4) : affiché seulement quand il y a plusieurs
 * espaces, pour qu'avec un seul l'interface reste celle d'avant. Astuce React : deux sélecteurs
 * étroits (`spaces`, `current`) plutôt que tout le store, pour ne redessiner le bouton que si
 * l'un d'eux change.
 */
export function SpaceSwitcher() {
  // Un seul espace : rien à afficher, ni pages à recompter à chaque enregistrement.
  return useHasSpaces() ? <SwitcherButton /> : null;
}

function SwitcherButton() {
  const t = useT();
  const spaces = useSpaces((s) => s.spaces);
  const current = useSpaces((s) => s.current);
  const menu = useAnchor();
  const counts = useSpacePageCounts();
  const shown = spaces.find((s) => s.id === current) ?? spaces[0];
  if (!shown) return null;
  const name = spaceName(shown);
  return (
    <>
      <button
        type="button"
        className="space-switcher"
        aria-haspopup="menu"
        aria-expanded={!!menu.anchor}
        aria-label={t('spaces.switcher', { name })}
        title={`${t('spaces.switch')} (${shortcutText('switchSpace', t)})`}
        onClick={menu.toggle}
      >
        <SpaceDot color={shown.color} />
        {shown.icon && <span aria-hidden>{shown.icon}</span>}
        <span className="space-name">{name}</span>
        <ChevronDown size={13} aria-hidden />
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close} placement="bottom-start">
        {spaces.map((space) => (
          <MenuItem
            key={space.id}
            icon={space.id === current ? <Check size={15} /> : <SpaceDot color={space.color} />}
            label={`${space.icon ? `${space.icon} ` : ''}${spaceName(space)}`}
            hint={t('spaces.pages', { count: counts.get(space.id) ?? 0 })}
            active={space.id === current}
            onClick={() => {
              menu.close();
              useSpaces.getState().select(space.id);
            }}
          />
        ))}
        <MenuSeparator />
        <MenuItem
          icon={<Plus size={15} />}
          label={t('spaces.newSpace')}
          onClick={() => {
            menu.close();
            openSpaceDialog('create');
          }}
        />
        <MenuItem
          icon={<FolderCog size={15} />}
          label={t('spaces.manage')}
          onClick={() => {
            menu.close();
            openSpaceDialog('manage');
          }}
        />
      </Popover>
    </>
  );
}
