#!/bin/sh
# Cas qui tiennent les règles sensibles du nettoyage : ce qu'il faut garder pour que l'image
# s'affiche pareil (segment « Adobe » d'un JPEG CMJN, profil en plusieurs morceaux, blocs de
# couleur et de transparence d'un PNG à palette, boucle et texte d'un GIF), ce qu'il faut retirer
# (MPF et l'image rangée derrière, XMP d'un GIF), et la lecture des octets de remplissage.
# Usage : sh sensibles.sh <dossier des fichiers d'essai> (après generate.swift et variantes.sh)
set -e
cd "$1"
# JPEG CMJN écrit par ImageIO (sips) : quatre composantes, segment APP14 « Adobe ».
sips -m "/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc" photo-gps-progressif.jpg --out cmjn-brut.jpg >/dev/null
python3 - <<'PY'
import struct, zlib

def segments(jpg):
    """Segments d'en-tête d'un JPEG, jusqu'au premier balayage : (marqueur, début, fin)."""
    out, p = [], 2
    while jpg[p + 1] != 0xDA:
        length = struct.unpack('>H', jpg[p + 2:p + 4])[0]
        out.append((jpg[p + 1], p, p + 2 + length))
        p += 2 + length
    return out, p

def app(marker, payload):
    return b'\xff' + bytes([marker]) + struct.pack('>H', len(payload) + 2) + payload

# 1. CMJN : le profil de 55 Ko est retiré pour garder un fichier léger ; l'essentiel est le
#    segment « Adobe », sans lequel les couleurs sont lues à l'envers.
raw = open('cmjn-brut.jpg', 'rb').read()
head, scan = segments(raw)
kept = b''.join(raw[a:b] for m, a, b in head if not (m == 0xE2 and raw[a + 4:a + 15] == b'ICC_PROFILE'))
assert any(m == 0xEE for m, _, _ in head)
open('cmjn-gps.jpg', 'wb').write(raw[:2] + kept + raw[scan:])

photo = open('photo-gps.jpg', 'rb').read()
head, scan = segments(photo)
icc = next((a, b) for m, a, b in head if m == 0xE2)
profile = photo[icc[0] + 4 + 14:icc[1]]

# 2. Profil de couleur en deux morceaux (un profil de plus de 64 Ko est toujours découpé ainsi).
half = len(profile) // 2
pieces = (app(0xE2, b'ICC_PROFILE\x00\x01\x02' + profile[:half]) + app(0xE2, b'ICC_PROFILE\x00\x02\x02' + profile[half:]))
open('profil-morcele-gps.jpg', 'wb').write(photo[:icc[0]] + pieces + photo[icc[1]:])

# 3. MPF : l'index d'une seconde image (carte de gain d'une photo HDR, vue en relief), rangée
#    derrière la première. Le segment et la seconde image partent.
second = open('photo-gps-progressif.jpg', 'rb').read()
entries = (struct.pack('>IIIHH', 0x20030000, len(photo), 0, 0, 0) + struct.pack('>IIIHH', 0, len(second), len(photo), 0, 0))
ifd = (struct.pack('>H', 3) + struct.pack('>HHI4s', 0xB000, 7, 4, b'0100') + struct.pack('>HHII', 0xB001, 4, 1, 2)
       + struct.pack('>HHII', 0xB002, 7, 32, 8 + 2 + 36 + 4) + struct.pack('>I', 0))
mpf = app(0xE2, b'MPF\x00' + b'MM\x00\x2a' + struct.pack('>I', 8) + ifd + entries)
open('mpf-gps.jpg', 'wb').write(photo[:scan] + mpf + photo[scan:] + second)

# 4. Octets de remplissage : un 0xFF de plus devant un marqueur, permis par le format, dans
#    l'en-tête (devant la première table) et dans les données (devant un marqueur de reprise).
table = next(a for m, a, b in head if m == 0xDB)
restart = next(i for i in range(scan, len(photo) - 1) if photo[i] == 0xFF and 0xD0 <= photo[i + 1] <= 0xD7)
filled = photo[:table] + b'\xff' + photo[table:restart] + b'\xff\xff' + photo[restart:]
open('remplissage-gps.jpg', 'wb').write(filled)

# 5. PNG à palette : transparence (tRNS), couleur (gAMA, cHRM, sBIT), fond (bKGD), densité (pHYs)
#    gardés ; texte et date retirés.
def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
width, height = 16, 12
rows = b''.join(b'\x00' + bytes((x // 4 + y // 3) % 4 for x in range(width)) for y in range(height))
png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 3, 0, 0, 0))
       + chunk(b'gAMA', struct.pack('>I', 45455))
       + chunk(b'cHRM', struct.pack('>8I', 31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000))
       + chunk(b'sBIT', bytes([5, 6, 5]))
       + chunk(b'tEXt', b'Author\x00Camille Dupont')
       + chunk(b'PLTE', bytes([200, 40, 40, 40, 160, 60, 40, 60, 200, 250, 220, 60]))
       + chunk(b'tRNS', bytes([0, 128, 255]))
       + chunk(b'bKGD', bytes([3]))
       + chunk(b'pHYs', struct.pack('>IIB', 5669, 5669, 1))
       + chunk(b'tIME', struct.pack('>HBBBBB', 2026, 7, 14, 12, 15, 0))
       + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))
open('palette-gps.png', 'wb').write(png)

# 6. GIF : boucle de l'animation (NETSCAPE2.0) et extension « texte brut » gardées ; commentaire,
#    extension d'application inconnue et paquet XMP au format réel (suivi de sa « traîne magique »
#    de 258 octets) retirés.
gif = open('animation.gif', 'rb').read()
start = 13 + (3 * (1 << ((gif[10] & 7) + 1)) if gif[10] & 0x80 else 0)
assert b'NETSCAPE2.0' in gif  # la boucle écrite par ImageIO
xmp = b'<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>Camille Dupont</dc:creator></x:xmpmeta><?xpacket end="r"?>'
trailer = bytes([1]) + bytes(range(255, -1, -1)) + b'\x00'
real_xmp = b'\x21\xff\x0bXMP DataXMP' + xmp + trailer
private = b'\x21\xff\x0bPRIVATE01.0\x07Camille\x00'
note = b'\x21\xfe\x07Camille\x00'
text = b'\x21\x01\x0c' + struct.pack('<HHHHBBBB', 0, 0, 16, 8, 8, 8, 1, 0) + b'\x02OK\x00'
open('animation-xmp.gif', 'wb').write(gif[:start] + real_xmp + private + note + text + gif[start:])
PY
rm -f cmjn-brut.jpg
