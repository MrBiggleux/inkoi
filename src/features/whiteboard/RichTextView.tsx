import { memo, type CSSProperties, type ReactNode } from 'react';
import { lineNumbers, listIndent, type RichRun, type RichText } from './richText';

/** Un morceau de texte dans son style : les mêmes balises que l'éditeur (`richEditing.ts`). */
function Run({ run }: { run: RichRun }) {
  let content: ReactNode = run.text;
  if (run.strike) content = <s>{content}</s>;
  if (run.italic) content = <i>{content}</i>;
  if (run.bold !== undefined)
    content = run.bold ? <b>{content}</b> : <span className="wb-regular">{content}</span>;
  if (!run.link) return content;
  // Pas un `<a>` : sous l'encre, l'objet ne reçoit pas le pointeur. Le lien s'ouvre par la vue
  // (⌘/Ctrl + clic) ou par la barre de la sélection.
  return (
    <span className="wb-link" data-link={JSON.stringify(run.link)}>
      {content}
    </span>
  );
}

/**
 * Le texte mis en forme d'un objet (issue 703), à l'écran. `scene.ts` refait cette mise en page
 * pour les exports, ligne pour ligne. Un texte sans mise en forme ne passe pas ici : il reste un
 * seul nœud de texte.
 */
export const RichTextView = memo(function RichTextView({ rich }: { rich: RichText }) {
  const numbers = lineNumbers(rich);
  return (
    <span className="wb-rich">
      {rich.map((line, n) => (
        <span
          key={n}
          className="wb-line"
          data-list={line.list}
          data-checked={line.list === 'check' ? !!line.checked : undefined}
          data-marker={
            line.list === 'number' ? `${numbers[n]}.` : line.list === 'bullet' ? '•' : undefined
          }
          style={line.list && ({ '--wb-indent': `${listIndent(numbers[n])}em` } as CSSProperties)}
        >
          {/* La case reçoit le toucher (`richHit`) ; son dessin est au CSS. */}
          {line.list === 'check' && <span className="wb-check" data-line={n} />}
          {line.runs.map((run, i) => (
            <Run key={i} run={run} />
          ))}
        </span>
      ))}
    </span>
  );
});
