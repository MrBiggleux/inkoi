import { describe, expect, it } from 'vitest';
import { toEmbed } from './embed';

describe('intégrations', () => {
  it('reconnaît les lecteurs vidéo', () => {
    expect(toEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42')?.src).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42',
    );
    expect(toEmbed('https://youtu.be/dQw4w9WgXcQ')?.provider).toBe('YouTube');
    expect(toEmbed('https://www.youtube.com/shorts/abcdefghijk')?.src).toContain(
      '/embed/abcdefghijk',
    );
    expect(toEmbed('https://vimeo.com/76979871')?.src).toBe(
      'https://player.vimeo.com/video/76979871',
    );
  });

  it('maquettes, cartes, code et musique', () => {
    expect(toEmbed('https://www.figma.com/design/AbC123/Maquette')?.src).toMatch(
      /^https:\/\/www\.figma\.com\/embed\?embed_host=notylus&url=/,
    );
    expect(toEmbed('https://www.google.com/maps/place/Tour+Eiffel/@48.8583,2.2944,17z')?.src).toBe(
      'https://maps.google.com/maps?q=Tour%20Eiffel&output=embed',
    );
    expect(toEmbed('https://codepen.io/chriscoyier/pen/gfdDu')?.src).toBe(
      'https://codepen.io/chriscoyier/embed/gfdDu?default-tab=result',
    );
    expect(toEmbed('https://open.spotify.com/intl-fr/track/4uLU6hMCjMI75M1A2tKUQC')?.src).toBe(
      'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC',
    );
    expect(toEmbed('https://docs.google.com/document/d/abc/edit?usp=sharing')?.src).toBe(
      'https://docs.google.com/document/d/abc/preview',
    );
  });

  it('ignore les adresses inconnues ou invalides', () => {
    expect(toEmbed('https://example.com/video')).toBeNull();
    expect(toEmbed('javascript:alert(1)')).toBeNull();
    expect(toEmbed('pas une adresse')).toBeNull();
    expect(toEmbed('https://youtube.com/watch')).toBeNull();
  });
});
