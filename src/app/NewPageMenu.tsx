import { FileUp, LayoutTemplate } from 'lucide-react';
import { PageIcon } from '@/components/PageIcon';
import { KIND_INFO } from '@/components/kinds';
import { Popover } from '@/components/Popover';
import { MenuSeparator } from '@/components/ui';
import { useT } from '@/i18n';
import type { PageKind } from '@/lib/types';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { openManuscript } from '@/features/manuscript/open';

const KINDS: PageKind[] = [
  'document',
  'notebook',
  'database',
  'spreadsheet',
  'diagram',
  'whiteboard',
  'project',
  'dashboard',
  'portfolio',
  'book',
  'folder',
];

/** Modèles de livre proposés directement dans « Nouveau » (L1.9). */
const BOOK_TEMPLATES = [
  { id: 'roman', icon: '📕' },
  { id: 'essai', icon: '📘' },
] as const;

// astuce React : un `import()` dynamique dans un gestionnaire d'évènement (et non au niveau du
// module) garde le catalogue des modèles hors du morceau principal ; Vite en fait un fichier à
// part, téléchargé au premier clic seulement. Pour un composant entier, c'est `React.lazy`.
async function createBookFromTemplate(
  id: (typeof BOOK_TEMPLATES)[number]['id'],
  parentId: string | null,
) {
  const [{ TEMPLATES }, { instantiate }] = await Promise.all([
    import('@/features/templates/catalog'),
    import('@/features/templates/instantiate'),
  ]);
  const template = TEMPLATES.find((t) => t.id === id);
  if (template) await instantiate(template.build(), parentId);
}

interface NewPageMenuProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  parentId?: string | null;
  placement?: 'bottom-start' | 'bottom-end' | 'right-start';
}

/** Choix du type de page à créer, avec accès aux modèles. */
export function NewPageMenu({
  anchor,
  onClose,
  parentId = null,
  placement = 'bottom-end',
}: NewPageMenuProps) {
  const t = useT();
  const create = useWorkspace((s) => s.create);
  const { closeSidebarOnMobile, setTemplatesOpen } = useUiStore();

  return (
    <Popover anchor={anchor} onClose={onClose} placement={placement} className="new-page-menu">
      {KINDS.map((kind) => (
        <button
          key={kind}
          className="menu-item rich"
          onClick={() => {
            onClose();
            closeSidebarOnMobile();
            void create(kind, parentId);
          }}
        >
          <span className="kind-badge">
            <PageIcon kind={kind} size={16} />
          </span>
          <span className="label">
            <strong>{KIND_INFO[kind].label}</strong>
            <small>{KIND_INFO[kind].description}</small>
          </span>
        </button>
      ))}
      <MenuSeparator />
      {/* Livres prêts à écrire (L1.9) : le catalogue n'est chargé qu'au clic. */}
      {BOOK_TEMPLATES.map(({ id, icon }) => (
        <button
          key={id}
          className="menu-item rich"
          onClick={() => {
            onClose();
            closeSidebarOnMobile();
            void createBookFromTemplate(id, parentId);
          }}
        >
          <span className="kind-badge" aria-hidden>
            {icon}
          </span>
          <span className="label">
            <strong>{t(`templates.catalog.${id}.name`)}</strong>
            <small>{t(`templates.catalog.${id}.description`)}</small>
          </span>
        </button>
      ))}
      <MenuSeparator />
      <button
        className="menu-item rich"
        onClick={() => {
          onClose();
          closeSidebarOnMobile();
          void openManuscript(parentId);
        }}
      >
        <span className="kind-badge">
          <FileUp size={16} />
        </span>
        <span className="label">
          <strong>{t('manuscript.menu')}</strong>
          <small>{t('manuscript.menuHint')}</small>
        </span>
      </button>
      <button
        className="menu-item rich"
        onClick={() => {
          onClose();
          setTemplatesOpen(true);
        }}
      >
        <span className="kind-badge accent">
          <LayoutTemplate size={16} />
        </span>
        <span className="label">
          <strong>{t('shell.newPageMenu.fromTemplate')}</strong>
          <small>{t('shell.newPageMenu.fromTemplateHint')}</small>
        </span>
      </button>
    </Popover>
  );
}
