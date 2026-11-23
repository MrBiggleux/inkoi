import { lazy } from 'react';

// Panneaux liés à l'éditeur : chargés à leur premier affichage (ils tirent ProseMirror, inutile
// au démarrage de la coque).
export const OutlinePanel = lazy(() =>
  import('@/features/panels/OutlinePanel').then((m) => ({ default: m.OutlinePanel })),
);
// Index du livre (L1.7).
export const IndexPanel = lazy(() =>
  import('@/features/panels/IndexPanel').then((m) => ({ default: m.IndexPanel })),
);
export const InsertPanel = lazy(() =>
  import('@/features/panels/InsertPanel').then((m) => ({ default: m.InsertPanel })),
);
// Journal (#110) : son calendrier n'est utile qu'une fois le panneau ouvert.
export const JournalPanel = lazy(() =>
  import('@/features/journal/JournalPanel').then((m) => ({ default: m.JournalPanel })),
);
// Étiquettes : la liste n'est utile qu'une fois le panneau ouvert.
export const TagsPanel = lazy(() =>
  import('@/features/tags/TagsPanel').then((m) => ({ default: m.TagsPanel })),
);
export const FormatPanel = lazy(() =>
  import('@/features/panels/FormatPanel').then((m) => ({ default: m.FormatPanel })),
);
