import { describe, expect, it, vi } from 'vitest';

// Le stockage (IndexedDB) n'existe pas dans l'environnement de test.
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: {},
}));

const { documentAgendaItems, setMentionDone } = await import('./docAgenda');
const { buildEmojis, searchEmojis } = await import('./emoji');
const { dateChoices, personChoices } = await import('./mentions');
const { ensureView } = await import('./databaseView');

const date = (id: string, d: string, extra: object = {}) => ({
  type: 'dateMention',
  attrs: { id, date: d, time: null, reminder: 'none', done: false, ...extra },
});
const text = (t: string) => ({ type: 'text', text: t });

describe('dates et rappels des documents dans le panneau Tâches', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [text('Simple date '), date('a', '2026-10-22')] },
      {
        type: 'paragraph',
        content: [
          text("Point d'équipe "),
          date('b', '2026-10-22', { time: '09:00', reminder: '0' }),
        ],
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [
              {
                type: 'paragraph',
                content: [text('Envoyer le communiqué '), date('c', '2026-10-23')],
              },
            ],
          },
        ],
      },
    ],
  };

  it('rappels et dates de tâches seulement', () => {
    const items = documentAgendaItems('p', doc);
    expect(items.map((i) => [i.rowId, i.title, i.date, i.reminder, i.done])).toEqual([
      ['b', "Point d'équipe", '2026-10-22T09:00', '0', false],
      ['c', 'Envoyer le communiqué', '2026-10-23', 'none', false],
    ]);
  });

  it('cocher depuis le panneau coche la tâche, ou marque le rappel fait', () => {
    const checked = setMentionDone(doc, 'c', true);
    expect(documentAgendaItems('p', checked).find((i) => i.rowId === 'c')?.done).toBe(true);
    const done = setMentionDone(doc, 'b', true);
    expect(documentAgendaItems('p', done).find((i) => i.rowId === 'b')?.done).toBe(true);
    expect(documentAgendaItems('p', doc).every((i) => !i.done)).toBe(true);
  });
});

describe('emojis', () => {
  const list = buildEmojis(
    [
      { unicode: '🚀', hexcode: '1F680', label: 'fusée', tags: ['espace', 'décollage'] },
      { unicode: '🎉', hexcode: '1F389', label: 'cotillons', tags: ['fête'] },
      { unicode: '🍕', hexcode: '1F355', label: 'pizza', tags: ['fromage'] },
    ],
    [
      { '1F680': 'fusee', '1F389': 'cotillons' },
      { '1F680': 'rocket', '1F389': ['tada', 'party'] },
    ],
  );

  it('par nom français, code anglais ou mot associé', () => {
    expect(searchEmojis(list, 'fusée')[0].emoji).toBe('🚀');
    expect(searchEmojis(list, 'rock')[0].emoji).toBe('🚀');
    expect(searchEmojis(list, 'tada')[0].emoji).toBe('🎉');
    expect(searchEmojis(list, 'fete')[0].emoji).toBe('🎉');
    expect(searchEmojis(list, '')).toEqual([]);
  });

  it('par la règle commune du repli : lettres doubles et tirets (#520)', () => {
    const folded = buildEmojis(
      [
        { unicode: '👁️', hexcode: '1F441', label: 'œil', tags: ['regard'] },
        { unicode: '👛', hexcode: '1F45B', label: 'porte-monnaie', tags: ['argent'] },
      ],
      [],
    );
    expect(searchEmojis(folded, 'oeil')[0].emoji).toBe('👁️');
    expect(searchEmojis(folded, 'ŒIL')[0].emoji).toBe('👁️');
    expect(searchEmojis(folded, 'porte monnaie')[0].emoji).toBe('👛');
    expect(searchEmojis(folded, 'porte—monnaie')[0].emoji).toBe('👛');
  });
});

describe('mentions @', () => {
  const now = new Date(2026, 9, 21, 10, 0);

  it("« demain 9h » propose d'abord un rappel", () => {
    const [first, second] = dateChoices('demain 9h', now);
    expect(first.title).toBe('Rappel demain à 09:00');
    expect(first.kind === 'date' && first.reminder).toBe('0');
    expect(second.kind === 'date' && second.value).toEqual({ date: '2026-10-22', time: '09:00' });
    expect(dateChoices('', now).map((c) => c.title)).toEqual([
      "Aujourd'hui",
      'Demain',
      expect.stringMatching(/^lun/),
    ]);
    expect(dateChoices('Marie', now)).toEqual([]);
  });

  it('personnes connues, puis une nouvelle', () => {
    expect(personChoices(['Marie Curie', 'Paul'], 'mar').map((c) => c.title)).toEqual([
      'Marie Curie',
      'Mentionner « mar »',
    ]);
    expect(personChoices(['Paul'], 'paul').map((c) => c.title)).toEqual(['Paul']);
    expect(personChoices([], 'demain').length).toBe(0);
  });

  it('personnes trouvées sans leurs lettres spéciales (#520)', () => {
    const people = ['Đorđe Petrović', 'Jean-Luc', 'Zoé'];
    expect(personChoices(people, 'dorde').map((c) => c.title)[0]).toBe('Đorđe Petrović');
    expect(personChoices(people, 'jean luc').map((c) => c.title)[0]).toBe('Jean-Luc');
  });
});

describe('vue de base en ligne', () => {
  it("ajoute une vue kanban si la base n'en a pas", () => {
    const { db, viewId } = ensureView(null, 'board');
    expect(db.views.find((v) => v.id === viewId)?.type).toBe('board');
    const again = ensureView(db, 'board');
    expect(again.viewId).toBe(viewId);
    expect(again.db.views.length).toBe(db.views.length);
    expect(ensureView(db, null).viewId).toBeNull();
  });
});
