import { describe, expect, it } from 'vitest';
import {
  GARDER,
  cleSuivante,
  corpsSuivi,
  ecartsBacklog,
  entreeDepuisIssue,
  epiquesAFermer,
  insererDansBacklog,
  insererDansRoadmap,
  issuesProbablementTraitees,
  numeroDeBranche,
  numerosFermes,
  references,
  resume,
} from './backlogSync.mjs';

const issue = (number, extra = {}) => ({
  number,
  title: `Issue ${number}`,
  body: '',
  state: 'open',
  auteur: 'auteur',
  association: 'OWNER',
  labels: [],
  ...extra,
});
const pr = (number, extra = {}) => ({
  number,
  title: 'feat: x',
  body: '',
  headRef: 'feat/x',
  baseRef: 'main',
  mergedAt: '2026-10-30T10:00:00Z',
  ...extra,
});

const backlog = {
  epiques: [
    {
      cle: 'C7',
      numero: 165,
      titre: 'Connecteur Jira étendu',
      domaines: ['connectors'],
      priorite: 'medium',
    },
    { cle: 'F1', numero: 27, titre: 'Outillage', domaines: ['ci'], priorite: 'high' },
  ],
  issues: [
    { cle: 'C7.5', numero: 167, epique: 'C7', titre: 'feat(jira): menu' },
    { cle: 'C7.3', numero: 170, epique: 'C7', titre: 'feat(jira): mes tickets' },
    { cle: 'F1.8', epique: 'F1', titre: 'chore: sans numéro' },
  ],
  gardees: [{ numero: 8 }],
};

describe('références des PR', () => {
  it('mots-clés de fermeture de GitHub, mentions et branches', () => {
    expect([...numerosFermes('Closes #12\nfixes: #3, resolved #4 et Résout #5')]).toEqual([
      12, 3, 4,
    ]);
    expect([...references('Épique : #165, voir #12 ; page#7 et &#38; ignorés')]).toEqual([165, 12]);
    expect(numeroDeBranche('claude/59-contrat-backend')).toBe(59);
    expect(numeroDeBranche('chore/213-synchronisation')).toBe(213);
    expect(numeroDeBranche('feat/jira-menu-rafraichissement')).toBeNull();
    expect(numeroDeBranche('release-please--branches--main')).toBeNull();
  });
});

describe('épiques et issues traitées', () => {
  it('une épique se ferme quand toutes ses sous-issues sont fermées', () => {
    const epiques = [
      issue(165, { labels: ['type: epic'] }),
      issue(27, { labels: ['type: epic'] }),
      issue(30, { labels: ['type: epic'] }),
      issue(31, { labels: ['type: epic'], state: 'closed' }),
    ];
    const sous = new Map([
      [
        165,
        [
          { number: 167, state: 'closed' },
          { number: 170, state: 'closed' },
        ],
      ],
      [
        27,
        [
          { number: 213, state: 'open' },
          { number: 155, state: 'closed' },
        ],
      ],
      [31, [{ number: 1, state: 'closed' }]],
    ]);
    expect(epiquesAFermer(epiques, sous).map((e) => e.number)).toEqual([165]);
  });

  it('branche, mention, autre base ou fermeture ratée ; épiques et issues gardées écartées', () => {
    const issues = [
      issue(59),
      issue(60),
      issue(61),
      issue(62),
      issue(63, { labels: [GARDER] }),
      issue(165, { labels: ['type: epic'] }),
      issue(70, { state: 'closed' }),
    ];
    const prs = [
      pr(100, { headRef: 'claude/59-contrat', body: 'Épique : #165\nVoir aussi #60 et #63' }),
      pr(101, { baseRef: 'dev', body: 'Closes #61' }),
      pr(102, { body: 'Closes #62\nCloses #70' }),
      pr(103, { headRef: 'claude/60-x', mergedAt: null }),
    ];
    const traitees = issuesProbablementTraitees({ issues, prs });
    expect(
      traitees.map((t) => [t.issue.number, t.raisons.map((r) => `${r.pr}:${r.motif}`)]),
    ).toEqual([
      [59, ['100:branche']],
      [60, ['100:mention']],
      [61, ['101:base']],
      [62, ['102:fermeture']],
    ]);
  });
});

describe('écarts avec le backlog', () => {
  it('issues absentes, numéros manquants et numéros inconnus', () => {
    const issues = [
      issue(1),
      issue(8),
      issue(27),
      issue(165, { title: 'Épique C7 : Connecteur Jira étendu' }),
      issue(167),
      issue(202, { state: 'closed' }),
      issue(213, { title: 'chore: sans numéro' }),
    ];
    const ecarts = ecartsBacklog({ issues, backlog });
    expect(ecarts.absentes.map((i) => i.number)).toEqual([202, 213]);
    expect(ecarts.sansNumero).toEqual([{ cle: 'F1.8', numero: 213 }]);
    expect(ecarts.numerosInconnus).toEqual([{ cle: 'C7.3', numero: 170 }]);
  });

  it("l'issue d'un inconnu n'est ni reportée, ni rapprochée par son titre", () => {
    const inconnu = { auteur: 'quelquun', association: 'NONE' };
    const issues = [
      issue(167, inconnu),
      issue(170),
      issue(27),
      issue(165),
      issue(300, { ...inconnu, body: '**Épique :** #165' }),
      issue(301, { ...inconnu, title: 'chore: sans numéro', association: 'CONTRIBUTOR' }),
      issue(302, { auteur: 'github-actions[bot]', association: 'NONE' }),
    ];
    const ecarts = ecartsBacklog({ issues, backlog });
    expect(ecarts.absentes.map((i) => i.number)).toEqual([302]);
    expect(ecarts.sansNumero).toEqual([]);
    // Reprise à la main dans le backlog (#167), elle n'y est pas dite introuvable.
    expect(ecarts.numerosInconnus).toEqual([]);
  });

  it("la reprise d'une pull request n'est pas l'issue du lot qui porte son titre", () => {
    const reprise = { state: 'closed', labels: ["pull request d'origine"] };
    const issues = [
      issue(27),
      issue(165),
      issue(167),
      // PR d'origine du lot F1.8, reprise sous son titre dans le dépôt neuf.
      issue(213, { ...reprise, title: 'chore: sans numéro' }),
      // Le backlog cite #170 : une reprise à ce numéro n'est pas son issue.
      issue(170, { ...reprise, title: 'feat(jira): mes tickets' }),
      issue(183, { state: 'closed', title: 'Numéro non attribué' }),
    ];
    const ecarts = ecartsBacklog({ issues, backlog });
    expect(ecarts.absentes).toEqual([]);
    expect(ecarts.sansNumero).toEqual([]);
    expect(ecarts.numerosInconnus).toEqual([{ cle: 'C7.3', numero: 170 }]);
  });
});

const CORPS_202 = `**Épique :** #165 · **Phase :** 1 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** #170

## Contexte

Le suivi de #170 récupère déjà les tickets assignés (non terminés) à chaque interrogation, échéance comprise. Ils rejoignent la liste des tâches.

## À faire

- [ ] Tickets assignés avec une échéance : \`AgendaPanel\` et \${rien}

---
_Generated by [Claude Code](https://claude.ai/code)_`;

describe('report des issues manquantes', () => {
  const nouvelle = issue(202, {
    title: "feat(jira): tickets assignés dans les tâches, avec rappel à l'échéance",
    body: CORPS_202,
    state: 'closed',
    labels: ['type: feature', 'area: connectors', 'phase: 1', 'priority: medium', 'cross-repo'],
  });

  it('clé suivante, résumé et entrée en texte libre', () => {
    expect(cleSuivante('C7', backlog.issues)).toBe('C7.6');
    expect(cleSuivante('C9', backlog.issues)).toBe('C9.1');
    expect(resume(CORPS_202)).toBe(
      'Le suivi de #170 récupère déjà les tickets assignés (non terminés) à chaque interrogation, échéance comprise.',
    );
    const entree = entreeDepuisIssue(nouvelle, backlog, 'C7.6');
    expect(entree.texte).toContain("    cle: 'C7.6',\n    numero: 202,\n    epique: 'C7',");
    expect(entree.texte).toContain(
      "titre: 'feat(jira): tickets assignés dans les tâches, avec rappel à l\\'échéance',",
    );
    expect(entree.texte).toContain("dependances: ['C7.3'],");
    expect(entree.texte).toContain("etiquettes: ['cross-repo'],");
    expect(entree.texte).not.toContain('priorite:');
    expect(entree.texte).not.toContain('domaines:');
    // Références résolues en clés, gabarit échappé, pied de Claude Code retiré.
    expect(entree.texte).toContain('**Épique :** {{C7}}');
    expect(entree.texte).toContain('Le suivi de {{C7.3}}');
    expect(entree.texte).toContain('\\`AgendaPanel\\` et \\${rien}');
    expect(entree.texte).not.toContain('Generated by');
    expect(entree.ligne).toBe(
      "- `feat(jira): tickets assignés dans les tâches, avec rappel à l'échéance` (M). Le suivi de #170 récupère déjà les tickets assignés (non terminés) à chaque interrogation, échéance comprise (#202).",
    );
    // L'entrée produite est du JavaScript valide qui redonne le texte d'origine.
    const objet = new Function(`return ${entree.texte.trim().replace(/,$/, '')}`)();
    expect(objet.corps).toContain('`AgendaPanel` et ${rien}');
    expect(entreeDepuisIssue(issue(300, { body: 'Sans épique' }), backlog, 'X.1')).toBeNull();
  });

  it('insertion dans backlog.mjs et dans la roadmap', () => {
    const source = `export const issues = [
  {
    cle: 'C7.5',
    numero: 167,
    epique: 'C7',
    titre: 'a',
  },
  {
    cle: 'F1.8',
    epique: 'F1',
    titre: 'b',
  },
];

export const gardees = [];
`;
    const entree = entreeDepuisIssue(nouvelle, backlog, 'C7.6');
    const resultat = insererDansBacklog(source, {
      entrees: [entree, { epique: 'C9', texte: "  {\n    cle: 'C9.1',\n  }," }],
      numeros: [{ cle: 'F1.8', numero: 213 }],
    });
    expect(resultat.indexOf("cle: 'C7.6'")).toBeGreaterThan(resultat.indexOf("cle: 'C7.5'"));
    expect(resultat.indexOf("cle: 'C7.6'")).toBeLessThan(resultat.indexOf("cle: 'F1.8'"));
    expect(resultat).toContain("cle: 'F1.8',\n    numero: 213,\n    epique: 'F1',");
    expect(resultat.indexOf("cle: 'C9.1'")).toBeLessThan(resultat.indexOf('export const gardees'));
    expect(resultat.indexOf("cle: 'C9.1'")).toBeGreaterThan(resultat.indexOf("cle: 'F1.8'"));
    // Relancer n'ajoute pas le numéro deux fois.
    expect(insererDansBacklog(resultat, { numeros: [{ cle: 'F1.8', numero: 213 }] })).toBe(
      resultat,
    );

    const roadmap = `**C7. Connecteur Jira étendu** (ajoutée le 29 octobre)

- \`feat(jira): menu\` (S). Premier menu ;
  suite de la ligne.
- \`feat(jira): mentions\` (M).

**C8. Confluence**
`;
    const { markdown, oubliees } = insererDansRoadmap(roadmap, [
      entree,
      { epique: 'Z9', ligne: '- x' },
    ]);
    expect(markdown).toContain(`- \`feat(jira): mentions\` (M).\n${entree.ligne}\n\n**C8.`);
    expect(oubliees.map((o) => o.epique)).toEqual(['Z9']);
  });
});

describe('issue de suivi', () => {
  const vide = { numerosInconnus: [] };
  it("rien à vérifier : pas d'issue", () => {
    expect(
      corpsSuivi({ fermees: [], traitees: [], ecarts: vide, nonReportees: [], pr: null }),
    ).toBeNull();
  });
  it('liste ce qui demande un avis, avec les liens', () => {
    const corps = corpsSuivi({
      fermees: [issue(165)],
      traitees: [{ issue: issue(59), raisons: [{ pr: 100, motif: 'branche' }] }],
      ecarts: { numerosInconnus: [{ cle: 'C7.3', numero: 999 }] },
      nonReportees: [issue(214)],
      pr: 220,
    });
    expect(corps).toContain('#220');
    expect(corps).toContain('#165');
    expect(corps).toContain('- [ ] #59 : #100 (branche de la PR)');
    expect(corps).toContain('- [ ] #214');
    expect(corps).toContain('`C7.3` : #999');
  });
});
