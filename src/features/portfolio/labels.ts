import { FileText, Image, Link2, StickyNote, Video, type LucideIcon } from 'lucide-react';
import { domainOf } from '@/lib/links';
import type { ItemKind, PortfolioItem } from './model';

export const KIND_ICONS: Record<ItemKind, LucideIcon> = {
  image: Image,
  video: Video,
  link: Link2,
  file: FileText,
  note: StickyNote,
};

/** Titre affiché : titre saisi, nom du fichier, domaine de l'adresse, ou « Sans titre ». */
export function itemTitle(item: PortfolioItem, untitled: string): string {
  return (
    item.title ||
    item.attachment?.name ||
    (item.url ? domainOf(item.url) : '') ||
    (item.kind === 'note' ? (item.text ?? '').split('\n')[0].slice(0, 60) : '') ||
    untitled
  );
}
