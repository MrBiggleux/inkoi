import { describe, expect, it } from 'vitest';
import type { PullRequestLists, RepoPullRequest } from '@bestiaire/connectors';
import { attentionOf, cleanOwners, filterPulls, itemsOf, totalOf } from './pullsModel';

const pr = (number: number, patch: Partial<RepoPullRequest> = {}): RepoPullRequest => ({
  repo: 'acme/api',
  id: `PR_${number}`,
  number,
  title: `PR ${number}`,
  author: 'zoe',
  authorAvatar: null,
  sourceBranch: `branche-${number}`,
  targetBranch: 'main',
  url: '',
  draft: false,
  state: 'open',
  review: 'none',
  reviewers: [],
  checks: 'none',
  checkRuns: [],
  comments: 0,
  additions: null,
  deletions: null,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});

describe('pull requests : listes, attention, recherche', () => {
  it('listes et totaux', () => {
    const lists: PullRequestLists = {
      authored: [pr(1)],
      reviewRequested: [pr(2), pr(3)],
      assigned: [],
      watched: [pr(4)],
      totals: { authored: 1, reviewRequested: 60, assigned: 0, watched: 1 },
    };
    expect(itemsOf(lists, 'review').map((p) => p.number)).toEqual([2, 3]);
    expect(totalOf(lists, 'review')).toBe(60);
    expect(itemsOf(null, 'watched')).toEqual([]);
  });

  it('attention : vérifications, changements demandés, conflits', () => {
    expect(attentionOf(pr(1))).toEqual([]);
    expect(
      attentionOf(pr(1, { checks: 'failure', review: 'changes-requested', conflicts: true })),
    ).toEqual(['checks', 'changes', 'conflicts']);
    expect(attentionOf(pr(1, { conflicts: null }))).toEqual([]);
  });

  it('recherche dans le titre, le dépôt, l’auteur, la branche et les étiquettes', () => {
    const items = [
      pr(1, { title: 'Export PDF', labels: [{ name: 'bug', color: 'f00', description: null }] }),
      pr(2, { repo: 'moi/carnet', author: 'lea' }),
    ];
    expect(filterPulls(items, 'pdf bug').map((p) => p.number)).toEqual([1]);
    expect(filterPulls(items, 'carnet#2').map((p) => p.number)).toEqual([2]);
    expect(filterPulls(items, 'lea').map((p) => p.number)).toEqual([2]);
    // Règle commune du repli (#520) : accents, lettres doubles, tirets.
    const special = [pr(3, { title: 'Cœur du rendu : porte-monnaie' }), pr(4, { author: 'Đorđe' })];
    expect(filterPulls(special, 'coeur porte monnaie').map((p) => p.number)).toEqual([3]);
    expect(filterPulls(special, 'dorde').map((p) => p.number)).toEqual([4]);
    expect(filterPulls(items, '')).toHaveLength(2);
  });

  it('propriétaires : valides, sans doublon, 5 au plus', () => {
    expect(cleanOwners(['@Acme', 'acme', 'x y', 'moi', 'a', 'b', 'c', 'd'])).toEqual([
      'Acme',
      'moi',
      'a',
      'b',
      'c',
    ]);
  });
});
