import { readDiagram } from '@/features/diagram/ops';
import type { Translate } from '@/i18n';
import { backend } from '@/lib/backend';
import { startPendingSaves } from '@/lib/hooks';
import type { Page, PageSummary } from '@/lib/types';
import { boardToWhiteboard, type ConversionReport } from './fromDiagram';
import { pace } from './pace';

/*
 * « Convertir en tableau blanc » (ADR 0023 § 5, lot W1.6) : la page Diagramme en mode `board` est
 * relue, convertie (`fromDiagram.ts`, fonction pure), et le cœur crée le tableau juste après
 * elle, en une fois (`whiteboards_create_beside`). L'original n'est pas touché ; un refus ne
 * laisse aucune page.
 */

/** Pourquoi une page ne se convertit pas. */
export type BoardRefusal = 'newer' | 'invalid' | 'notBoard';

/** La page ne se convertit pas : la raison se dit à l'utilisateur (`whiteboard.convert.refused`). */
export class BoardNotConvertible extends Error {
  constructor(readonly reason: BoardRefusal) {
    // i18n-ignore : jamais affiché, l'interface traduit `reason`.
    super(`diagramme non convertible : ${reason}`);
  }
}

/**
 * Ce qui empêche de convertir une page ; `null` : c'est un diagramme en mode `board` qui se lit.
 * Une page vierge (contenu `null`) est un diagramme vide en mode flux : rien à convertir.
 */
export function boardRefusal(page: Pick<Page, 'kind' | 'content'>): BoardRefusal | null {
  if (page.kind !== 'diagram') return 'notBoard';
  const read = readDiagram(page.content);
  if (!read.ok) return read.reason;
  return read.diagram.mode === 'board' ? null : 'notBoard';
}

/**
 * Titre de la copie : celui du diagramme suivi de « (tableau blanc) » ; s'il est déjà porté par
 * une page voisine (une conversion précédente), un numéro le suit, le premier libre.
 */
export function convertedTitle(title: string, siblings: readonly string[], t: Translate): string {
  const named = title.trim();
  const base = named
    ? t('whiteboard.convert.title', { title: named })
    : t('whiteboard.convert.untitled');
  if (!siblings.includes(base)) return base;
  for (let n = 2; ; n++) {
    const numbered = t('whiteboard.convert.numbered', { title: base, n });
    if (!siblings.includes(numbered)) return numbered;
  }
}

export interface ConvertedBoard {
  /** Le tableau créé, en page légère. */
  page: Page;
  report: ConversionReport;
}

/**
 * Convertit la page `id` et crée le tableau à côté d'elle. `siblings` : les pages de l'arbre, pour
 * un titre que ses voisines ne portent pas. Rejette `BoardNotConvertible` si la page n'est pas un
 * diagramme en mode `board` lisible, ou l'erreur du moteur si la création est refusée : dans les
 * deux cas, rien n'a été créé.
 */
export async function convertBoard(
  id: string,
  siblings: readonly PageSummary[],
  t: Translate,
): Promise<ConvertedBoard> {
  // Le dernier geste du diagramme ouvert attend peut-être son enregistrement retardé : il part
  // d'abord, pour que la copie le porte.
  await startPendingSaves().started;
  const source = await backend.getPage(id);
  const refusal = boardRefusal(source);
  if (refusal) throw new BoardNotConvertible(refusal);
  const read = readDiagram(source.content);
  if (!read.ok) throw new BoardNotConvertible(read.reason);
  const { content, report } = boardToWhiteboard(read.diagram);
  // Un très grand diagramme (9 500 éléments, 8 Mo) : sa conversion puis sa mise en texte pour le
  // moteur feraient une seule tâche de près de 100 ms. La main est rendue entre les deux.
  await pace().pause();
  const taken = siblings
    .filter((page) => page.parentId === source.parentId && page.id !== source.id)
    .map((page) => page.title);
  const page = await backend.createWhiteboardBeside(id, {
    title: convertedTitle(source.title, taken, t),
    icon: source.icon,
    cover: source.cover,
    content,
  });
  return { page, report };
}
