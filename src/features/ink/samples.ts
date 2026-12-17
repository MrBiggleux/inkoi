import { t } from '@/i18n';
import { INKS } from '@/features/theme/contentColors';
import type { TemplatePage } from '@/features/templates/builders';
import type { InkStroke, NotebookContent } from '@/lib/types';

/** A4 en paysage, en points : la taille d'une page ajustée à un PDF couché (ADR 0022 §1). */
const LANDSCAPE = { width: 841.89, height: 595.28 };

/**
 * Carnet d'exemple du moteur de démonstration (ADR 0022, lot 2) : une page en paysage entre deux
 * pages A4. Sert à regarder une page à sa taille (page, miniatures, défilement, comparaison de
 * versions) sans PDF ni autre appareil ; il n'est créé qu'en démo
 * (`seedWorkspace({ demo: true })`). L'application écrit la même taille quand on importe un PDF en paysage (`sizeForPdf`, lot 4).
 *
 * Les tracés sont calculés, en unités de page : la page en paysage fait 1000 × 707,1.
 */
export function sizedNotebookSample(): TemplatePage {
  const text = (key: 'sowing' | 'plan' | 'spring' | 'beds' | 'shed') =>
    t(`samples.demo.sizedNotebook.${key}`);
  /** Trait qui passe par ces points, avec la pression d'un stylet tenu sans appuyer. */
  const stroke = (
    id: string,
    color: string,
    size: number,
    points: [number, number][],
    tool: InkStroke['tool'] = 'pen',
  ): InkStroke => ({
    id,
    tool,
    color,
    size,
    points: points.map(([x, y], i) => ({ x, y, p: 0.45 + (i % 3) * 0.1 })),
  });
  /** Contour d'un rectangle, tracé d'un seul geste (les coins légèrement dépassés, à la main). */
  const box = (id: string, color: string, x: number, y: number, w: number, h: number) =>
    stroke(id, color, 4, [
      [x, y],
      [x + w / 2, y - 2],
      [x + w, y + 1],
      [x + w + 2, y + h / 2],
      [x + w, y + h],
      [x + w / 2, y + h + 2],
      [x - 1, y + h],
      [x - 2, y + h / 2],
      [x, y],
    ]);
  /** Ligne ondulée vers la droite : une rangée de semis, ou un mot souligné. */
  const wave = (id: string, color: string, x: number, y: number, length: number) =>
    stroke(
      id,
      color,
      3,
      Array.from({ length: 16 }, (_, i): [number, number] => [
        Math.round(x + (length * i) / 15),
        Math.round(y + Math.sin(i / 1.4) * 7),
      ]),
    );
  const [navy, red, green, ochre] = INKS;
  const content: NotebookContent = {
    paper: 'lined',
    paperColor: 'cream',
    pages: [
      {
        id: 'demo-sowing',
        texts: [
          { id: 'demo-sowing-title', text: text('sowing'), x: 90, y: 70, width: 700, size: 44 },
        ],
        strokes: [
          wave('demo-sowing-underline', red, 90, 150, 420),
          ...[0, 1, 2, 3, 4].map((row) =>
            wave(`demo-sowing-${row}`, navy, 120, 260 + row * 102, 520 - row * 60),
          ),
          stroke(
            'demo-sowing-mark',
            green,
            14,
            [
              [80, 246],
              [80, 690],
            ],
            'highlighter',
          ),
        ],
      },
      {
        // La page en paysage : elle porte sa taille, comme une page ajustée à un PDF couché.
        id: 'demo-plan',
        size: LANDSCAPE,
        paper: 'grid',
        paperColor: 'white',
        texts: [
          { id: 'demo-plan-title', text: text('plan'), x: 60, y: 36, width: 800, size: 38 },
          { id: 'demo-plan-beds', text: text('beds'), x: 130, y: 300, width: 300, size: 26 },
          { id: 'demo-plan-shed', text: text('shed'), x: 742, y: 560, width: 200, size: 26 },
        ],
        strokes: [
          box('demo-plan-fence', navy, 50, 120, 900, 550),
          box('demo-plan-bed-1', green, 100, 170, 360, 110),
          box('demo-plan-bed-2', green, 100, 350, 360, 110),
          box('demo-plan-bed-3', green, 100, 500, 360, 110),
          box('demo-plan-shed', ochre, 720, 480, 190, 150),
          wave('demo-plan-path', ochre, 500, 400, 200),
          wave('demo-plan-row-1', green, 120, 225, 320),
          wave('demo-plan-row-2', green, 120, 405, 320),
        ],
      },
      {
        id: 'demo-spring',
        texts: [
          { id: 'demo-spring-title', text: text('spring'), x: 90, y: 70, width: 700, size: 44 },
        ],
        strokes: [
          wave('demo-spring-underline', red, 90, 150, 380),
          ...[0, 1, 2].map((row) => wave(`demo-spring-${row}`, navy, 120, 260 + row * 102, 460)),
        ],
      },
    ],
  };
  return { kind: 'notebook', title: t('samples.demo.sizedNotebook.title'), icon: '🪴', content };
}
