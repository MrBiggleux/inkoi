// Glisser-déposer dans les essais : jsdom n'a ni `DragEvent` ni `DataTransfer`, on émet un
// évènement qui en porte un, comme le moteur.
import { act } from 'react';

export interface DragData {
  files?: File[];
  /** Adresse (`text/uri-list`), comme celle d'une image tirée. */
  url?: string;
}

/** Émet `type` (`dragstart`, `dragover`, `drop`, `dragend`…) sur `target` et rend l'évènement. */
export function dragEvent(type: string, target: EventTarget, data: DragData = {}) {
  const files = data.files ?? [];
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      files,
      items: files.map((f) => ({ kind: 'file', type: f.type })),
      types: [...(files.length ? ['Files'] : []), ...(data.url ? ['text/uri-list'] : [])],
      dropEffect: 'none',
      effectAllowed: 'all',
      setData: () => {},
      getData: (format: string) => (format === 'text/uri-list' ? (data.url ?? '') : ''),
      clearData: () => {},
    },
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/**
 * Dépôt d'une image tirée dans la fenêtre, comme WebKit l'émet : `dragstart` sur `source`, puis
 * le fichier de l'image lâché sur `target`, et `dragend`.
 */
export function dragFromApp(source: Element, target: Element, files: File[]) {
  dragEvent('dragstart', source);
  dragEvent('dragover', target, { files });
  const drop = dragEvent('drop', target, { files });
  dragEvent('dragend', source);
  return drop;
}

/** Fichier venu du Finder : aucun `dragstart` dans la fenêtre. */
export function dropFromOutside(target: Element, files: File[]) {
  dragEvent('dragover', target, { files });
  return dragEvent('drop', target, { files });
}
