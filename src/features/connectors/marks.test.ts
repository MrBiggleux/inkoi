import { Plug } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { HUES, hueOf, markOf } from './marks';

describe('markOf', () => {
  it('logos officiels des connecteurs intégrés', () => {
    for (const id of ['jira', 'confluence', 'github', 'google-calendar', 'notion', 'webhook'])
      expect(markOf(id).kind, id).toBe('logo');
  });

  it('connecteur inconnu : une prise à une teinte du thème, toujours la même', () => {
    const mark = markOf('trello');
    expect(mark).toEqual({ kind: 'icon', icon: Plug, hue: hueOf('trello') });
    expect(HUES).toContain(hueOf('trello'));
    expect(hueOf('trello')).toBe(hueOf('trello'));
  });
});
