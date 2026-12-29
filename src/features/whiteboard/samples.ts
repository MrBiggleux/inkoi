import { t } from '@/i18n';
import { doc, h, p, type TemplatePage } from '@/features/templates/builders';
import { backend } from '@/lib/backend';
import { readingOrder, readItems } from './model';

/**
 * Tableau blanc d'exemple du moteur de démonstration (ADR 0023, lot W1.1) : un cadre, des
 * post-its, une forme de base et une de la bibliothèque des diagrammes (lot W1.4), un texte, deux
 * connecteurs (une courbe étiquetée, un tracé à angles droits) et quelques tracés, sur trois
 * régions du plan.
 * Sert aux essais du contrat (`getWhiteboardRegions`, `writeWhiteboard`) en attendant la vue du
 * lot W1.2 ; il n'est créé qu'en démo (`seedWorkspace({ demo: true })`).
 *
 * Forme enregistrée : `docs/formats/whiteboard.md`. Le contenu est écrit en entier, sans clé
 * d'empilement choisie ici au-delà de l'ordre de départ : le cœur tient les suivantes.
 */
export function whiteboardSample(): TemplatePage {
  const text = (
    key:
      | 'frame'
      | 'idea'
      | 'question'
      | 'decision'
      | 'step'
      | 'heading'
      | 'leadsTo'
      | 'later'
      | 'launch',
  ) => t(`samples.demo.whiteboard.${key}`);
  // Un trait d'encre ondulé de `from` vers la droite : assez de points pour ressembler à un geste.
  const stroke = (id: string, z: string, x: number, y: number, length: number) => ({
    id,
    type: 'stroke',
    z,
    tool: 'pen',
    color: 'currentColor',
    size: 3,
    points: Array.from({ length: 24 }, (_, i) => ({
      x: x + (length * i) / 23,
      y: y + Math.round(Math.sin(i / 2) * 6),
      p: 0.5,
    })),
  });
  const note = (id: string, z: string, x: number, y: number, hue: string, value: string) => ({
    id,
    type: 'note',
    z,
    x,
    y,
    width: 200,
    height: 200,
    rotate: 0,
    hue,
    text: value,
    fontSize: 20,
    bold: false,
  });
  return {
    kind: 'whiteboard',
    title: t('samples.demo.whiteboard.title'),
    icon: '🧭',
    content: {
      schema: 1,
      background: 'dots',
      items: [
        {
          id: 'demo-frame',
          type: 'frame',
          z: 'a0',
          x: -60,
          y: -80,
          width: 1000,
          height: 520,
          title: text('frame'),
          hue: null,
        },
        note('demo-idea', 'a1', 0, 0, 'yellow', text('idea')),
        note('demo-question', 'a2', 260, 0, 'blue', text('question')),
        note('demo-decision', 'a3', 520, 40, 'green', text('decision')),
        {
          id: 'demo-step',
          type: 'shape',
          z: 'a4',
          shape: 'rounded',
          x: 300,
          y: 280,
          width: 160,
          height: 90,
          rotate: 0,
          hue: 'purple',
          fill: true,
          text: text('step'),
          bold: false,
        },
        {
          id: 'demo-link',
          type: 'connector',
          z: 'a5',
          from: { item: 'demo-question', side: 'bottom', point: { x: 360, y: 200 } },
          to: { item: 'demo-step', side: 'top', point: { x: 380, y: 280 } },
          path: 'curve',
          arrow: 'end',
          dashed: false,
          hue: null,
          label: text('leadsTo'),
        },
        {
          id: 'demo-heading',
          type: 'text',
          z: 'a6',
          x: -40,
          y: -160,
          width: 420,
          text: text('heading'),
          fontSize: 24,
          font: 'inter',
          hue: null,
          rotate: 0,
          bold: true,
        },
        // Une forme de la bibliothèque des diagrammes, reliée à angles droits.
        {
          id: 'demo-launch',
          type: 'shape',
          z: 'aC',
          shape: 'flowTerminator',
          x: 620,
          y: 300,
          width: 150,
          height: 56,
          rotate: 0,
          hue: 'green',
          fill: true,
          text: text('launch'),
          bold: false,
        },
        {
          id: 'demo-next',
          type: 'connector',
          z: 'aD',
          from: { item: 'demo-step', side: 'right', point: { x: 460, y: 325 } },
          to: { item: 'demo-launch', point: { x: 620, y: 328 } },
          path: 'step',
          arrow: 'end',
          dashed: false,
          hue: null,
          label: '',
        },
        stroke('demo-underline', 'a7', -40, -120, 300),
        stroke('demo-circle', 'a8', 520, 260, 180),
        // Plus loin sur le plan : deux autres régions, lues à la demande.
        note('demo-later', 'a9', 2600, 300, 'orange', text('later')),
        stroke('demo-arrow', 'aA', 2300, 380, 260),
        stroke('demo-far', 'aB', -2600, -2400, 200),
      ],
    },
  };
}

/**
 * Document d'exemple du moteur de démonstration (ADR 0023, lot W1.7) : un compte rendu qui cite
 * deux tableaux blancs par des blocs « Tableau blanc ». Créé avec son seul texte ; ses blocs sont
 * posés après la création (`linkDemoBoardViews`), quand les tableaux ont leurs identifiants.
 */
export function boardReportSample(): TemplatePage {
  return {
    kind: 'document',
    title: t('samples.demo.whiteboard.report.title'),
    icon: '🧾',
    content: doc(p(t('samples.demo.whiteboard.report.intro'))),
  };
}

/**
 * Pose dans le compte rendu de la démo un bloc par tableau cité, retrouvé par son titre : le
 * premier cadre de la rétrospective (le début de son plan), puis celui de l'atelier de lancement.
 * Un cadre plutôt que le tableau entier : l'atelier a des objets rangés très loin, exprès, et
 * son image entière les montrerait minuscules.
 */
export async function linkDemoBoardViews(): Promise<void> {
  const pages = await backend.listPages();
  const report = pages.find(
    (page) => page.kind === 'document' && page.title === t('samples.demo.whiteboard.report.title'),
  );
  if (!report) return;
  const board = (title: string) =>
    pages.find((page) => page.kind === 'whiteboard' && page.title === title);
  const retro = board(t('samples.demo.board'));
  const workshop = board(t('samples.demo.whiteboard.title'));
  /** Premier cadre du plan d'un tableau, lu dans sa page légère. */
  const firstFrame = async (pageId: string) => {
    const content = (await backend.getPage(pageId)).content as { items?: unknown[] } | null;
    const frames = readItems(content?.items ?? []).objects.filter((o) => o.kind === 'frame');
    return readingOrder(frames)[0]?.id ?? null;
  };
  const view = (pageId: string, frameId: string | null) => ({
    type: 'whiteboardView',
    attrs: { pageId, frameId },
  });
  await backend.updatePage(report.id, {
    content: doc(
      p(t('samples.demo.whiteboard.report.intro')),
      ...(retro
        ? [
            h(2, t('samples.demo.whiteboard.report.kept')),
            view(retro.id, await firstFrame(retro.id)),
          ]
        : []),
      ...(workshop
        ? [
            h(2, t('samples.demo.whiteboard.report.ideas')),
            view(workshop.id, await firstFrame(workshop.id)),
          ]
        : []),
      p(t('samples.demo.whiteboard.report.next')),
    ),
  });
}
