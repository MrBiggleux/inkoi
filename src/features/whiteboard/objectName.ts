import { decorName } from '@/features/decor/labels';
import { shapeLabel } from '@/features/diagram/labels';
import { useT } from '@/i18n';
import type { BoardConnector, BoardObject, ConnectorEnd } from './model';

/**
 * Nom d'un objet pour un lecteur d'écran : son genre, suivi de son texte s'il en a un. Une forme
 * sans texte dit laquelle (« Forme : Serveur ») : un pictogramme n'a souvent rien d'autre. Une
 * décoration aussi (« Autocollant : Étoile »).
 */
export function useObjectName() {
  const t = useT();
  return (object: BoardObject) => {
    if (object.kind === 'decoration') {
      const label = t(`decor.types.${object.decor}`);
      const text = decorName(t, object.decor, object.motif);
      return text ? t('whiteboard.objects.withText', { label, text }) : label;
    }
    const label = t(`whiteboard.objects.${object.kind}`);
    const text = object.text || (object.kind === 'shape' ? shapeLabel(t, object.shape) : '');
    return text ? t('whiteboard.objects.withText', { label, text }) : label;
  };
}

/**
 * Nom d'un connecteur pour un lecteur d'écran : « Connecteur de A à B », suivi de son étiquette.
 * Un bout dit ce qu'il relie : le nom de son objet, « un objet hors de l'écran » s'il n'est pas lu
 * ici, « un objet disparu » si le tableau ne l'a plus.
 */
export function useConnectorName() {
  const t = useT();
  const name = useObjectName();
  return (
    connector: BoardConnector,
    find: (id: string) => BoardObject | null | undefined,
    loose: (end: ConnectorEnd) => boolean,
  ) => {
    const end = (of: ConnectorEnd) => {
      const object = of.item ? find(of.item) : null;
      if (object) return name(object);
      return t(loose(of) ? 'whiteboard.connector.gone' : 'whiteboard.connector.away');
    };
    const label = t('whiteboard.connector.name', {
      from: end(connector.from),
      to: end(connector.to),
    });
    return connector.label
      ? t('whiteboard.objects.withText', { label, text: connector.label })
      : label;
  };
}
