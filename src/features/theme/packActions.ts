import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { pickFile, saveFile } from '@/lib/files';
import { collectionsOf } from '@/features/decor/collections';
import { sourceHash } from '@/features/decor/prepare';
import { libraryRoom, useDecorLibrary, type LibraryImage } from '@/store/decorLibrary';
import { useLooks } from '@/store/looks';
import { useThemeStore } from '@/store/theme';
import { toast } from '@/store/toasts';
import {
  buildPack,
  openPack,
  PACK_EXTENSION,
  PACK_LIMITS,
  PackError,
  readPackImages,
  type PackImage,
} from './packs';
import { parseTheme } from './tokens';

/** Nom de fichier à partir d'un nom affiché. */
const fileName = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\W+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase() || 'inkoi';

/**
 * Collections qu'un pack peut emporter, avec celles qui y entrent d'office : une collection
 * importée d'un zip ou d'un lot de fichiers (#663) est souvent sous licence personnelle, elle
 * n'y entre que si l'utilisateur la coche.
 */
export async function packCollections() {
  await useDecorLibrary.getState().load();
  return collectionsOf(useDecorLibrary.getState().images).collections.map((collection) => ({
    ...collection,
    included: !collection.fromFiles,
  }));
}

/**
 * Exporte un pack (#92) : thème actif, thèmes personnels, styles de page et images de
 * décoration gardées. Les images sont relues depuis leurs pièces jointes.
 *
 * `collections` : celles qui entrent dans le pack, avec les images sans collection ; par défaut,
 * toutes sauf celles importées de fichiers. Rien n'est coupé en silence (#663) : un pack trop
 * gros n'est pas écrit, et une image illisible ou trop lourde est comptée dans le message.
 */
export async function exportPack(collections?: readonly string[]): Promise<void> {
  try {
    // Réglages illisibles : l'erreur du moteur est dite (bloc `catch`). Thèmes personnels
    // illisibles : pas de pack sans eux, qui ferait croire qu'il n'y en a pas.
    await useThemeStore.getState().loadOnce();
    if (!(await useThemeStore.getState().ensurePersonal())) {
      toast(t('appearance.packs.errors.personalUnreadable'), 'error');
      return;
    }
    const { theme, personal } = useThemeStore.getState();
    await Promise.all([useLooks.getState().load(), useDecorLibrary.getState().load()]);
    const chosen = new Set(
      collections ??
        (await packCollections()).filter((c) => c.included).map((collection) => collection.name),
    );
    const images: PackImage[] = [];
    let skipped = 0;
    let total = 0;
    for (const image of useDecorLibrary.getState().images) {
      if (image.collection && !chosen.has(image.collection)) continue;
      const response = await fetch(await backend.attachmentUrl(image.id)).catch(() => null);
      const data = response?.ok ? new Uint8Array(await response.arrayBuffer()) : null;
      if (!data || data.length > PACK_LIMITS.image) {
        skipped++;
        continue;
      }
      total += data.length;
      if (total > PACK_LIMITS.total) throw new PackError('tooLarge');
      const { id: _id, origin: _origin, ...info } = image;
      images.push({ ...info, data });
    }
    const name = theme.name;
    const bytes = buildPack({
      name,
      theme,
      themes: personal,
      looks: useLooks.getState().looks,
      images,
    });
    const saved = await saveFile(
      `${fileName(name)}${PACK_EXTENSION}`,
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
    );
    if (saved)
      toast(
        skipped
          ? t('appearance.packs.exportedPartly', { images: images.length, skipped })
          : images.length
            ? t('appearance.packs.exportedImages', { count: images.length })
            : t('appearance.packs.exported'),
        skipped ? 'info' : 'success',
      );
  } catch (e) {
    toast(
      e instanceof PackError ? t('appearance.packs.errors.exportTooLarge') : describeError(e),
      'error',
    );
  }
}

/** Images d'un pack enregistrées par lots de cette taille, la main rendue entre deux. */
const IMPORT_BATCH = 16;

/**
 * Importe un pack, ou un thème seul (JSON de #8) : le thème du pack est appliqué (même rendu que
 * chez son auteur), ses thèmes, styles et images s'ajoutent à ceux de l'appareil. Un pack sans
 * thème (#663) garde le thème en place, et ses images forment une collection à son nom.
 */
export async function importAppearance(): Promise<void> {
  const file = await pickFile(`${PACK_EXTENSION},.zip,.json,application/json,application/zip`);
  if (!file) return;
  const store = useThemeStore.getState();
  try {
    if (file.name.toLowerCase().endsWith('.json')) {
      store.chooseTheme(parseTheme(JSON.parse(await file.text())));
      toast(t('appearance.themes.imported'), 'success');
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pack = openPack(bytes);
    // Les thèmes s'ajoutent à ceux du profil : il faut les avoir lus. Réglages illisibles :
    // l'erreur du moteur est dite (bloc `catch`). Liste illisible : rien n'est importé (thème,
    // styles, images), un import à moitié fait se comprend mal.
    await store.loadOnce();
    if (!(await store.ensurePersonal())) {
      toast(t('appearance.packs.errors.personalUnreadable'), 'error');
      return;
    }
    // Place dans la bibliothèque vérifiée avant tout : jamais de coupe en silence (#663).
    await useDecorLibrary.getState().load();
    if (pack.entries.length > libraryRoom()) {
      toast(
        t('appearance.packs.errors.libraryFull', {
          images: pack.entries.length,
          room: libraryRoom(),
        }),
        'error',
      );
      return;
    }
    const added = store.addPersonal(pack.themes);
    // Le thème actif du pack, relié à sa copie dans « Mes thèmes » s'il en fait partie. Un pack
    // sans thème ne touche pas à celui de l'appareil.
    const theme = pack.theme;
    const index = theme ? pack.themes.findIndex((candidate) => candidate.id === theme.id) : -1;
    const active = index >= 0 && added[index] ? added[index] : theme;
    if (active) store.chooseTheme(active);
    await useLooks.getState().load();
    const looks = useLooks.getState().addMany(pack.looks);

    // Images : par lots, une empreinte par image (réimporter un pack ne fait pas de doublon).
    const known = new Set<string>();
    for (const image of useDecorLibrary.getState().images) if (image.hash) known.add(image.hash);
    // Un pack d'images seules range les siennes dans une collection à son nom.
    const fallback = theme ? '' : pack.name;
    let images = 0;
    for (let at = 0; at < pack.entries.length; at += IMPORT_BATCH) {
      const batch: LibraryImage[] = [];
      for (const image of readPackImages(bytes, pack.entries.slice(at, at + IMPORT_BATCH))) {
        const hash = image.hash ?? (await sourceHash(image.data));
        if (known.has(hash)) continue;
        known.add(hash);
        const blob = new Blob([image.data as Uint8Array<ArrayBuffer>], {
          type: image.kind === 'svg' ? 'image/svg+xml' : 'image/png',
        });
        const id = await backend.saveAttachment(blob, `decoration.${image.kind}`);
        const entry: LibraryImage = { id, name: image.name, kind: image.kind, hash };
        const collection = image.collection ?? fallback;
        if (collection) entry.collection = collection;
        if (image.tags) entry.tags = image.tags;
        batch.push(entry);
      }
      // Chaque lot entre aussitôt dans la bibliothèque : un arrêt en route ne perd pas de fichier.
      images += await useDecorLibrary.getState().add(batch);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    toast(
      t('appearance.packs.imported', {
        name: pack.name || active?.name || file.name,
        themes: added.length,
        looks,
        images,
      }),
      'success',
    );
  } catch (e) {
    toast(
      e instanceof PackError
        ? t(`appearance.packs.errors.${e.code}`)
        : e instanceof SyntaxError
          ? t('appearance.themes.invalid')
          : describeError(e),
      'error',
    );
  }
}
