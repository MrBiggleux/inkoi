import { diagramNodeSvg, svgDataUrl } from '@/features/diagram/svg';
import { drawingNodeSvg } from '@/features/ink/drawingTools';

/**
 * Dessins et diagrammes (#123) des documents rendus en PNG pour l'export DOCX (#10) : Word n'affiche pas un SVG sans
 * image de secours. Chaque nœud `drawing` reçoit `raster` (PNG en données), lu par `docBlocks`. Le
 * rendu passe par un canevas ; sans canevas (tests, WebView sans rendu), le contenu reste tel quel
 * et le dessin s'exporte en lien, comme avant.
 */
export async function rasterizeDrawings(content: unknown): Promise<unknown> {
  const visit = async (node: unknown): Promise<unknown> => {
    if (!node || typeof node !== 'object') return node;
    const n = node as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (n.type === 'drawing' || n.type === 'diagram') {
      let svg: string | null;
      try {
        svg =
          n.type === 'drawing' ? drawingNodeSvg(n.attrs) : (diagramNodeSvg(n.attrs)?.svg ?? null);
      } catch {
        // Tracé abîmé : laissé tel quel, `docBlocks` le remplace par une phrase.
        return n;
      }
      const raster = svg ? await svgToPng(svg) : null;
      return raster ? { ...n, attrs: { ...n.attrs, raster } } : n;
    }
    if (!Array.isArray(n.content)) return n;
    return { ...n, content: await Promise.all(n.content.map(visit)) };
  };
  return visit(content);
}

/**
 * SVG autonome (aucun script, aucune ressource extérieure) → PNG en données, agrandi de `scale`,
 * sur `background` s'il est donné ; `null` sans canevas.
 */
export async function svgToPng(
  svg: string,
  scale = 1,
  background?: string,
): Promise<string | null> {
  try {
    const img = new Image();
    img.src = svgDataUrl(svg);
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
