/**
 * Règles du dépôt GitHub (rulesets), appliquées par scripts/github/protection.mjs.
 */

/** Application « GitHub Actions » : elle seule peut déclarer ces checks réussis. */
const GITHUB_ACTIONS = 15368;
/** Rôle « Repository admin » : sur un dépôt personnel, son propriétaire seul. */
const ADMINISTRATEUR = 5;

/** Noms des jobs de `ci.yml`, à l'identique : un nom qui change bloquerait toute fusion. */
export const CHECKS = [
  'Interface (format, lint, types, tests, build)',
  'Cœur Rust (fmt, clippy, tests)',
  'Cœur et synchronisation sous Windows',
];

/** Un ruleset se retrouve par son nom : en changer un ici en créerait un second sur GitHub. */
export const RULESETS = [
  {
    // La création reste permise : release-please pose l'étiquette avec le jeton de GitHub.
    name: 'Tags de version (v*) : ni déplacement ni suppression',
    target: 'tag',
    enforcement: 'active',
    conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } },
    bypass_actors: [],
    rules: [{ type: 'update' }, { type: 'deletion' }],
  },
  {
    name: 'main : PR et CI obligatoires',
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    // `pull_request` : l'auteur peut fusionner une PR sans CI (release-please, backlog), jamais
    // pousser directement sur `main`.
    bypass_actors: [
      { actor_id: ADMINISTRATEUR, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' },
    ],
    rules: [
      {
        type: 'pull_request',
        parameters: {
          // Aucune approbation : seul contributeur, l'auteur ne peut pas approuver ses PR.
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_extra_approval_for_unattributed_changes: true,
          require_last_push_approval: false,
          required_review_thread_resolution: false,
          required_reviewers: [],
          allowed_merge_methods: ['squash', 'merge'],
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: false,
          do_not_enforce_on_create: true,
          required_status_checks: CHECKS.map((context) => ({
            context,
            integration_id: GITHUB_ACTIONS,
          })),
        },
      },
    ],
  },
  {
    // Sans exception : la liste de contournement du ruleset précédent ne vaut pas pour celui-ci.
    name: 'main : ni suppression ni force-push',
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    bypass_actors: [],
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
  },
];

/** JSON aux clés triées : deux objets égaux s'écrivent pareil, quel que soit l'ordre de leurs clés. */
function stable(valeur) {
  if (Array.isArray(valeur)) return `[${valeur.map(stable).join(',')}]`;
  if (valeur && typeof valeur === 'object') {
    const cles = Object.keys(valeur).sort();
    return `{${cles.map((cle) => `${JSON.stringify(cle)}:${stable(valeur[cle])}`).join(',')}}`;
  }
  return JSON.stringify(valeur);
}

const estListeDeRegles = (liste) =>
  liste.length > 0 && liste.every((v) => v && typeof v === 'object' && 'type' in v);

/**
 * Chemins où `reel` (ce que GitHub renvoie) s'écarte d'`attendu` ; liste vide : rien à écrire.
 *
 * Seules les clés d'`attendu` comptent, GitHub en renvoie d'autres (identifiant, dates, liens).
 * Une liste se compare en entier, sans ordre : une règle ou un contournement en trop est un écart.
 */
export function ecarts(attendu, reel, chemin = '') {
  if (Array.isArray(attendu)) {
    if (!Array.isArray(reel)) return [chemin];
    if (estListeDeRegles(attendu)) {
      const types = new Set([...attendu, ...reel].map((regle) => regle?.type));
      return [...types].flatMap((type) => {
        const voulue = attendu.find((regle) => regle.type === type);
        const trouvee = reel.find((regle) => regle?.type === type);
        const ici = `${chemin}[${type}]`;
        return voulue && trouvee ? ecarts(voulue, trouvee, ici) : [ici];
      });
    }
    const tri = (liste) => liste.map(stable).sort().join('\n');
    return tri(attendu) === tri(reel) ? [] : [chemin];
  }
  if (attendu && typeof attendu === 'object') {
    if (!reel || typeof reel !== 'object' || Array.isArray(reel)) return [chemin];
    return Object.keys(attendu).flatMap((cle) =>
      ecarts(attendu[cle], reel[cle], chemin ? `${chemin}.${cle}` : cle),
    );
  }
  return attendu === reel ? [] : [chemin];
}
