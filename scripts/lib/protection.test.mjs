import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHECKS, RULESETS, ecarts } from './protection.mjs';

describe('règles du dépôt', () => {
  it('exige exactement les jobs de ci.yml', () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    // Quatre espaces : le nom d'un job, pas celui du workflow ni d'une étape.
    const jobs = [...ci.matchAll(/^ {4}name: (.+)$/gm)].map((m) => m[1]);
    expect(jobs).toEqual(CHECKS);
  });

  it('donne un nom distinct à chaque ruleset : le script les retrouve par leur nom', () => {
    const noms = RULESETS.map((regles) => regles.name);
    expect(new Set(noms).size).toBe(noms.length);
  });
});

describe('écarts entre les règles voulues et celles de GitHub', () => {
  const [, principal] = RULESETS;
  /** Ce que GitHub renvoie : les mêmes règles, avec ses propres champs et un autre ordre. */
  const renvoye = () => ({
    id: 42,
    node_id: 'RRS_x',
    created_at: '2026-12-30T00:00:00Z',
    ...structuredClone(principal),
    rules: structuredClone(principal.rules).reverse(),
  });

  it('ne voit aucun écart quand seuls l’ordre et les champs de GitHub diffèrent', () => {
    expect(ecarts(principal, renvoye())).toEqual([]);
  });

  it('nomme le paramètre qui a changé', () => {
    const reel = renvoye();
    reel.rules.find((r) => r.type === 'pull_request').parameters.required_approving_review_count =
      1;
    expect(ecarts(principal, reel)).toEqual([
      'rules[pull_request].parameters.required_approving_review_count',
    ]);
  });

  it('voit un check retiré, une règle en trop et une règle manquante', () => {
    const sansCheck = renvoye();
    sansCheck.rules
      .find((r) => r.type === 'required_status_checks')
      .parameters.required_status_checks.pop();
    expect(ecarts(principal, sansCheck)).toEqual([
      'rules[required_status_checks].parameters.required_status_checks',
    ]);

    const enTrop = renvoye();
    enTrop.rules.push({ type: 'required_signatures' });
    expect(ecarts(principal, enTrop)).toEqual(['rules[required_signatures]']);

    const manquante = renvoye();
    manquante.rules = manquante.rules.filter((r) => r.type !== 'pull_request');
    expect(ecarts(principal, manquante)).toEqual(['rules[pull_request]']);
  });

  it('voit un contournement ajouté à un ruleset qui n’en a pas', () => {
    const [etiquettes] = RULESETS;
    const reel = structuredClone(etiquettes);
    reel.bypass_actors.push({ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' });
    expect(ecarts(etiquettes, reel)).toEqual(['bypass_actors']);
  });

  it('voit un ruleset désactivé', () => {
    expect(ecarts(principal, { ...renvoye(), enforcement: 'disabled' })).toEqual(['enforcement']);
  });
});
