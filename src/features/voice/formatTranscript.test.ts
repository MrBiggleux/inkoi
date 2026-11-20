import { describe, expect, it } from 'vitest';
import { datesToMentions, formatRequest, transcriptChunks } from './formatTranscript';

const segments = [
  { start: 0, end: 2000, text: ' Bonjour, voici la note. ' },
  { start: 2000, end: 65_000, text: 'Il faut envoyer le devis lundi.' },
  { start: 65_000, end: 70_000, text: 'Et relire le compte rendu.' },
];

describe('mise en forme d’une transcription (#322)', () => {
  it('morceaux horodatés, coupés entre deux phrases', () => {
    expect(transcriptChunks(segments)).toEqual([
      '[0:00] Bonjour, voici la note.\n[0:02] Il faut envoyer le devis lundi.\n[1:05] Et relire le compte rendu.',
    ]);
    const parts = transcriptChunks(segments, 40);
    expect(parts).toHaveLength(3);
    expect(parts[1]).toBe('[0:02] Il faut envoyer le devis lundi.');
  });

  it('consignes : titre et résumé au premier morceau seulement, date du jour', () => {
    const first = formatRequest('[0:00] x', 0, 2, '2026-11-20');
    expect(first.prompt).toContain('partie 1 sur 2');
    expect(first.prompt).toContain('Résumé');
    expect(first.prompt).toContain('2026-11-20');
    expect(formatRequest('[0:00] x', 1, 2, '2026-11-20').prompt).not.toContain('Résumé');
    expect(formatRequest('[0:00] x', 0, 1, '2026-11-20').prompt).not.toContain('partie');
  });

  it('dates @AAAA-MM-JJ en mentions, hors code, dates invalides gardées', () => {
    let n = 0;
    const id = () => `d${++n}`;
    const doc = datesToMentions(
      [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: 'Envoyer le devis @2026-11-23 puis @2026-02-30.' },
                    { type: 'text', text: '@2026-11-24', marks: [{ type: 'code' }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
      id,
    );
    const paragraph = doc[0].content?.[0].content?.[0].content;
    expect(paragraph).toEqual([
      { type: 'text', text: 'Envoyer le devis ' },
      { type: 'dateMention', attrs: { id: 'd1', date: '2026-11-23' } },
      { type: 'text', text: ' puis @2026-02-30.' },
      { type: 'text', text: '@2026-11-24', marks: [{ type: 'code' }] },
    ]);
  });
});
