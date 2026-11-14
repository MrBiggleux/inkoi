import type { PageKind } from '@/lib/types';
import { KIND_INFO } from './kinds';

/** Icône d'une page : son émoji s'il y en a un, sinon l'icône colorée de son type. */
export function PageIcon({
  kind,
  icon,
  size = 16,
}: {
  kind: PageKind;
  icon?: string | null;
  size?: number;
}) {
  if (icon) {
    return (
      <span className="page-emoji" style={{ fontSize: size, width: size + 2 }}>
        {icon}
      </span>
    );
  }
  const Icon = KIND_INFO[kind].icon;
  return <Icon size={size} className={`kind-icon kind-${kind}`} />;
}
