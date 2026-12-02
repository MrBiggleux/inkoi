// Adresses des pièces jointes : une requête par identifiant et par séance (ADR 0020).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachmentsArrived,
  resolveAttachmentUrl,
  useAttachmentAddress,
  useAttachmentUrl,
} from './useAttachmentUrl';

const { attachmentUrl } = vi.hoisted(() => ({
  attachmentUrl: vi.fn<(id: string) => Promise<string>>(),
}));
vi.mock('./attachments', () => ({ attachmentUrl }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let serial = 0;
const freshId = () => `adresse-${++serial}.png`;

function Probe({ id }: { id: string | undefined }) {
  const { url, failed } = useAttachmentAddress(id);
  return <span data-url={url ?? ''} data-failed={String(failed)} />;
}
function Url({ id }: { id: string | undefined }) {
  return <span data-url={useAttachmentUrl(id) ?? ''} />;
}

beforeEach(() => {
  attachmentUrl.mockReset();
  attachmentUrl.mockImplementation(async (id) => `asset://${id}`);
});

describe('adresses des pièces jointes', () => {
  it('demandes simultanées du même identifiant : une seule requête', async () => {
    const id = freshId();
    const [a, b] = await Promise.all([resolveAttachmentUrl(id), resolveAttachmentUrl(id)]);
    expect([a, b]).toEqual([`asset://${id}`, `asset://${id}`]);
    expect(await resolveAttachmentUrl(id)).toBe(`asset://${id}`);
    expect(attachmentUrl).toHaveBeenCalledTimes(1);
  });

  it('un échec n’est pas gardé : la pièce jointe peut arriver ensuite', async () => {
    const id = freshId();
    attachmentUrl.mockRejectedValueOnce(new Error('invalidAttachment'));
    await expect(resolveAttachmentUrl(id)).rejects.toThrow('invalidAttachment');
    expect(await resolveAttachmentUrl(id)).toBe(`asset://${id}`);
    expect(attachmentUrl).toHaveBeenCalledTimes(2);
  });

  it('adresse connue : rendue dès le premier rendu, sans requête', async () => {
    const id = freshId();
    await resolveAttachmentUrl(id);
    attachmentUrl.mockClear();
    // Rendu statique : aucun effet ne s'exécute, seule la lecture du cache compte.
    expect(renderToStaticMarkup(<Probe id={id} />)).toContain(`data-url="asset://${id}"`);
    expect(renderToStaticMarkup(<Url id={id} />)).toContain(`data-url="asset://${id}"`);
    expect(attachmentUrl).not.toHaveBeenCalled();
  });

  it('adresse demandée, puis connue ou en échec', async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    const [known, unknown] = [freshId(), freshId()];
    attachmentUrl.mockImplementation(async (id) => {
      if (id === unknown) throw new Error('invalidAttachment');
      return `asset://${id}`;
    });
    const probe = () => host.querySelector('span')!;

    act(() => root.render(<Probe id={known} />));
    expect(probe().dataset).toMatchObject({ url: '', failed: 'false' });
    await act(async () => {});
    expect(probe().dataset).toMatchObject({ url: `asset://${known}`, failed: 'false' });

    // Autre pièce jointe dans le même composant : l'état de la précédente ne déteint pas.
    act(() => root.render(<Probe id={unknown} />));
    expect(probe().dataset).toMatchObject({ url: '', failed: 'false' });
    await act(async () => {});
    expect(probe().dataset).toMatchObject({ url: '', failed: 'true' });

    act(() => root.render(<Probe id={undefined} />));
    expect(probe().dataset).toMatchObject({ url: '', failed: 'false' });
    act(() => root.unmount());
  });

  it('une demande partie avant l’arrivée de pièces jointes n’est pas réutilisée après', async () => {
    const id = freshId();
    // Première demande : le fichier n'est pas encore là, la réponse tarde.
    let fail!: (error: Error) => void;
    attachmentUrl.mockImplementationOnce(() => new Promise<string>((_, reject) => (fail = reject)));
    const before = resolveAttachmentUrl(id).catch(() => 'échec');
    // La synchronisation reçoit la pièce jointe pendant ce temps : une demande neuve part.
    attachmentsArrived();
    const after = resolveAttachmentUrl(id);
    fail(new Error('absente'));
    expect(await before).toBe('échec');
    expect(await after).toBe(`asset://${id}`);
    expect(attachmentUrl).toHaveBeenCalledTimes(2);
    // L'échec tardif de l'ancienne demande n'efface pas la nouvelle adresse.
    expect(await resolveAttachmentUrl(id)).toBe(`asset://${id}`);
    expect(attachmentUrl).toHaveBeenCalledTimes(2);
  });
});
