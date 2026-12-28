import { useEffect, useId, useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select, type SelectItem } from '@/bestiaire/Select';
import { Segmented } from '@/components/ui';
import { useT } from '@/i18n';
import type { AiToolSpec } from '@/lib/ai/tools';
import { backend } from '@/lib/backend';
import {
  buttonTools,
  fromDrafts,
  toDrafts,
  toolFields,
  type ButtonAttrs,
  type Drafts,
} from './model';
import { buttonTemplates, fitsHere, type ButtonTemplate } from './templates';
import { ToolFields } from './ToolFields';

/** Réglage d'un bouton : son texte, puis le modèle à insérer ou l'action à lancer. */
export function ButtonDialog({
  initial,
  onClose,
  onSave,
}: {
  initial: ButtonAttrs;
  onClose: () => void;
  onSave: (attrs: ButtonAttrs) => void;
}) {
  const t = useT();
  // Astuce React : `useId` relie le bouton du pied de la fenêtre au formulaire, dont il n'est pas
  // un enfant (attribut `form`) : Entrée valide depuis n'importe quel champ.
  const formId = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [action, setAction] = useState(initial.action ?? 'template');
  const [templateId, setTemplateId] = useState(initial.templateId ?? '');
  const [place, setPlace] = useState(initial.place);
  const [toolName, setToolName] = useState(initial.tool ?? '');
  const [edited, setEdited] = useState<Drafts | null>(null);
  const [templates, setTemplates] = useState<ButtonTemplate[] | null>(null);
  const [tools, setTools] = useState<AiToolSpec[] | null>(null);

  useEffect(() => {
    let live = true;
    void buttonTemplates().then(
      (list) => live && setTemplates(list),
      () => live && setTemplates([]),
    );
    void backend.aiTools().then(
      (list) => live && setTools(buttonTools(list.tools)),
      () => live && setTools([]),
    );
    return () => {
      live = false;
    };
  }, []);

  const template = templates?.find((m) => m.id === templateId);
  const here = useMemo(() => !!template && fitsHere(template.build()), [template]);
  const tool = tools?.find((s) => s.name === toolName);
  const fields = useMemo(() => (tool ? toolFields(tool.inputSchema) : []), [tool]);
  // Tant que rien n'est tapé, les saisies viennent du bouton. Astuce React : une valeur que l'on
  // peut calculer ne se recopie pas dans un état par un effet.
  const drafts = edited ?? toDrafts(fields, toolName === initial.tool ? initial.input : {});
  // Texte repris du modèle ou de l'action : laissé en invite, pour suivre un autre choix.
  const named =
    templates?.find((m) => m.id === initial.templateId)?.name ??
    tools?.find((s) => s.name === initial.tool)?.title;
  const label = typed ?? (initial.label === named ? '' : initial.label);
  const read = fromDrafts(fields, drafts);
  const valid = action === 'template' ? !!template : !!tool && !read.invalid.length;

  const submit = () => {
    if (!valid) return;
    onSave({
      label: label.trim() || (action === 'template' ? template!.name : tool!.title),
      action,
      templateId: action === 'template' ? templateId : null,
      place: action === 'template' && !here ? 'page' : place,
      tool: action === 'tool' ? toolName : null,
      input: action === 'tool' ? read.input : {},
    });
  };

  const group = (mine: boolean): SelectItem<string>[] => {
    const list = (templates ?? []).filter((m) => m.mine === mine);
    if (!list.length) return [];
    return [
      `#${t(mine ? 'templates.mine' : 'templates.title')}`,
      ...list.map((m) => ({ value: m.id, label: m.name, icon: m.icon })),
    ];
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('editor.actionButton.settings')}
      closeLabel={t('common.close')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={!valid}>
            {t('editor.actionButton.save')}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="modal-body action-button-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field full">
          <span>{t('editor.actionButton.label')}</span>
          <input
            className="input"
            data-autofocus
            value={label}
            placeholder={
              (action === 'template' ? template?.name : tool?.title) ??
              t('editor.actionButton.labelPlaceholder')
            }
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        <div className="field">
          <span>{t('editor.actionButton.action')}</span>
          <Segmented
            value={action}
            options={[
              { value: 'template', label: t('editor.actionButton.template') },
              { value: 'tool', label: t('editor.actionButton.tool') },
            ]}
            onChange={setAction}
          />
        </div>
        {action === 'template' && (
          <>
            <label className="field full">
              <span>{t('editor.actionButton.templateName')}</span>
              <Select
                className="setting-select wide"
                aria-label={t('editor.actionButton.templateName')}
                value={templateId}
                placeholder={t('editor.actionButton.chooseTemplate')}
                options={[...group(true), ...group(false)]}
                onChange={setTemplateId}
              />
            </label>
            {here && (
              <div className="field">
                <span>{t('editor.actionButton.place')}</span>
                <Segmented
                  value={place}
                  options={[
                    { value: 'here', label: t('editor.actionButton.here') },
                    { value: 'page', label: t('editor.actionButton.page') },
                  ]}
                  onChange={setPlace}
                />
              </div>
            )}
            {template && !here && <p className="hint">{t('editor.actionButton.pageOnly')}</p>}
          </>
        )}
        {action === 'tool' &&
          (tools?.length === 0 ? (
            <p className="hint">{t('editor.actionButton.noTool')}</p>
          ) : (
            <>
              <label className="field full">
                <span>{t('editor.actionButton.toolName')}</span>
                <Select
                  className="setting-select wide"
                  aria-label={t('editor.actionButton.toolName')}
                  value={toolName}
                  placeholder={t('editor.actionButton.chooseTool')}
                  options={(tools ?? []).map((s) => ({
                    value: s.name,
                    label: `${s.connectorName} · ${s.title}`,
                  }))}
                  onChange={(name) => {
                    setToolName(name);
                    setEdited(null);
                  }}
                />
              </label>
              <ToolFields
                fields={fields}
                drafts={drafts}
                invalid={read.invalid}
                asked
                onChange={setEdited}
              />
            </>
          ))}
      </form>
    </Modal>
  );
}
