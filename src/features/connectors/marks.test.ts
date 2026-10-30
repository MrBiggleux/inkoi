import { CalendarDays, NotebookText, Plug, Webhook } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { HUES, hueOf, markOf } from './marks';

describe('markOf', () => {
  it('Jira et Confluence : logos officiels', () => {
    expect(markOf('jira').kind).toBe('logo');
    expect(markOf('confluence').kind).toBe('logo');
  });

  it('Webhook : icône connue et sa teinte', () => {
    expect(markOf('webhook')).toEqual({ kind: 'icon', icon: Webhook, hue: 'purple' });
  });

  it('Notion : icône teintée (pas de logo sous licence libre)', () => {
    expect(markOf('notion')).toEqual({ kind: 'icon', icon: NotebookText, hue: 'brown' });
  });

  it('Google Agenda : icône teintée, pas de logo sans licence libre', () => {
    expect(markOf('google-calendar')).toEqual({ kind: 'icon', icon: CalendarDays, hue: 'blue' });
  });

  it('connecteur inconnu : une prise à une teinte du thème, toujours la même', () => {
    const mark = markOf('trello');
    expect(mark).toEqual({ kind: 'icon', icon: Plug, hue: hueOf('trello') });
    expect(HUES).toContain(hueOf('trello'));
    expect(hueOf('trello')).toBe(hueOf('trello'));
  });
});
