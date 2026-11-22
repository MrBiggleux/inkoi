import type { BookContent } from '@/lib/types';

/**
 * Mise en page effective d'un livre (L1.3), côté interface : mêmes valeurs par défaut que le
 * cœur (`BookContent::effective`, `crates/inkoi-core/src/book.rs`). Logique pure, testée.
 */

export const PAGE_PRESETS = ['a5', '6x9', 'a4', 'custom'] as const;
export type Preset = (typeof PAGE_PRESETS)[number];

/** Dimensions des formats prédéfinis, en millimètres (largeur, hauteur). */
const SIZES: Record<Exclude<Preset, 'custom'>, [number, number]> = {
  a5: [148, 210],
  '6x9': [152.4, 228.6],
  a4: [210, 297],
};

export interface EffectiveLayout {
  format: { preset: string; width?: number; height?: number };
  margins: { inner: number; outer: number; top: number; bottom: number };
  fonts: { body: string; headings: string; size: number; lineHeight: number };
  noteNumbering: 'chapter' | 'book';
  chaptersOnRecto: boolean;
  runningHeads: boolean;
  pageNumbers: boolean;
}

export function layoutOf(content: BookContent | null | undefined): EffectiveLayout {
  const c = content ?? {};
  return {
    format: c.format ?? { preset: 'a5' },
    margins: c.margins ?? { inner: 20, outer: 15, top: 18, bottom: 20 },
    fonts: c.fonts ?? { body: 'serif', headings: 'serif', size: 11, lineHeight: 1.4 },
    noteNumbering: c.noteNumbering ?? 'chapter',
    chaptersOnRecto: c.chaptersOnRecto ?? true,
    runningHeads: c.runningHeads ?? true,
    pageNumbers: c.pageNumbers ?? true,
  };
}

/** Largeur et hauteur de la page en millimètres (format libre : ses dimensions, sinon A5). */
export function pageSize(format: EffectiveLayout['format']): [number, number] {
  if (format.preset === 'custom' && format.width && format.height)
    return [format.width, format.height];
  return SIZES[format.preset as Exclude<Preset, 'custom'>] ?? SIZES.a5;
}
