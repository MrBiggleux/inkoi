import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { segmentsOf } from './segments';
import { TranscriptView } from './TranscriptView';

/** Bloc « Transcription » : les phrases horodatées d'un son joint (`attachmentId`). */
export const TranscriptBlock = Node.create({
  name: 'transcript',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      attachmentId: { default: null },
      language: { default: '' },
      segments: { default: [] },
    };
  },

  parseHTML: () => [
    {
      tag: 'div[data-transcript]',
      getAttrs: (el) => {
        let segments: unknown;
        try {
          segments = JSON.parse(el.getAttribute('data-segments') ?? '[]');
        } catch {
          segments = [];
        }
        return {
          attachmentId: el.getAttribute('data-transcript'),
          language: el.getAttribute('data-language') ?? '',
          segments: segmentsOf(segments),
        };
      },
    },
  ],

  renderHTML({ node, HTMLAttributes }) {
    const segments = segmentsOf(node.attrs.segments);
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-transcript': node.attrs.attachmentId ?? '',
        'data-language': node.attrs.language,
        'data-segments': JSON.stringify(segments),
      }),
      segments.map((s) => s.text).join(' '),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TranscriptView);
  },
});
