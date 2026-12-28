import { describe, expect, it } from 'vitest';
import type { AiToolSpec } from '@/lib/ai/tools';
import {
  buttonTools,
  EMPTY_BUTTON,
  fromDrafts,
  readButton,
  templateBlocks,
  toDrafts,
  toolFields,
} from './model';

const schema = {
  type: 'object',
  required: ['repo', 'number'],
  properties: {
    body: { type: 'string' },
    repo: { type: 'string', description: 'Dépôt' },
    number: { type: 'integer' },
    labels: { type: 'array', items: { type: 'string' } },
    state: { enum: ['open', 'closed'] },
    done: { type: ['boolean', 'null'] },
    review: { type: 'object' },
  },
};
const fields = toolFields(schema);

describe('bouton (#21)', () => {
  it('relit un bouton venu d’ailleurs sans lui faire confiance', () => {
    expect(readButton({ action: 'tool', label: 3, input: [] })).toEqual(EMPTY_BUTTON);
    expect(readButton({ action: 'rm', tool: 'x' }).action).toBeNull();
    expect(readButton({ action: 'template' }).action).toBeNull();
    expect(readButton({ action: 'template', templateId: 't', place: '/etc' })).toMatchObject({
      action: 'template',
      place: 'here',
    });
  });

  it('ne propose ni les lectures, ni les webhooks (leur adresse est un secret)', () => {
    const tool = (name: string, connector: string, write: boolean) =>
      ({ name, connector, write }) as AiToolSpec;
    const list = [
      tool('github__issues', 'github', false),
      tool('github__comment_issue', 'github', true),
      tool('webhook__send', 'webhook', true),
    ];
    expect(buttonTools(list).map((s) => s.name)).toEqual(['github__comment_issue']);
  });

  it('tire les champs du schéma, les obligatoires d’abord', () => {
    expect(fields.map((f) => [f.key, f.kind])).toEqual([
      ['repo', 'text'],
      ['number', 'integer'],
      ['body', 'long'],
      ['labels', 'list'],
      ['state', 'choice'],
      ['done', 'boolean'],
      ['review', 'json'],
    ]);
    expect(toolFields({})).toEqual([]);
  });

  it('écrit et relit les paramètres sans rien perdre', () => {
    const input = {
      repo: 'a/b',
      number: 3,
      body: 'Oui',
      labels: ['bug', 'ux'],
      state: 'open',
      done: false,
      review: { event: 'comment' },
    };
    expect(fromDrafts(fields, toDrafts(fields, input))).toEqual({
      input,
      missing: [],
      invalid: [],
    });
  });

  it('ce que la fenêtre d’accord ne peut pas montrer ne part pas', () => {
    const drafts = toDrafts(fields, { repo: 'a/b', number: 1, cache: 'caché' });
    expect(fromDrafts(fields, drafts).input).toEqual({ repo: 'a/b', number: 1 });
  });

  it('un champ nommé comme une méthode d’objet reste vide', () => {
    const odd = toolFields({ properties: { toString: { type: 'string' } } });
    expect(toDrafts(odd, {})).toEqual({ toString: '' });
  });

  it('signale les obligatoires vides et les valeurs illisibles', () => {
    const read = fromDrafts(fields, {
      repo: ' ',
      number: '1,5',
      state: 'peut-être',
      done: 'oui',
      review: '{',
    });
    expect(read).toEqual({
      input: {},
      missing: ['repo'],
      invalid: ['number', 'state', 'done', 'review'],
    });
  });

  it('retire les identifiants de bloc d’un modèle, à toute profondeur', () => {
    const content = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [{ type: 'listItem', attrs: { blockId: 'abc123', x: 1 } }],
        },
      ],
    };
    expect(templateBlocks(content)[0].content![0].attrs).toEqual({ blockId: null, x: 1 });
    expect(templateBlocks(null)).toEqual([]);
  });
});
