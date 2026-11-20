import { describe, expect, it } from 'vitest';
import { isImageIcon } from './pageIcon';

describe('icône de page', () => {
  it('reconnaît une image sûre, pas un emoji ni une adresse douteuse', () => {
    expect(isImageIcon('data:image/png;base64,AA')).toBe(true);
    expect(isImageIcon('data:image/svg+xml;base64,AA')).toBe(true);
    expect(isImageIcon('https://www.notion.so/icons/star.svg')).toBe(true);
    expect(isImageIcon('📘')).toBe(false);
    expect(isImageIcon('http://exemple.org/i.png')).toBe(false);
    expect(isImageIcon('javascript:alert(1)')).toBe(false);
    expect(isImageIcon(null)).toBe(false);
  });
});
