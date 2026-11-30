#!/bin/sh
# Variantes des fichiers d'essai : WebP (cwebp et webpmux de libwebp) et cas retouchés à la main.
# Usage : sh variantes.sh <dossier des fichiers écrits par generate.swift>
set -e
cd "$1"
T=$(mktemp -d)
cwebp -quiet -q 80 -metadata all photo-gps.jpg -o photo-gps.webp
cwebp -quiet -lossless -metadata all photo-gps-progressif.jpg -o photo-gps-sans-perte.webp
cwebp -quiet -q 80 -metadata none photo-gps.jpg -o simple.webp
webpmux -get exif photo-gps.webp -o "$T/exif.bin" >/dev/null
webpmux -get xmp photo-gps.webp -o "$T/xmp.bin" >/dev/null
cwebp -quiet -q 80 -metadata icc capture-gps.png -o "$T/alpha.webp"
webpmux -set exif "$T/exif.bin" "$T/alpha.webp" -o "$T/alpha2.webp" >/dev/null
webpmux -set xmp "$T/xmp.bin" "$T/alpha2.webp" -o transparente-gps.webp >/dev/null
cwebp -quiet -q 80 -resize 48 32 photo-gps-progressif.jpg -o "$T/b.webp"
webpmux -frame simple.webp +100 -frame "$T/b.webp" +100 -loop 0 -o "$T/anim.webp" >/dev/null
webpmux -set exif "$T/exif.bin" "$T/anim.webp" -o animation-gps.webp >/dev/null
python3 - <<'PY'
import struct, zlib
jpg = open('photo-gps.jpg', 'rb').read()
# Commentaire (COM) après l'en-tête JFIF, et une suite après la fin de l'image, comme en laisse une
# « photo animée » de téléphone (vidéo collée derrière le JPEG).
app0 = 2 + 2 + struct.unpack('>H', jpg[4:6])[0]
com = b'Commentaire prive de Camille'
suite = b'MotionPhoto_Data ftypmp42 video de Camille, GPS 48.8584 2.2945'
open('photo-gps-suite.jpg', 'wb').write(jpg[:app0] + b'\xff\xfe' + struct.pack('>H', len(com) + 2) + com + jpg[app0:] + suite)
# Fichier coupé au milieu de ses métadonnées : la structure ne se lit plus, il reste tel quel.
open('tronquee.jpg', 'wb').write(jpg[:1200])
png = open('capture-gps.png', 'rb').read()
def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
ihdr = 8 + 12 + 13
extra = (chunk(b'tEXt', b'Author\x00Camille Dupont') + chunk(b'zTXt', b'Comment\x00\x00' + zlib.compress(b'Note privee de Camille'))
         + chunk(b'tIME', struct.pack('>HBBBBB', 2026, 7, 14, 12, 15, 0)) + chunk(b'prVt', b'bloc prive de Camille'))
open('capture-gps-textes.png', 'wb').write(png[:ihdr] + extra + png[ihdr:] + b'suite privee de Camille')
gif = open('animation.gif', 'rb').read()
# Commentaire et paquet XMP dans un GIF, et une suite après la fin du fichier.
start = 13 + (3 * (1 << ((gif[10] & 7) + 1)) if gif[10] & 0x80 else 0)
note = b'Commentaire prive de Camille'
xmp = b'<x:xmpmeta>Camille Dupont, Paris-Secret</x:xmpmeta>'
extra = (b'\x21\xfe' + bytes([len(note)]) + note + b'\x00'
         + b'\x21\xff\x0bXMP DataXMP' + bytes([len(xmp)]) + xmp + b'\x00')
open('animation-commentee.gif', 'wb').write(gif[:start] + extra + gif[start:] + b'suite privee de Camille')
PY
# SVG : un dessin sans métadonnées, et le même tel qu'un éditeur l'enregistre.
cat > dessin.svg <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16" width="100%"><rect width="24" height="16" fill="#246"/><circle cx="12" cy="8" r="5" fill="#fc3"/></svg>
SVG
cat > dessin-editeur.svg <<'SVG'
<?xml version="1.0" encoding="UTF-8"?>
<!-- Created with Inkscape -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" viewBox="0 0 24 16" sodipodi:docname="/Users/camille/Documents/plan-secret.svg"><metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Camille Dupont</dc:creator></rdf:RDF></metadata><rect width="24" height="16" fill="#246"/></svg>
SVG
printf 'ceci n est pas une image' > inconnu.bin
rm -rf "$T"
