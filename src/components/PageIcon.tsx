import type { PageKind } from '@/lib/types';
import { isKnownKind } from '@/lib/pageKinds';
import { isImageIcon } from '@/lib/pageIcon';
import { kindInfo } from './kinds';

/** Icône d'une page : son émoji ou son image s'il y en a une, sinon l'icône colorée de son type. */
export function PageIcon({
  kind,
  icon,
  size = 16,
}: {
  kind: PageKind;
  icon?: string | null;
  size?: number;
}) {
  if (isImageIcon(icon)) {
    return (
      <img
        className="page-icon-img"
        src={icon}
        alt=""
        width={size}
        height={size}
        draggable={false}
        style={{ width: size, height: size }}
      />
    );
  }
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
