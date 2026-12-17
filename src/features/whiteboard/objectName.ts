import { useT } from '@/i18n';
import type { BoardObject } from './model';

/** Nom d'un objet pour un lecteur d'écran : son genre, suivi de son texte s'il en a un. */
export function useObjectName() {
  const t = useT();
  return (object: BoardObject) => {
    const label = t(`whiteboard.objects.${object.kind}`);
    return object.text ? t('whiteboard.objects.withText', { label, text: object.text }) : label;
  };
}
