import { CURRENT_SCHEMAS, EMPTY_SCHEMAS, PAGE_KINDS } from './generated/core';
import type { Page, PageKind } from './types';

export { PAGE_KINDS };

/**
 * Dernier schéma de contenu que le cœur de cette version sait lire et écrire, par type : généré
 * depuis `content::current_schema` (crates/inkoi-core). Un schéma plus récent : lecture seule.
 * L'interface ne décide jamais du schéma d'un contenu ; le cœur le pose à l'enregistrement
 * (ADR 0006, ADR 0020 §7). Ce que l'interface sait dessiner peut être en retard : `drawnSchema`.
 */
export const currentSchema = (kind: string): number =>
  isKnownKind(kind) ? CURRENT_SCHEMAS[kind] : 1;

/**
 * Dernier schéma que l'interface sait dessiner, pour les types où elle est en retard sur celui que
 * le cœur sait ranger (`CURRENT_SCHEMAS`, généré depuis le cœur). Le cœur reçoit, range, fusionne
 * et synchronise ces contenus ; c'est l'éditeur qui ne s'ouvre pas.
 *
 * - **Carnet : plus de retard.** Au schéma 3, une page porte sa taille (`size`, ADR 0022 §1).
 *   Entre les lots 1 et 2 de l'ADR, l'interface dessinait encore toutes les pages en A4 et
 *   ouvrait ce carnet en lecture seule (§4, « Version publiée entre le lot 1 et le lot 2 »).
 *   Depuis le lot 2, chaque écran qui dessine une page de carnet lit sa taille par `pageSize`
 *   (`features/ink/pageSize.ts`) : la ligne est retirée, le carnet au schéma 3 s'ouvre dans son
 *   éditeur.
 * - **Tableau blanc : 0, aucun.** Le cœur connaît le type depuis le lot W1.1 de l'ADR 0023
 *   (rangement par régions, fusion, synchronisation) ; l'interface n'en a encore aucune vue. Un
 *   tableau ne peut venir que d'un appareil plus récent ou d'une archive : il s'ouvre comme une
 *   page d'un type inconnu, sans éditeur, et rien ne propose d'en créer (`hasView`).
 *   **À lever par le lot W1.2 de l'ADR 0023**, avec la vue : la ligne se retire.
 */
const DRAWN_SCHEMAS: Partial<Record<PageKind, number>> = { whiteboard: 0 };

/** Dernier schéma de contenu que l'interface sait dessiner et modifier, par type. */
export const drawnSchema = (kind: string): number =>
  isKnownKind(kind) ? Math.min(currentSchema(kind), DRAWN_SCHEMAS[kind] ?? Infinity) : 1;

/** Schéma d'une page neuve, sans contenu (`content::empty_schema`). */
export const emptySchema = (kind: string): number => (isKnownKind(kind) ? EMPTY_SCHEMAS[kind] : 1);

/** Type de page connu de cette version (sinon : page écrite par une version plus récente, #94). */
export function isKnownKind(kind: string): kind is PageKind {
  return (PAGE_KINDS as readonly string[]).includes(kind);
}

/**
 * L'interface a-t-elle une vue pour ce type ? Faux pour un type inconnu (#94), et pour un type que
 * seul le cœur connaît encore (`DRAWN_SCHEMAS` à 0). Une page d'un type sans vue se renomme, se
 * déplace et se met à la corbeille ; elle ne s'ouvre dans aucun éditeur, ne se copie pas, ne
 * s'exporte pas, ne devient pas un modèle, et rien ne propose d'en créer.
 */
export function hasView(kind: string): kind is PageKind {
  return isKnownKind(kind) && drawnSchema(kind) >= 1;
}

/**
 * Le cœur accepte-t-il de réécrire le contenu de cette page (`content::is_writable`) ? Faux : type
 * inconnu ou schéma plus récent que le sien, et il répond `readOnlyContent`. Pour le moteur de
 * démonstration, qui refuse comme le cœur ; un écran demande `isReadOnlyPage`.
 */
export function isWritableByCore(page: Pick<Page, 'kind' | 'schema'>): boolean {
  return isKnownKind(page.kind) && page.schema <= currentSchema(page.kind);
}

/**
 * Le contenu de cette page ne se modifie pas ici, et l'interface n'ouvre aucun éditeur : type
 * inconnu, ou schéma plus récent que celui qu'elle sait dessiner (`drawnSchema`).
 *
 * - Le plus souvent, le cœur refuserait de toute façon (`readOnlyContent`).
 * - Un type que le cœur sait écrire et que l'interface ne dessine pas encore fait exception
 *   (`DRAWN_SCHEMAS`) : aujourd'hui, le tableau blanc.
 */
export function isReadOnlyPage(page: Pick<Page, 'kind' | 'schema'>): boolean {
  return !isKnownKind(page.kind) || page.schema > drawnSchema(page.kind);
}
