// @vitest-environment node
// fflate sous Node, comme archive.test.ts (un seul royaume pour `Uint8Array`).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { databaseFromCsv, parseCsv, readNotionExport, splitTitle } from './notionImport';

const FIXTURE = join(__dirname, '../../crates/inkoi-core/tests/fixtures/notion-export');

/** Fichiers de l'export fictif (le même que les tests du cœur Rust). */
function fixtureFiles(dir = FIXTURE, prefix = ''): Zippable {
  const files: Zippable = {};
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) Object.assign(files, fixtureFiles(path, `${prefix}${name}/`));
    else files[`${prefix}${name}`] = new Uint8Array(readFileSync(path));
  }
  return files;
}

const ESPACE = '11111111-1111-1111-1111-111111111111';
const TACHES = '33333333-3333-3333-3333-333333333333';
/** Lignes de la base : « Préparer la démo » (avec un corps), « Relire le plan » (sans). */
const DEMO = '44444444-4444-4444-4444-444444444444';
const RELIRE = '55555555-5555-5555-5555-555555555555';

describe('import Notion (moteur démo)', () => {
  it('titres et identifiants', () => {
    expect(splitTitle('Réunion 0123456789abcdef0123456789ABCDEF')).toEqual({
      title: 'Réunion',
      id: '01234567-89ab-cdef-0123-456789abcdef',
    });
    expect(splitTitle('Sans identifiant')).toEqual({ title: 'Sans identifiant', id: null });
  });

  it('CSV et colonnes typées', () => {
    const rows = parseCsv(
      '﻿Nom,Statut,Fait,Prix\r\n"A, b",En cours,Yes,3\nB,En cours,No,"1,200"\n',
    );
    expect(rows[1]).toEqual(['A, b', 'En cours', 'Yes', '3']);
    const db = databaseFromCsv(rows) as { properties: { type: string }[] };
    expect(db.properties.map((p) => p.type)).toEqual(['title', 'select', 'checkbox', 'number']);
  });

  it('export fictif : arborescence, liens, base, pièces jointes, rapport', () => {
    const { pages, attachments, report } = readNotionExport(zipSync(fixtureFiles()), new Set());
    expect(pages.map((p) => p.title).sort()).toEqual([
      'Ancien projet',
      'Archives',
      'Espace de travail',
      'Notes techniques',
      "Réunion d'équipe",
      'Tâches',
    ]);
    const espace = pages.find((p) => p.id === ESPACE)!;
    expect(espace.icon).toBe('🚀');
    expect(espace.parentId).toBeNull();
    const children = pages
      .filter((p) => p.parentId === ESPACE)
      .sort((a, b) => a.position - b.position)
      .map((p) => p.title);
    expect(children).toEqual(["Réunion d'équipe", 'Tâches', 'Notes techniques']);
    const content = JSON.stringify(espace.content);
    expect(content).toContain('"type":"databaseView"');
    expect(content).toContain(`"pageId":"${TACHES}"`);
    const base = pages.find((p) => p.id === TACHES)!;
    const rows = (base.content as { rows: { id: string; content?: unknown }[] }).rows;
    expect(rows).toHaveLength(4);
    // Lot R1.5 (comme le cœur) : le corps d'une ligne est son contenu, sous l'identifiant Notion
    // de son fichier ; une ligne sans corps est retrouvée aussi, sans contenu.
    const demo = rows.find((r) => r.id === DEMO)!;
    expect(JSON.stringify(demo.content)).toContain('Penser à répéter');
    expect(JSON.stringify(demo.content)).not.toContain('Statut');
    expect(rows.find((r) => r.id === RELIRE)?.content).toBeUndefined();
    // Deux fichiers, et l'image de la réunion : en pièce jointe, citée par son nœud (ADR 0020).
    expect(attachments.map((a) => a.name).sort()).toEqual([
      'annexe.txt',
      'compte-rendu.pdf',
      'tableau-blanc.png',
    ]);
    expect(report.issues.map((i) => i.code).sort()).toEqual([
      'htmlKept',
      'orphanFile',
      'unresolvedLink',
    ]);
    // Les lignes citées : chaque mention mène à la ligne, dans sa base (lot R1.5).
    const reunion = JSON.stringify(pages.find((p) => p.title === "Réunion d'équipe")!.content);
    expect(reunion).toContain(`"pageId":"${TACHES}","title":"Préparer la démo","rowId":"${DEMO}"`);
    expect(reunion).toContain(`"pageId":"${TACHES}","title":"Relire le plan","rowId":"${RELIRE}"`);
    expect(reunion).not.toContain('data:image');
    const picture = attachments.find((a) => a.name === 'tableau-blanc.png')!;
    expect(reunion).toContain(`"attachment":"${picture.id}"`);
  });

  it('image importée : jointe sans ses métadonnées ; non nettoyable, gardée et dite (comme le cœur)', () => {
    const fixtures = join(process.cwd(), 'crates/inkoi-core/tests/fixtures/image_metadata');
    const read = (name: string) => new Uint8Array(readFileSync(join(fixtures, name)));
    const page = 'Vacances 0123456789abcdef0123456789abcdef';
    const { attachments, report, pages } = readNotionExport(
      zipSync({
        [`${page}.md`]: new TextEncoder().encode(
          `# Vacances\n\n![Plage](${encodeURI(page)}/plage.jpg)\n\n![Coupée](${encodeURI(page)}/coupee.jpg)\n\n[plan.png](${encodeURI(page)}/plan.png)\n\n[plage.jpg](${encodeURI(page)}/plage.jpg)\n`,
        ),
        [`${page}/plage.jpg`]: read('photo-gps.jpg'),
        [`${page}/coupee.jpg`]: read('tronquee.jpg'),
        [`${page}/plan.png`]: read('capture-gps.png'),
      }),
      new Set(),
    );
    const all = (name: string) =>
      attachments.filter((a) => a.name === name).map((a) => Buffer.from(a.data));
    const kept = (name: string) => all(name).sort((a, b) => a.length - b.length)[0];
    expect(kept('plage.jpg').equals(readFileSync(join(fixtures, 'attendu/photo-gps.jpg')))).toBe(
      true,
    );
    expect(kept('plage.jpg').toString('latin1')).not.toMatch(/Fairphone|Camille|GPS/);
    expect(kept('coupee.jpg').equals(readFileSync(join(fixtures, 'tronquee.jpg')))).toBe(true);
    expect(report.issues.map((i) => [i.code, i.detail])).toEqual([['metadataKept', 'coupee.jpg']]);
    // Lien vers une image : un fichier joint, recopié octet pour octet (ni réduit, ni nettoyé).
    expect(kept('plan.png').equals(readFileSync(join(fixtures, 'capture-gps.png')))).toBe(true);
    expect(JSON.stringify(pages)).toContain('"type":"attachment"');
    // Le même fichier incorporé et lié : deux pièces jointes, l'image nettoyée et le fichier intact.
    expect(all('plage.jpg')).toHaveLength(2);
    expect(
      all('plage.jpg').some((data) => data.equals(readFileSync(join(fixtures, 'photo-gps.jpg')))),
    ).toBe(true);
  });

  it('second import : rien de nouveau, ZIP imbriqués compris', () => {
    const files = fixtureFiles();
    const nested = zipSync({
      'Export-Part-1.zip': zipSync(
        Object.fromEntries(Object.entries(files).filter(([k]) => k.startsWith('Espace'))),
      ),
      'Export-Part-2.zip': zipSync(
        Object.fromEntries(Object.entries(files).filter(([k]) => !k.startsWith('Espace'))),
      ),
    });
    const first = readNotionExport(nested, new Set());
    expect(first.pages).toHaveLength(6);
    const again = readNotionExport(nested, new Set(first.pages.map((p) => p.id)));
    expect(again.pages).toHaveLength(0);
    // Cinq pages gardées (le dossier n'en est pas une) ; la ligne et son corps restent dans la base.
    expect(again.report.skipped).toBe(5);
  });

  it('refuse ce qui n’est pas un export', () => {
    expect(() => readNotionExport(new Uint8Array([1, 2, 3]), new Set())).toThrow();
    expect(() =>
      readNotionExport(zipSync({ 'photo.png': new Uint8Array([1]) }), new Set()),
    ).toThrowError(expect.objectContaining({ code: 'notANotionExport' }) as Error);
  });
});

describe('noms de fichiers', () => {
  it('UTF-8 sans indicateur (Info-ZIP) relu en UTF-8', () => {
    const page = new TextEncoder().encode(
      '# Page\n\n[Réunion](R%C3%A9union%200123456789abcdef0123456789abcdee.md)\n',
    );
    const zip = zipSync({
      'Page 0123456789abcdef0123456789abcdef.md': page,
      'RQQunion 0123456789abcdef0123456789abcdee.md': new TextEncoder().encode('# Réunion\n'),
    });
    // Même longueur en octets : seul le nom change, sans l'indicateur UTF-8.
    const from = new TextEncoder().encode('RQQunion');
    const to = new TextEncoder().encode('Réunion');
    for (let i = 0; i + from.length <= zip.length; i++)
      if (from.every((b, j) => zip[i + j] === b)) zip.set(to, i);
    const { pages, report } = readNotionExport(zip, new Set());
    expect(report.issues).toEqual([]);
    expect(pages.map((p) => p.title).sort()).toEqual(['Page', 'Réunion']);
  });
});
