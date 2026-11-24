import { describe, expect, it } from 'vitest';
import {
  completeRequest,
  diagramOutline,
  diagramTasks,
  flowMermaid,
  flowOrder,
  generateRequest,
  outlineDocument,
  outlineMarkdown,
  outlineToMindmap,
  parseCompletion,
  parseGenerated,
  parseOutline,
  tasksDocument,
} from './diagramAi';
import { simulateAnswer } from '@/lib/backend/demo';
import { mermaidToDiagram } from './mermaidImport';
import { mindTree } from './mindmap';
import type { DiagramContent } from './model';

const texts = (d: DiagramContent) => d.nodes.map((n) => n.text);

describe('plan Markdown', () => {
  it('lit une liste imbriquée, avec titre, cases, gras et bloc de code autour', () => {
    const outline = parseOutline(
      '```markdown\n# Voyage\n- **Transport**\n  - Train\n  - [ ] Réserver\n- Logement\n    - Hôtel\nUne phrase ignorée\n1. Budget\n```',
    );
    expect(outline.title).toBe('Voyage');
    expect(outline.items).toEqual([
      {
        text: 'Transport',
        children: [
          { text: 'Train', children: [] },
          { text: 'Réserver', children: [] },
        ],
      },
      { text: 'Logement', children: [{ text: 'Hôtel', children: [] }] },
      { text: 'Budget', children: [] },
    ]);
  });

  it('devient une carte mentale (un seul élément de tête : le sujet central)', () => {
    const d = outlineToMindmap(
      parseOutline('- Projet\n  - Équipe\n    - Léa\n  - Budget'),
      'Sujet',
    )!;
    expect(d.mode).toBe('mindmap');
    const tree = mindTree(d);
    const root = tree.byId.get(tree.roots[0])!;
    expect(root.text).toBe('Projet');
    expect((tree.children.get(root.id) ?? []).map((id) => tree.byId.get(id)!.text)).toEqual([
      'Équipe',
      'Budget',
    ]);
    // Titre et plusieurs branches : le titre est le sujet ; sans titre, le sujet de repli.
    expect(texts(outlineToMindmap(parseOutline('- A\n- B'), 'Sujet')!)[0]).toBe('Sujet');
    expect(outlineToMindmap(parseOutline('rien'), 'Sujet')).toBeNull();
  });

  it('aller-retour carte mentale → plan → document', () => {
    const d = outlineToMindmap(parseOutline('- Projet\n  - Équipe\n    - Léa\n  - Budget'), 'x')!;
    const outline = diagramOutline(d);
    expect(outlineMarkdown(outline)).toBe('- Projet\n  - Équipe\n    - Léa\n  - Budget');
    expect(diagramTasks(d)).toEqual(['Léa', 'Budget']);
    const doc = outlineDocument(outline);
    expect(doc.content![0]).toMatchObject({ type: 'heading', content: [{ text: 'Équipe' }] });
    expect(doc.content![1]).toMatchObject({ type: 'bulletList' });
    expect(tasksDocument(['Léa']).content![0]).toMatchObject({
      type: 'taskList',
      content: [{ type: 'taskItem', attrs: { checked: false } }],
    });
  });
});

describe('flux', () => {
  const flow = mermaidToDiagram(
    'flowchart TB\n  a([Début]) --> b[Saisir]\n  b --> c{Valide ?}\n  c -->|oui| d[Envoyer]\n  c -->|non| b',
  )!;

  it('étapes dans l’ordre du parcours, et plan numéroté', () => {
    expect(flowOrder(flow).map((n) => n.text)).toEqual(['Début', 'Saisir', 'Valide ?', 'Envoyer']);
    expect(outlineDocument(diagramOutline(flow)).content![0].type).toBe('orderedList');
  });

  it('se relit en Mermaid avec des identifiants courts', () => {
    const { code } = flowMermaid(flow);
    expect(code).toContain('n3{"Valide ?"}');
    expect(code).toContain('n3 -->|oui| n4');
    expect(texts(mermaidToDiagram(code)!)).toEqual(texts(flow));
  });
});

describe('génération et complétion', () => {
  it('demandes : seul le texte choisi part, consignes explicites', () => {
    const request = generateRequest('mindmap', 'Mon texte');
    expect(request.prompt).toContain('Mon texte');
    expect(request.prompt).toContain('liste Markdown imbriquée');
    expect(generateRequest('flow', 'x').prompt).toContain('flowchart TB');
  });

  it('réponse → diagramme proposé', () => {
    expect(
      parseGenerated('flow', '```mermaid\nflowchart LR\n a --> b\n```', 'x')!.nodes,
    ).toHaveLength(2);
    expect(parseGenerated('mindmap', '- Centre\n  - Idée', 'x')!.nodes).toHaveLength(2);
    expect(parseGenerated('flow', 'Désolé.', 'x')).toBeNull();
  });

  it('compléter une carte mentale : ajoute sans retirer ni renommer', () => {
    const d = outlineToMindmap(parseOutline('- Projet\n  - Équipe\n  - Budget'), 'x')!;
    expect(completeRequest(d, '').prompt).toContain('- Projet\n  - Équipe');
    const done = parseCompletion(d, '- Projet\n  - Équipe\n    - Léa\n    - Hugo\n  - Planning')!;
    expect(done.added).toBe(3);
    expect(texts(done.diagram).sort()).toEqual([
      'Budget',
      'Hugo',
      'Léa',
      'Planning',
      'Projet',
      'Équipe',
    ]);
    // « Budget », absent de la réponse, reste là.
    expect(parseCompletion(d, 'rien')).toBeNull();
  });

  it('compléter un flux : formes et liens nouveaux, identifiants courts reconnus', () => {
    const flow = mermaidToDiagram('flowchart TB\n  a[Saisir] --> b[Envoyer]')!;
    const done = parseCompletion(
      flow,
      '```mermaid\nflowchart TB\n  n1["Saisir"] --> n2["Envoyer"]\n  n2 --> n3["Archiver"]\n  n1 -.-> n3\n```',
    )!;
    expect(done.added).toBe(3);
    expect(texts(done.diagram)).toEqual(['Saisir', 'Envoyer', 'Archiver']);
    const archive = done.diagram.nodes[2];
    const send = done.diagram.nodes[1];
    // Posée sous la forme à laquelle elle se rattache, sans chevauchement.
    expect(archive.y).toBeGreaterThan(send.y + send.height);
    expect(done.diagram.edges.find((e) => e.target === archive.id && e.dashed)).toBeTruthy();
    expect(flow.nodes).toHaveLength(2);
  });
});

describe('moteur de démonstration', () => {
  const text =
    'Lancement du site. Préparer les maquettes avec l’équipe design. Si le client valide les maquettes ? Développer les pages et le formulaire. Publier le site en ligne.';

  it('génère une carte mentale et un logigramme lisibles', () => {
    const mind = parseGenerated('mindmap', simulateAnswer(generateRequest('mindmap', text)), 'x')!;
    expect(mind.nodes.length).toBeGreaterThan(4);
    const flow = parseGenerated('flow', simulateAnswer(generateRequest('flow', text)), 'x')!;
    expect(flow.nodes.some((n) => n.shape === 'diamond')).toBe(true);
    expect(flow.edges.some((e) => e.label === 'non')).toBe(true);
  });

  it('complète une carte mentale et un logigramme', () => {
    const mind = outlineToMindmap(parseOutline('- Projet\n  - Équipe'), 'x')!;
    expect(parseCompletion(mind, simulateAnswer(completeRequest(mind, '')))!.added).toBe(6);
    const flow = mermaidToDiagram('flowchart TB\n  a[Saisir] --> b[Envoyer]')!;
    const done = parseCompletion(flow, simulateAnswer(completeRequest(flow, '')))!;
    expect(done.added).toBeGreaterThanOrEqual(5);
    expect(done.diagram.nodes.map((n) => n.text)).toContain('Conforme ?');
  });
});
