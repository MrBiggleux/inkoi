import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/i18n';
import { modKey } from '@/lib/platform';

/**
 * « Demander à l'IA » : on décrit ce que le texte choisi doit devenir (« plus concis »,
 * « en liste à puces », « ton plus chaleureux »…), et la réponse arrive au fil de l'eau dans le
 * menu, où l'on choisit de remplacer, d'insérer ou d'ignorer. Rien n'est écrit sans ce choix.
 *
 * Adapté de Gitsune `src/components/AiWritePanel.tsx` : même principe (consigne libre, flux,
 * Ctrl+Entrée), mais la réponse s'affiche dans le menu au lieu d'aller dans l'éditeur.
 */
export function AiWritePanel({ onWrite }: { onWrite: (instruction: string) => void }) {
  const t = useT();
  const [instruction, setInstruction] = useState('');
  const send = () => {
    if (instruction.trim()) onWrite(instruction.trim());
  };
  return (
    <form
      className="ai-write"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        className="input"
        rows={2}
        autoFocus
        value={instruction}
        placeholder={t('ai.write.placeholder')}
        aria-label={t('ai.write.label')}
        onChange={(e) => setInstruction(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div className="ai-write-foot">
        <span className="faint">{t('ai.write.shortcut', { mod: modKey })}</span>
        <button type="submit" className="btn small primary" disabled={!instruction.trim()}>
          <Sparkles size={13} /> {t('ai.write.submit')}
        </button>
      </div>
    </form>
  );
}
