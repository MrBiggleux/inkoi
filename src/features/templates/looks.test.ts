import { describe, expect, it } from 'vitest';
import { readLook } from '@/features/appearance/model';
import { bookCover } from '@/features/library/model';
import { BOOK_ROLE_KEY } from '@/lib/book';
import { TEMPLATES } from './catalog';
import { TEMPLATE_STYLES } from './looks';

describe('apparence des modèles (#117)', () => {
  it('chaque modèle du catalogue a une apparence et une couverture', () => {
    expect(Object.keys(TEMPLATE_STYLES).sort()).toEqual(TEMPLATES.map((t) => t.id).sort());
  });

  it.each(TEMPLATES.map((t) => [t.id, t] as const))(
    '%s : apparence lisible, couverture de la palette',
    (id, template) => {
      const page = template.build();
      const style = TEMPLATE_STYLES[id as keyof typeof TEMPLATE_STYLES];
      // Tout ce qui est enregistré se relit tel quel (aucune valeur inconnue ignorée).
      expect(readLook(page.appearance)).toEqual('look' in style ? style.look : {});
      const cover = bookCover('page', page.appearance);
      expect(cover.style).toBe('color');
      expect(cover.pattern).toBe(style.cover.pattern);
    },
  );

  it('une apparence déjà présente est gardée', () => {
    const essay = TEMPLATES.find((t) => t.id === 'essai')!.build();
    // Les parties du livre gardent leur rôle ; seule la page principale reçoit la couverture.
    expect(essay.appearance?.cover).toBeDefined();
    expect(essay.children?.some((c) => c.appearance?.[BOOK_ROLE_KEY])).toBe(true);
    expect(essay.children?.every((c) => !c.appearance?.cover)).toBe(true);
  });
});
