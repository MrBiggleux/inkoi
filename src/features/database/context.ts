import { createContext, useContext } from 'react';
import type { DatabaseContent, Row, View } from './model';

export interface DatabaseContextValue {
  pageId: string;
  db: DatabaseContent;
  view: View;
  /** Lignes visibles de la vue active (filtres, recherche, tris appliqués). */
  rows: Row[];
  change: (update: (db: DatabaseContent) => DatabaseContent) => void;
  openRow: (rowId: string) => void;
}

export const DatabaseContext = createContext<DatabaseContextValue | null>(null);

/** Accès à la base ouverte depuis n'importe quel composant de la vue. */
export function useDatabase(): DatabaseContextValue {
  const value = useContext(DatabaseContext);
  // i18n-ignore : erreur de développement, jamais affichée.
  if (!value) throw new Error('useDatabase doit être utilisé dans une DatabaseView');
  return value;
}
