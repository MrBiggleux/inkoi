import { describe, expect, it } from 'vitest';
import { t } from '@/i18n';
import type { ImportReport } from '@/lib/archive';
import { importSummary } from './importSummary';

const report = (patch: Partial<ImportReport>): ImportReport => ({
  pages: 0,
  skipped: 0,
  attachments: 0,
  settings: 0,
  folderId: null,
  whiteboardsHeld: 0,
  whiteboardsAwaiting: 0,
  whiteboardsRealigned: 0,
  pagesRealigned: 0,
  statesRejected: [],
  ...patch,
});

describe('résumé de l’import d’une archive', () => {
  it('dit les pages arrivées et celles qui étaient déjà là', () => {
    expect(importSummary(report({ pages: 3, skipped: 1, whiteboardsHeld: 1 }), t)).toEqual({
      text: '3 pages importées, 1 déjà présente',
      quiet: true,
    });
    expect(importSummary(report({ skipped: 4 }), t)).toEqual({
      text: 'Rien à importer : toutes ces pages sont déjà là',
      quiet: true,
    });
  });

  // #656 : ce qui arrive à un tableau blanc sans ses états ne se passe jamais en silence.
  it('dit un tableau arrivé sans ses états, un tableau qui suit ses états et un état écarté', () => {
    const summary = importSummary(
      report({
        pages: 2,
        whiteboardsAwaiting: 1,
        whiteboardsRealigned: 2,
        statesRejected: [{ state: 'a@0,0', page: 'a', reason: 'unreadable' }],
      }),
      t,
    );
    expect(summary.quiet).toBe(false);
    expect(summary.text).toBe(
      '2 pages importées. ' +
        '1 tableau blanc est arrivé sans ses états de synchronisation : il reste en lecture seule. ' +
        "2 tableaux blancs ont repris le contenu gardé sur cet appareil ; celui de l'archive, différent, est dans leurs versions. " +
        '1 état de synchronisation illisible a été laissé de côté',
    );
  });

  // #647 : la page ne montre pas ce que porte l'archive, et on dit où le retrouver.
  it('dit une page qui a repris le contenu gardé ici', () => {
    expect(importSummary(report({ pages: 2, pagesRealigned: 1 }), t)).toEqual({
      text:
        '2 pages importées. ' +
        "1 page a repris le contenu gardé sur cet appareil ; celui de l'archive, différent, est dans ses versions",
      quiet: false,
    });
  });
});
