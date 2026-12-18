/*
 * Encodage PNG hors du fil de l'interface (lot W1.5) : la grande image d'un tableau blanc (jusqu'à
 * 64 Mpx) est peinte sur la page, puis confiée ici bande par bande (ses pixels, transférés sans
 * copie), et encodée par un `OffscreenCanvas`. `canvas.toBlob` sur la page gèle WebKit 400 ms
 * pour une telle image, et l'envoi d'une seule `ImageBitmap` de cette taille l'y gèle encore
 * 140 ms ; en bandes, l'interface ne voit rien.
 *
 * Le worker dit d'abord s'il peut tenir l'image (`ready`) ou non (`refused`) : son
 * `OffscreenCanvas` peut être plus petit que le canevas de la page. Tant qu'il n'a pas dit oui, la
 * page garde le sien, et revient à `toBlob` s'il dit non (`encodePng`).
 */

type Message =
  | { type: 'start'; width: number; height: number }
  | { type: 'strip'; y: number; pixels: ImageData }
  | { type: 'end' };

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;

/** Le canevas tient-il vraiment l'image ? Son dernier pixel, peint puis relu. */
function holds(target: OffscreenCanvas, context: OffscreenCanvasRenderingContext2D): boolean {
  const x = target.width - 1;
  const y = target.height - 1;
  context.fillRect(x, y, 1, 1);
  const pixel = context.getImageData(x, y, 1, 1).data;
  context.clearRect(x, y, 1, 1);
  return pixel[3] === 255;
}

self.onmessage = async (event: MessageEvent<Message>) => {
  const message = event.data;
  try {
    if (message.type === 'start') {
      canvas = new OffscreenCanvas(message.width, message.height);
      ctx = canvas.getContext('2d');
      const ok = !!ctx && canvas.width === message.width && holds(canvas, ctx);
      if (!ok) {
        canvas = null;
        ctx = null;
      }
      self.postMessage({ type: ok ? 'ready' : 'refused' });
    } else if (message.type === 'strip') {
      ctx!.putImageData(message.pixels, 0, message.y);
    } else {
      const blob = await canvas!.convertToBlob({ type: 'image/png' });
      canvas!.width = canvas!.height = 0;
      canvas = null;
      ctx = null;
      self.postMessage({ type: 'done', blob });
    }
  } catch (error) {
    canvas = null;
    ctx = null;
    self.postMessage({
      type: message.type === 'start' ? 'refused' : 'error',
      error: String(error),
    });
  }
};
