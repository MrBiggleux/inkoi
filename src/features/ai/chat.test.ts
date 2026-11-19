import { describe, expect, it } from 'vitest';
import {
  chatRequest,
  isLockedJournal,
  readPersonalActions,
  recentMessages,
  type ChatMessage,
} from './chat';

const m = (role: ChatMessage['role'], text: string, extra: Partial<ChatMessage> = {}) =>
  ({ id: text, role, text, ...extra }) as ChatMessage;

describe('discussion : demande', () => {
  it('envoie la dernière question seule, sans page', () => {
    const request = chatRequest([m('user', 'Bonjour ?')], null);
    expect(request.prompt).toBe('Bonjour ?');
    expect(request.system).not.toContain('a partagé la page');
  });

  it('joint la transcription et la page accordée', () => {
    const request = chatRequest(
      [
        m('user', 'Résume'),
        m('assistant', 'Voici.'),
        m('assistant', 'oups', { error: true }),
        m('user', 'Plus court'),
      ],
      { title: 'Réunion', markdown: '# Réunion\n\n- Budget' },
    );
    expect(request.prompt).toBe(
      "Conversation jusqu'ici :\n\nUtilisateur :\nRésume\n\nAssistant :\nVoici.\n\n---\nPlus court",
    );
    expect(request.system).toContain('a partagé la page « Réunion »');
    expect(request.system).toContain('- Budget');
  });

  it('tronque une page trop longue et le dit', () => {
    const request = chatRequest([m('user', 'Q')], { title: 'Long', markdown: 'x'.repeat(50_000) });
    expect(request.system).toContain('seul le début est fourni');
    expect(request.system!.length).toBeLessThan(41_000);
  });

  it('garde les messages récents qui tiennent, toujours le dernier', () => {
    const messages = [
      m('user', 'a'.repeat(10)),
      m('assistant', 'b'.repeat(10)),
      m('user', 'c'.repeat(30)),
    ];
    expect(recentMessages(messages, 25).map((x) => x.text[0])).toEqual(['c']);
    expect(recentMessages(messages, 45).map((x) => x.text[0])).toEqual(['b', 'c']);
  });
});

describe('discussion : garde-fous', () => {
  it('reconnaît un journal verrouillé', () => {
    expect(isLockedJournal({ journal: { date: '2026-11-19', locked: true } })).toBe(true);
    expect(isLockedJournal({ journal: { date: '2026-11-19' } })).toBe(false);
    expect(isLockedJournal(null)).toBe(false);
  });

  it('lit les actions personnelles', () => {
    expect(
      readPersonalActions([
        { id: 'a', name: 'CR', prompt: 'Fais un compte rendu' },
        { id: 'a', name: 'Doublon', prompt: 'x' },
        { id: 'b', name: ' ', prompt: 'x' },
        { id: 'c', name: 'Vide', prompt: '' },
        null,
      ]).map((a) => a.id),
    ).toEqual(['a']);
    expect(readPersonalActions('oups')).toEqual([]);
  });
});
