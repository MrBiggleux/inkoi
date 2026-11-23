import { Select } from '@/bestiaire/Select';
import { useT } from '@/i18n';
import { spaceName, useHasSpaces, useSpaces, type SpaceScope } from '@/store/spaces';
import { SpaceDot } from './SpaceSwitcher';
import './spaces.css';

/**
 * Filtre « espace » de la bibliothèque, des dossiers intelligents et des tâches (E1.4) : l'espace
 * affiché (par défaut) ou tous. Absent avec un seul espace.
 */
export function SpaceFilter({ className }: { className?: string }) {
  const t = useT();
  const hasSpaces = useHasSpaces();
  const scope = useSpaces((s) => s.scope);
  const shown = useSpaces((s) => s.spaces.find((space) => space.id === s.current));
  if (!hasSpaces) return null;
  return (
    <Select<SpaceScope>
      className={className}
      aria-label={t('spaces.filter.label')}
      value={scope}
      options={[
        {
          value: 'current',
          label: spaceName(shown),
          icon: <SpaceDot color={shown?.color} />,
        },
        { value: 'all', label: t('spaces.filter.all') },
      ]}
      onChange={(value) => useSpaces.getState().setScope(value)}
    />
  );
}

/** Nom de l'espace d'une page, discret, quand il y en a plusieurs (tâches, accueil). */
export function SpaceTag({ spaceId }: { spaceId: string }) {
  const hasSpaces = useHasSpaces();
  const space = useSpaces((s) => s.spaces.find((x) => x.id === spaceId));
  if (!hasSpaces || !space) return null;
  return (
    <span className="space-tag">
      <SpaceDot color={space.color} />
      <span>{spaceName(space)}</span>
    </span>
  );
}
