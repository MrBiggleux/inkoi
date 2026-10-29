import { markOf } from './marks';
import './connectors.css';

/**
 * Pastille d'un connecteur : son logo officiel s'il en a un, sinon une icône colorée aux
 * teintes du thème (lisible dans toutes les palettes, contraste élevé compris).
 *
 * Astuce React : un composant est une fonction ; `const { icon: Icon } = …` renomme la valeur
 * avec une majuscule pour pouvoir l'écrire `<Icon />` (JSX traite les minuscules comme des
 * balises HTML).
 */
export function ConnectorMark({ id, size = 36 }: { id: string; size?: number }) {
  const mark = markOf(id);
  if (mark.kind === 'logo')
    return (
      <span className="connector-mark logo" style={{ width: size, height: size }} aria-hidden>
        <img src={mark.src} alt="" draggable={false} />
      </span>
    );
  const { icon: Icon, hue } = mark;
  return (
    <span
      className="connector-mark tinted"
      data-hue={hue}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <Icon size={Math.round(size * 0.5)} />
    </span>
  );
}
