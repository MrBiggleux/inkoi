import { useEffect } from 'react';
import { backend } from '@/lib/backend';
import { rowsStampOf, useWorkspace } from '@/store/workspace';
import type { DatabaseContent } from './model';
import { readDatabase } from './ops';
import { hasRelations, relationTargets, setRelatedDatabase, useRelationVersion } from './relations';

/**
 * Bases liées d'une base ouverte (#128) : la base elle-même est rangée à chaque changement, les
 * bases visées par ses relations sont lues une fois, puis relues quand elles sont enregistrées
 * ailleurs (date de modification de leur page). Renvoie la version des bases connues, à mettre
 * dans les dépendances des calculs (lignes visibles, agrégats) d'une base qui en dépend.
 */
export function useRelatedDatabases(pageId: string, db: DatabaseContent): number {
  useEffect(() => {
    setRelatedDatabase(pageId, db, false);
  }, [pageId, db]);

  const targets = relationTargets(db, pageId).join(',');
  // Sélecteur étroit : une chaîne, qui ne change que si les lignes d'une base liée ont été
  // enregistrées (pas le contenu d'une de ses fiches, `rowsStampOf`).
  const stamp = useWorkspace((s) =>
    targets
      ? targets
          .split(',')
          .map((id) => rowsStampOf(s, id))
          .join('|')
      : '',
  );
  useEffect(() => {
    if (!targets) return;
    let alive = true;
    for (const id of targets.split(',')) {
      void backend
        .getPage(id)
        .then((page) => {
          if (alive && page.kind === 'database') setRelatedDatabase(id, readDatabase(page.content));
        })
        // Base liée supprimée ou illisible : la relation s'affiche vide, rien n'est perdu.
        .catch(() => alive && setRelatedDatabase(id, null));
    }
    return () => {
      alive = false;
    };
  }, [targets, stamp]);

  const version = useRelationVersion((s) => s.version);
  return hasRelations(db) ? version : 0;
}
