import { describe, expect, it } from 'vitest';
import {
  DEFAULT_IDENTITY,
  chooseIdentity,
  designatedRequirement,
  isStableRequirement,
  isUnsignedBundle,
  parseIdentities,
  signatureDetails,
} from './macosSigning.mjs';

const HASH = 'A1B2C3D4E5F60718293A4B5C6D7E8F9012345678';
const OTHER = '0123456789ABCDEF0123456789ABCDEF01234567';

// Sortie de `security find-identity -p codesigning` avec un certificat auto-signé.
const FIND_IDENTITY = `
Policy: Code Signing
  Matching identities
  1) ${HASH} "${DEFAULT_IDENTITY}" (CSSMERR_TP_NOT_TRUSTED)
  2) ${OTHER} "Apple Development: Moi (ABCDE12345)"
     2 identities found

  Valid identities only
  1) ${OTHER} "Apple Development: Moi (ABCDE12345)"
     1 valid identities found
`;

describe('signature du code macOS', () => {
  it('lit les identités, sans doublon, avec leur remarque', () => {
    expect(parseIdentities(FIND_IDENTITY)).toEqual([
      { hash: HASH, name: DEFAULT_IDENTITY, remark: 'CSSMERR_TP_NOT_TRUSTED' },
      { hash: OTHER, name: 'Apple Development: Moi (ABCDE12345)', remark: null },
    ]);
    expect(parseIdentities('     0 identities found\n')).toEqual([]);
  });

  it("préfère l'identité de l'environnement, puis le certificat d'Inkoi par son empreinte", () => {
    const identities = parseIdentities(FIND_IDENTITY);
    expect(chooseIdentity({ APPLE_SIGNING_IDENTITY: 'Autre' }, identities)).toMatchObject({
      identity: 'Autre',
      source: 'env',
    });
    expect(chooseIdentity({ APPLE_SIGNING_IDENTITY: '  ' }, identities)).toMatchObject({
      identity: HASH,
      source: 'trousseau',
    });
    expect(chooseIdentity({}, [])).toBeNull();
    expect(chooseIdentity({}, identities, 'Absent')).toBeNull();
  });

  it('refuse deux certificats au même nom', () => {
    const twice = [
      { hash: HASH, name: DEFAULT_IDENTITY, remark: null },
      { hash: OTHER, name: DEFAULT_IDENTITY, remark: null },
    ];
    expect(chooseIdentity({}, twice)).toHaveProperty('error');
  });

  it("lit l'exigence désignée et dit si elle tient d'une version à l'autre", () => {
    const adhoc = designatedRequirement(
      'Executable=/x/inkoi\n# designated => cdhash H"3a92ba37a59c4d72e8ae5b05e0bd089b992d4db2"\n',
    );
    expect(adhoc).toBe('cdhash H"3a92ba37a59c4d72e8ae5b05e0bd089b992d4db2"');
    expect(isStableRequirement(adhoc)).toBe(false);
    const selfSigned = designatedRequirement(
      'designated => identifier "io.github.mrbiggleux.notylus" and certificate root = H"0123456789abcdef0123456789abcdef01234567"',
    );
    expect(isStableRequirement(selfSigned)).toBe(true);
    expect(isStableRequirement('identifier "com.apple.calculator" and anchor apple')).toBe(true);
    expect(isStableRequirement(null)).toBe(false);
    expect(isStableRequirement('identifier "x"')).toBe(false);
  });

  it('lit les détails de la signature', () => {
    const signed = signatureDetails(`Executable=/Applications/Inkoi.app/Contents/MacOS/inkoi
Identifier=io.github.mrbiggleux.notylus
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20500 size=1234 flags=0x10000(runtime) hashes=30+7 location=embedded
Authority=${DEFAULT_IDENTITY}
Signed Time=30 nov. 2026 at 21:00:00
TeamIdentifier=not set
`);
    expect(signed).toEqual({
      identifier: 'io.github.mrbiggleux.notylus',
      authorities: [DEFAULT_IDENTITY],
      team: 'not set',
      adhoc: false,
      linkerSigned: false,
      runtime: true,
    });
    const adhoc = signatureDetails(`Identifier=inkoi-5daddb7be48ebbc1
CodeDirectory v=20400 size=372440 flags=0x20002(adhoc,linker-signed) hashes=11635+0 location=embedded
Signature=adhoc
TeamIdentifier=not set
`);
    expect(adhoc).toMatchObject({
      adhoc: true,
      linkerSigned: true,
      runtime: false,
      authorities: [],
    });
  });

  it('reconnaît une application que Tauri n’a pas signée', () => {
    // Compilée sans certificat : pas de sceau dans le paquet, signature de l'éditeur de liens seule.
    const linker = signatureDetails(`Identifier=inkoi
CodeDirectory v=20400 size=372440 flags=0x20002(adhoc,linker-signed) hashes=11635+0 location=embedded
Signature=adhoc
TeamIdentifier=not set
`);
    expect(isUnsignedBundle({ sealed: false, details: linker })).toBe(true);
    // Signée ad hoc par `codesign -s -` : le paquet est scellé, son intégrité se vérifie.
    const adhoc = signatureDetails(`Identifier=io.github.mrbiggleux.notylus
CodeDirectory v=20500 size=1234 flags=0x10002(adhoc,runtime) hashes=30+7 location=embedded
Signature=adhoc
`);
    expect(isUnsignedBundle({ sealed: true, details: adhoc })).toBe(false);
    // Signée par un certificat, puis sceau retiré : une application abîmée, pas « non signée ».
    const signed = signatureDetails(`Identifier=io.github.mrbiggleux.notylus
CodeDirectory v=20500 size=1234 flags=0x10000(runtime) hashes=30+7 location=embedded
Authority=${DEFAULT_IDENTITY}
`);
    expect(isUnsignedBundle({ sealed: false, details: signed })).toBe(false);
    // Rien de lisible (`codesign` absent, chemin qui n'est pas une application) : pas de conclusion.
    expect(isUnsignedBundle({ sealed: false, details: signatureDetails('') })).toBe(false);
  });
});
