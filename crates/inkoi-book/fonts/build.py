"""Polices embarquées dans l'export du livre (L1.5) : TTF statiques tirés des polices variables
de Google Fonts (licence OFL, textes à côté), réduits aux écritures latines (français, anglais,
serbe latin) avec leurs fonctions OpenType (ligatures, crénage, chiffres).

Usage : python3 build.py <dossier des TTF variables de google/fonts>
(ofl/literata, ofl/fraunces, ofl/inter ; pip install fonttools)
"""
import pathlib
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SRC = pathlib.Path(sys.argv[1])
OUT = pathlib.Path(__file__).parent
# Latin de base et étendu, signes diacritiques, ponctuation générale, monnaies, ligatures.
UNICODES = "U+0000-024F,U+0259,U+02B0-02FF,U+0300-036F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-2122,U+2190-2193,U+2212,U+2215,U+FB00-FB06,U+FEFF,U+FFFD"
FAMILIES = [
    # nom, fichier droit, fichier italique, axes figés (hors graisse)
    ("Literata", "Literata[opsz,wght].ttf", "Literata-Italic[opsz,wght].ttf", {"opsz": 12}),
    ("Fraunces", "Fraunces[SOFT,WONK,opsz,wght].ttf", "Fraunces-Italic[SOFT,WONK,opsz,wght].ttf", {"opsz": 48, "SOFT": 0, "WONK": 0}),
    ("Inter", "Inter[opsz,wght].ttf", "Inter-Italic[opsz,wght].ttf", {"opsz": 14}),
]

for name, upright, italic, axes in FAMILIES:
    for path, slope in ((upright, ""), (italic, "Italic")):
        for weight, wname in ((400, "Regular"), (700, "Bold")):
            font = TTFont(SRC / path)
            static = instancer.instantiateVariableFont(font, {**axes, "wght": weight}, updateFontNames=False)
            options = subset.Options()
            options.layout_features = ["*"]
            options.name_IDs = ["*"]
            options.notdef_outline = True
            subsetter = subset.Subsetter(options)
            subsetter.populate(unicodes=subset.parse_unicodes(UNICODES))
            subsetter.subset(static)
            style = (wname if wname == "Bold" else "") + slope or "Regular"
            # Noms simples : une famille, quatre styles (Typst les choisit par graisse et pente).
            for rec in static["name"].names:
                if rec.nameID in (1, 16):
                    rec.string = name
                elif rec.nameID in (2, 17):
                    rec.string = {"Regular": "Regular", "Bold": "Bold", "Italic": "Italic", "BoldItalic": "Bold Italic"}[style]
                elif rec.nameID in (4,):
                    rec.string = f"{name} {style}"
                elif rec.nameID == 6:
                    rec.string = f"{name}-{style}"
            static["OS/2"].usWeightClass = weight
            static.save(OUT / f"{name}-{style}.ttf")
            print(OUT / f"{name}-{style}.ttf")
