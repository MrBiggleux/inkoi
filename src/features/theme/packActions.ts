import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { pickFile, saveFile } from '@/lib/files';
import { useDecorLibrary, type LibraryImage } from '@/store/decorLibrary';
import { useLooks } from '@/store/looks';
import { useThemeStore } from '@/store/theme';
import { toast } from '@/store/toasts';
import { buildPack, PACK_EXTENSION, PackError, readPack, type PackImage } from './packs';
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
 * Exporte un pack (#92) : thème actif, thèmes personnels, styles de page et images de
 * décoration gardées. Les images sont relues depuis leurs pièces jointes.
 */
export async function exportPack(): Promise<void> {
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
    const images: PackImage[] = [];
    for (const image of useDecorLibrary.getState().images) {
      const response = await fetch(await backend.attachmentUrl(image.id)).catch(() => null);
      if (!response?.ok) continue;
      images.push({
        name: image.name,
        kind: image.kind,
        data: new Uint8Array(await response.arrayBuffer()),
      });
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
    if (saved) toast(t('appearance.packs.exported'), 'success');
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

/**
 * Importe un pack, ou un thème seul (JSON de #8) : le thème du pack est appliqué (même rendu que
 * chez son auteur), ses thèmes, styles et images s'ajoutent à ceux de l'appareil.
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
    const pack = readPack(new Uint8Array(await file.arrayBuffer()));
    // Les thèmes s'ajoutent à ceux du profil : il faut les avoir lus. Réglages illisibles :
    // l'erreur du moteur est dite (bloc `catch`). Liste illisible : rien n'est importé (thème,
    // styles, images), un import à moitié fait se comprend mal.
    await store.loadOnce();
    if (!(await store.ensurePersonal())) {
      toast(t('appearance.packs.errors.personalUnreadable'), 'error');
      return;
    }
    const added = store.addPersonal(pack.themes);
    // Le thème actif du pack, relié à sa copie dans « Mes thèmes » s'il en fait partie.
    const index = pack.themes.findIndex((theme) => theme.id === pack.theme.id);
    const active = index >= 0 && added[index] ? added[index] : pack.theme;
    store.chooseTheme(active);
    await useLooks.getState().load();
    const looks = useLooks.getState().addMany(pack.looks);
    await useDecorLibrary.getState().load();
    const images: LibraryImage[] = [];
    for (const image of pack.images) {
      const blob = new Blob([image.data as Uint8Array<ArrayBuffer>], {
        type: image.kind === 'svg' ? 'image/svg+xml' : 'image/png',
      });
      const id = await backend.saveAttachment(blob, `decoration.${image.kind}`);
      images.push({ id, name: image.name, kind: image.kind });
    }
    useDecorLibrary.getState().add(images);
    toast(
      t('appearance.packs.imported', {
        name: pack.name || active.name,
        themes: added.length,
        looks,
        images: images.length,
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
