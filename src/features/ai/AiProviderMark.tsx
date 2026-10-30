import { Cpu, Plug } from 'lucide-react';
import claudeLogo from '@/assets/ai/claude.svg';
import geminiLogo from '@/assets/ai/gemini.svg';
import type { AiService } from '@/lib/ai';
import { COPILOT_PATH, OPENAI_PATH } from './aiLogos';

/**
 * Logo officiel d'un fournisseur d'IA (marques déposées, pour identifier le service) :
 * Claude et Gemini en couleurs, OpenAI et Copilot (noirs à l'origine) suivent le thème ;
 * un processeur pour un modèle local, une prise pour un point d'accès compatible OpenAI.
 * Repris de Gitsune `src/components/AiProviderMark.tsx`.
 */
export function AiProviderMark({ provider, size = 15 }: { provider: AiService; size?: number }) {
  return (
    <span className="provider-mark" style={{ width: size, height: size }} aria-hidden>
      {provider === 'local' ? (
        <Cpu size={size} />
      ) : provider === 'compatible' ? (
        <Plug size={size} />
      ) : provider === 'anthropic' || provider === 'gemini' ? (
        <img src={provider === 'anthropic' ? claudeLogo : geminiLogo} alt="" draggable={false} />
      ) : (
        <svg viewBox={provider === 'openai' ? '0 0 256 260' : '0 0 24 24'}>
          <path fill="currentColor" d={provider === 'openai' ? OPENAI_PATH : COPILOT_PATH} />
        </svg>
      )}
    </span>
  );
}
