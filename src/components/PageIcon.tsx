import type { PageKind } from '@/lib/types';
import { isKnownKind } from '@/lib/pageKinds';
import { kindInfo } from './kinds';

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
  const Icon = kindInfo(kind).icon;
  return <Icon size={size} className={`kind-icon kind-${isKnownKind(kind) ? kind : 'unknown'}`} />;
}
