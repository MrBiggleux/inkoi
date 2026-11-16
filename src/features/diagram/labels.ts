import type { Translate } from '@/i18n';
import { isShapeId, shapeDef } from './library';

/** Nom traduit d'une forme ; l'identifiant brut pour une forme inconnue (version plus récente). */
export const shapeLabel = (t: Translate, shape: string): string =>
  isShapeId(shape) ? t(`diagram.shapes.${shape}`) : shape;

/** Formes dont le texte de départ est traduit (`diagram.defaults`). */
type WithDefault = 'umlClass' | 'umlInterface' | 'erTable';

/** Texte de départ d'une nouvelle forme : sections d'une classe UML, colonnes d'une table. */
export const shapeDefaultText = (t: Translate, shape: string): string =>
  shapeDef(shape).defaultText && shapeDef(shape).id === shape
    ? t(`diagram.defaults.${shape as WithDefault}`)
    : '';
