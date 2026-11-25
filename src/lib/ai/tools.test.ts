import type { Message, Reply, ToolCall } from '@bestiaire/ai';
import { describe, expect, it, vi } from 'vitest';
import { resultText, runToolConversation, type AiToolSpec, type ConversationIO } from './tools';

const tool = (name: string, write: boolean): AiToolSpec => ({
  name,
  connector: 'github',
  connectorName: 'GitHub',
  action: name.split('__')[1],
  title: name,
  description: '',
  inputSchema: { type: 'object' },
  write,
});
const TOOLS = [tool('github__issues', false), tool('github__comment_issue', true)];

const call = (id: string, name: string): ToolCall => ({ id, name, arguments: { repo: 'a/b' } });
const reply = (text: string, calls: ToolCall[] = []): Reply => ({
  text,
  toolCalls: calls,
  stop: calls.length ? 'tool-use' : 'end',
  cancelled: false,
});

function io(replies: Reply[], confirm: boolean): ConversationIO & { sent: Message[][] } {
  const sent: Message[][] = [];
  return {
    sent,
    converse: vi.fn(async (messages: Message[]) => {
      sent.push(messages);
      return replies.shift() ?? reply('fin');
    }),
    run: vi.fn(async (_name: string, _input: unknown, decision: string) => ({
      outcome: decision === 'refused' ? ('refused' as const) : ('run' as const),
      value: { ok: true },
    })),
    confirm: vi.fn(async () => confirm),
    onActivity: vi.fn(),
    describe: () => 'erreur',
  };
}

const user: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'Commente #3' }] }];

describe('Outils de l’IA : boucle de conversation (C4b.1)', () => {
  it('une lecture part d’elle-même, sans question', async () => {
    const x = io([reply('Je regarde.', [call('t1', 'github__issues')]), reply('3 issues.')], true);
    const result = await runToolConversation(user, TOOLS, x);
    expect(x.confirm).not.toHaveBeenCalled();
    expect(x.run).toHaveBeenCalledWith('github__issues', { repo: 'a/b' }, 'auto');
    expect(result.text).toBe('Je regarde.\n\n3 issues.');
    // Le second tour porte la réponse et le résultat de l'outil.
    expect(x.sent[1].map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(result.activity[0].status).toBe('done');
  });

  /** Critère de l'issue : aucune écriture sans confirmation. */
  it('une écriture refusée n’est jamais exécutée', async () => {
    const x = io(
      [reply('', [call('t1', 'github__comment_issue')]), reply('Bien, rien fait.')],
      false,
    );
    const result = await runToolConversation(user, TOOLS, x);
    expect(x.confirm).toHaveBeenCalledTimes(1);
    // Seul un appel « refusé » part (journalisé par le cœur, qui n'exécute rien).
    expect(x.run).toHaveBeenCalledWith('github__comment_issue', { repo: 'a/b' }, 'refused');
    expect(x.run).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'auto');
    expect(x.run).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'confirmed');
    expect(result.activity[0].status).toBe('refused');
    const toolResult = x.sent[1][2].content[0];
    expect(toolResult).toMatchObject({ type: 'toolResult', isError: true });
  });

  it('une écriture acceptée part avec la confirmation', async () => {
    const x = io([reply('', [call('t1', 'github__comment_issue')]), reply('Commenté.')], true);
    await runToolConversation(user, TOOLS, x);
    expect(x.run).toHaveBeenCalledWith('github__comment_issue', { repo: 'a/b' }, 'confirmed');
  });

  it('outil inconnu et trop de tours : jamais exécutés', async () => {
    const loop = Array.from({ length: 5 }, () => reply('', [call('t', 'github__issues')]));
    const x = io([reply('', [call('t0', 'rm_rf')]), ...loop, reply('stop')], true);
    await runToolConversation(user, TOOLS, x, 2);
    // Tour 0 : outil inconnu ; tour 1 : une lecture ; à partir du tour 2 : refusés.
    expect(x.run).toHaveBeenCalledTimes(1);
    expect(resultText('x'.repeat(20), 5)).toBe('xxxxx\n[…]');
  });
});
