import { describe, expect, it } from 'vitest';
import { attachmentKind, formatSize, isInlineImage, openRisk } from './attachments';

describe('pièces jointes', () => {
  it("type d'affichage selon le type MIME ou l'extension", () => {
    expect(attachmentKind('application/pdf', 'x')).toBe('pdf');
    expect(attachmentKind('', 'Compte rendu.PDF')).toBe('pdf');
    expect(attachmentKind('audio/mpeg', 'a.bin')).toBe('audio');
    expect(attachmentKind('', 'note.m4a')).toBe('audio');
    expect(attachmentKind('video/mp4', 'clip')).toBe('video');
    expect(attachmentKind('', 'clip.MOV')).toBe('video');
    expect(attachmentKind('application/zip', 'archive.zip')).toBe('file');
  });

  it('taille lisible', () => {
    expect(formatSize(830)).toBe('830 o');
    expect(formatSize(2.4 * 1024 * 1024)).toBe('2,4 Mo');
    expect(formatSize(150 * 1024)).toBe('150 Ko');
  });

  it('un fichier qui n’est pas un PDF ne s’affiche jamais dans le cadre PDF', () => {
    expect(attachmentKind('application/pdf', 'Facture.pdf', '3f2a.pdf')).toBe('pdf');
    expect(attachmentKind('application/pdf', 'Facture.pdf', '3f2a.html')).toBe('file');
    expect(attachmentKind('audio/webm', 'Note vocale', '3f2a')).toBe('audio');
  });

  it('confirmation avant d’ouvrir un programme ou un fichier au nom trompeur', () => {
    expect(openRisk({ id: '3f2a.pdf', name: 'Facture.pdf' })).toBeNull();
    expect(openRisk({ id: '3f2a.jpg', name: 'Photo.jpeg' })).toBeNull();
    expect(openRisk({ id: '3f2a.exe', name: 'Setup.exe' })).toBe('executable');
    expect(openRisk({ id: '3f2a.command', name: 'Facture.pdf' })).toBe('executable');
    expect(openRisk({ id: '3f2a.docx', name: 'Facture.pdf' })).toBe('mismatch');
    expect(openRisk({ id: '3f2a.txt', name: 'Notes' })).toBeNull();
  });

  it('montre les images matricielles jointes, jamais le SVG', () => {
    expect(isInlineImage({ id: 'a.png', mime: 'image/png' })).toBe(true);
    expect(isInlineImage({ id: 'a.jpeg', mime: '' })).toBe(true);
    expect(isInlineImage({ id: 'a.svg', mime: 'image/svg+xml' })).toBe(false);
    // Le type annoncé ne suffit pas : l'extension du fichier enregistré décide.
    expect(isInlineImage({ id: 'a.html', mime: 'image/png' })).toBe(false);
  });
});
