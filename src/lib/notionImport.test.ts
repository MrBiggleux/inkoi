// @vitest-environment node
// fflate sous Node, comme archive.test.ts (un seul royaume pour `Uint8Array`).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { databaseFromCsv, parseCsv, readNotionExport, splitTitle } from './notionImport';

const FIXTURE = join(__dirname, '../../crates/notylus-core/tests/fixtures/notion-export');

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
      'Préparer la démo',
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
    expect((base.content as { rows: unknown[] }).rows).toHaveLength(4);
    expect(attachments.map((a) => a.name).sort()).toEqual(['annexe.txt', 'compte-rendu.pdf']);
    expect(report.issues.map((i) => i.code).sort()).toEqual([
      'htmlKept',
      'orphanFile',
      'unresolvedLink',
    ]);
    // Une ligne sans contenu n'a pas de page : son lien mène à la base.
    const reunion = JSON.stringify(pages.find((p) => p.title === "Réunion d'équipe")!.content);
    expect(reunion).toContain(`"pageId":"${TACHES}"`);
    expect(reunion).toContain('data:image/png;base64,');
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
    expect(first.pages).toHaveLength(7);
    const again = readNotionExport(nested, new Set(first.pages.map((p) => p.id)));
    expect(again.pages).toHaveLength(0);
    expect(again.report.skipped).toBe(6);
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
