// Vérification outillée des textes en dur (#64) : aucune chaîne visible en français ne doit
// rester dans le code, hors des fichiers de traduction (`src/i18n/locales/`). Le test lit
// chaque fichier avec l'analyseur de TypeScript (chaînes, gabarits, texte JSX ; les
// commentaires sont ignorés d'office) et signale ce qui ressemble à du français.
//
// Exceptions :
// - un fichier de `ALLOWED_FILES`, avec sa raison ;
// - une chaîne d'une propriété `keywords` (mots-clés de recherche, jamais affichés) ;
// - une ligne précédée d'un commentaire `i18n-ignore` (ou qui le porte), pour un texte qui
//   n'est jamais affiché (message de développeur, nom propre, exemple de formule…).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');

/** Fichiers exemptés, avec leur raison. */
const ALLOWED_FILES: Record<string, string> = {
  'lib/backend/demo.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoGoogleCalendar.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoNotion.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoGitHub.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoGitHubProjects.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoGitHubPulls.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoGitHubStats.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoAiTools.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoMcp.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoCraft.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoGoodnotes.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoOneNote.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoManuscript.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoLighten.ts': 'données simulées du moteur de démonstration',
  'lib/backend/demoSync.ts': 'données simulées du moteur de démonstration',
  'features/export/test-fixtures.ts': 'contenu des tests des exports',
  'features/whiteboard/test-fixtures/exportBoard.ts':
    'contenu des essais des exports du tableau blanc (lot W1.5), servi aussi aux essais en navigateur',
  'features/ink/test-fixtures/shapes.ts':
    'noms des tracés fabriqués pour les essais des formes reconnues (#702), jamais affichés',
  'lib/ai/index.ts': 'consignes envoyées au modèle, qui répond dans la langue du texte',
  'lib/ai/define.ts': 'consignes de « Définir » envoyées au modèle (L1.10)',
  'features/ai/review.ts': 'consignes de « Relire et corriger » envoyées au modèle (#103)',
  'features/ai/chat.ts': 'consignes de la discussion (#7) envoyées au modèle',
  'lib/ai/tools.ts': 'résultats d’outils rendus au modèle (refus, erreurs ; C4b.1)',
  'features/ai/pageAi.ts':
    'consignes de « Traduire la page » et « Mettre en forme » envoyées au modèle (#104)',
  'features/voice/formatTranscript.ts':
    'consignes de « Mettre en forme » une transcription, envoyées au modèle (#322)',
  'features/diagram/diagramAi.ts':
    'consignes de l’assistant du diagramme envoyées au modèle (#125)',
  'features/dashboard/aiProposal.ts':
    'consignes du tableau de bord proposé par l’IA, envoyées au modèle (C6.4)',
  'lib/naturalDate.ts': 'mots reconnus dans une saisie de date (lundi, demain…)',
  'i18n/languages.ts': 'nom de chaque langue dans sa propre langue',
};

/** Dossiers exemptés, avec leur raison. */
const ALLOWED_DIRS: Record<string, string> = {
  'i18n/locales/': 'fichiers de traduction',
  'help/':
    'aide intégrée (#74) : contenu en données, un fichier par langue, vérifié par help.test.ts',
  'lib/formula/':
    'langue des formules (noms français et anglais, messages) : traduction à part, avec le choix des noms de fonctions',
};

const ACCENTS = /[àâçéèêëîïôûùüÿœÀÂÇÉÈÊÎÔÛ«»]/;
/** Mots français courants dans l'interface (aucun n'est un mot anglais ni un identifiant). */
const WORDS =
  /\b(le|la|les|des|une|du|pour|avec|dans|sur|est|pas|aucun|aucune|par|vous|votre|vos|ou|et|au|aux|ouvrir|fermer|annuler|supprimer|ajouter|enregistrer|retour|suivant|rappel|nouveau|nouvelle|modifier|copier|coller|rechercher|valider|choisir|importer|exporter|jour|jours|semaine|mois|heure|heures|titre|tableau|carnet|dossier|fichier|lien|vide|oui|non|chargement|copie)\b/i;
/** Typographie française : espace avant les deux-points (« Rappel : », « … : {valeur} »). */
const FRENCH_COLON = /(^|\S) :(\s|$)/;
/** Chaîne technique : un seul mot sans accent (clé, classe, type MIME, identifiant…). */
const TECHNICAL = /^[\w.\-/:[\]="+*#@()]+$/;
/** Code CSS ou SVG embarqué. */
const MARKUP = /[{};<>]/;

function looksFrench(text: string, templatePart: boolean): boolean {
  const trimmed = text.trim();
  // Morceau de gabarit « … : ${valeur} » : séparateur à traduire (`common.labelled`).
  if (templatePart && FRENCH_COLON.test(text)) return true;
  if (!/[a-zA-Zà-ÿ]{2}/.test(trimmed)) return false;
  if (ACCENTS.test(trimmed)) return !MARKUP.test(trimmed) || /[«»]/.test(trimmed);
  if (TECHNICAL.test(trimmed) && !/^[A-Z]/.test(trimmed)) return false;
  if (MARKUP.test(trimmed)) return false;
  return WORDS.test(trimmed) || FRENCH_COLON.test(text);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Chaînes suspectes d'un fichier : `ligne: texte`. */
function scan(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  const kind = path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const lineOf = (pos: number) => source.getLineAndCharacterOfPosition(pos).line;
  const ignored = new Set<number>();
  text.split('\n').forEach((line, i) => {
    if (/(\/\/|\/\*|\{\/\*).*i18n-ignore/.test(line)) ignored.add(i).add(i + 1);
  });
  // Une exception posée sur une déclaration couvre tout ce qu'elle contient.
  const isIgnored = (node: ts.Node): boolean => {
    for (let n: ts.Node | undefined = node; n && !ts.isSourceFile(n); n = n.parent) {
      if (ignored.has(lineOf(n.getStart(source)))) return true;
      if (ts.isPropertyAssignment(n) && n.name.getText(source) === 'keywords') return true;
    }
    return false;
  };
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    let value: string | undefined;
    let templatePart = false;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const parent = node.parent;
      if (
        ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        ts.isLiteralTypeNode(parent) ||
        ts.isExternalModuleReference(parent)
      )
        return;
      value = node.text;
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      value = node.text;
      templatePart = true;
    } else if (ts.isJsxText(node)) {
      value = node.text;
    }
    if (value !== undefined && looksFrench(value, templatePart) && !isIgnored(node))
      found.push(`${lineOf(node.getStart(source)) + 1}: ${value.trim().slice(0, 80)}`);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('textes en dur', () => {
  it('reconnaît le français et laisse passer le reste', () => {
    expect(looksFrench('Ouvrir', false)).toBe(true);
    expect(looksFrench('Échéance dépassée', false)).toBe(true);
    expect(looksFrench(' : ', true)).toBe(true);
    expect(looksFrench('pour la page', false)).toBe(true);
    expect(looksFrench('editor.pages.open', false)).toBe(false);
    expect(looksFrench('image/svg+xml', false)).toBe(false);
    expect(looksFrench('page page-failure', false)).toBe(false);
    expect(looksFrench('Open the copy', false)).toBe(false);
    expect(looksFrench('font-family: "Inter"; color: #fff', false)).toBe(false);
  });

  it('aucune chaîne française hors des fichiers de traduction', () => {
    const report: string[] = [];
    for (const path of sourceFiles(ROOT)) {
      const name = relative(ROOT, path).split('\\').join('/');
      if (ALLOWED_FILES[name] || Object.keys(ALLOWED_DIRS).some((d) => name.startsWith(d)))
        continue;
      const found = scan(path);
      if (found.length) report.push(`src/${name}\n  ${found.join('\n  ')}`);
    }
    // En cas d'échec : déplacer le texte dans `src/i18n/locales/{fr,en,sr}/` et le lire par
    // `t()` / `useT()`, ou marquer `// i18n-ignore` un texte jamais affiché.
    expect(report.join('\n')).toBe('');
  });
});
