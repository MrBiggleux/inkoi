import { describe, expect, it } from 'vitest';
import { t } from '@/i18n';
import { docBlocks } from './prosemirror';
import { rasterizeDrawings } from './rasterize';

const drawing = (attrs: Record<string, unknown>) => ({
  type: 'doc',
  content: [
    {
      type: 'drawing',
      attrs: {
        height: 200,
        strokes: [
          {
            id: 's',
            tool: 'pen',
            color: 'currentColor',
            size: 6,
            points: [
              { x: 10, y: 10, p: 0.5 },
              { x: 200, y: 120, p: 0.5 },
            ],
          },
        ],
        ...attrs,
      },
    },
  ],
});

const imageSrc = (content: unknown) => String(docBlocks(content)[0].attrs?.src);

describe('dessins exportés en DOCX (#10)', () => {
  it('un dessin rendu en PNG est intégré en PNG, sinon en SVG', () => {
    expect(imageSrc(drawing({}))).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(imageSrc(drawing({ raster: 'data:image/png;base64,AAAA' }))).toBe(
      'data:image/png;base64,AAAA',
    );
    // Une valeur qui n'est pas un PNG en données est ignorée.
    expect(imageSrc(drawing({ raster: 'https://exemple.invalid/x.png' }))).toMatch(
      /^data:image\/svg/,
    );
  });

  it('un tracé abîmé devient une phrase, dans tous les formats, sans arrêter l’export', async () => {
    const broken = drawing({ strokes: [{ tool: 'pen', points: 'abîmé' }] });
    const [block] = docBlocks(await rasterizeDrawings(broken));
    expect(block.type).toBe('paragraph');
    expect(block.content?.[0].text).toBe(t('pages.book.export.drawingUnavailable'));
  });

  it('sans canevas, le contenu reste tel quel', async () => {
    const content = drawing({});
    const out = (await rasterizeDrawings(content)) as ReturnType<typeof drawing>;
    expect(out.content[0].attrs).not.toHaveProperty('raster');
    expect(out.content[0].attrs.strokes).toEqual(content.content[0].attrs.strokes);
  });
});
