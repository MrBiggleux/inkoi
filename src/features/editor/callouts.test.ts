import { describe, expect, it } from 'vitest';
import { CALLOUT_PRESETS, calloutLook, presetAttrs, presetOf } from './callouts';
import { CALLOUT_TONES } from './blocks';

describe('encadrés', () => {
  it('lit le style, avec « fond et cadre » par défaut', () => {
    expect(calloutLook('bar')).toBe('bar');
    expect(calloutLook(null)).toBe('filled');
    expect(calloutLook('inconnu')).toBe('filled');
  });

  it('reconnaît un modèle par son icône et sa couleur', () => {
    expect(presetOf({ emoji: '⚠️', color: 'yellow' })).toBe('warning');
    expect(presetOf({ emoji: '⚠️', color: 'red' })).toBeNull();
    expect(presetOf(presetAttrs('danger'))).toBe('danger');
  });

  it('chaque modèle a une couleur d’encadré et une icône distincte', () => {
    for (const preset of CALLOUT_PRESETS)
      expect(CALLOUT_TONES as readonly string[]).toContain(preset.color);
    const keys = CALLOUT_PRESETS.map((p) => `${p.emoji}/${p.color}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('export d’un encadré', () => {
  it('sans icône, devient une citation simple', async () => {
    const { docToMarkdown } = await import('@/features/export/markdown');
    const callout = (emoji: string) => ({
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { emoji, color: 'blue', look: 'line' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'À retenir' }] }],
        },
      ],
    });
    expect(docToMarkdown('T', callout('')).trim().split('\n').pop()).toBe('> À retenir');
    expect(docToMarkdown('T', callout('ℹ️'))).toContain('> ℹ️ À retenir');
  });
});
