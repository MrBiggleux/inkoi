import { createContext, useContext } from 'react';
import type { DatabaseContent, Row, View } from './model';

export interface DatabaseContextValue {
  pageId: string;
  db: DatabaseContent;
  view: View;
  /** Lignes visibles de la vue active (filtres, recherche, tris appliqués). */
  rows: Row[];
  change: (update: (db: DatabaseContent) => DatabaseContent) => void;
  /**
   * Comme `change`, mais écrit tout de suite et attend le moteur : la promesse rejette si
   * l'écriture échoue. `row` : contenu riche d'une ligne écrit dans la même écriture, donc dans
   * la même transaction du cœur que les lignes (déplacer une image entre le contenu d'une ligne
   * et sa couverture, `useRowImageMove.ts`). En cas d'échec, la vue garde ce qu'elle affiche :
   * à l'appelant de le défaire.
   */
  commit: (
    update: (db: DatabaseContent) => DatabaseContent,
    row?: { rowId: string; content: unknown },
  ) => Promise<void>;
  /** Contenu riche à enregistrer pour une ligne (copie d'une ligne, #163). */
  stageContent: (rowId: string, content: unknown) => void;
  /** Aperçu d'une carte après l'enregistrement de son contenu (affichage seulement). */
  showPreview: (rowId: string, preview: Row['preview']) => void;
  /**
   * Ouvre une ligne : en volet par défaut (ADR 0021 §4) ; depuis une ligne déjà en pleine page,
   * à sa place. `'tab'` : dans un nouvel onglet (Ctrl/⌘ + clic, clic du milieu : `rowOpener`).
   */
  openRow: (rowId: string, how?: 'tab') => void;
}

export const DatabaseContext = createContext<DatabaseContextValue | null>(null);

/** Accès à la base ouverte depuis n'importe quel composant de la vue. */
export function useDatabase(): DatabaseContextValue {
  const value = useContext(DatabaseContext);
  // i18n-ignore : erreur de développement, jamais affichée.
  if (!value) throw new Error('useDatabase doit être utilisé dans une DatabaseView');
  return value;
}
