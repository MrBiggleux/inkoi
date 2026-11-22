"""Spike L1.4 : polices statiques (TTF) tirées des polices embarquées d'Inkoi (@fontsource, OFL).

Typst et pdfmake lisent du TTF/OTF, pas du WOFF2, et gèrent mal les polices variables : on fixe
la graisse (400, 700) et on décompresse. Usage : python3 fonts.py <node_modules> <sortie>
"""
import sys, pathlib
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
for fam, name in [("literata", "Literata"), ("fraunces", "Fraunces"), ("inter", "Inter")]:
    base = src / "@fontsource-variable" / fam / "files"
    for style in ("normal", "italic"):
        f = base / f"{fam}-latin-wght-{style}.woff2"
        if not f.exists():
            continue
        for weight, wname in ((400, "Regular"), (700, "Bold")):
            font = TTFont(f)
            axes = {a.axisTag: a.defaultValue for a in font["fvar"].axes}
            axes["wght"] = weight
            static = instancer.instantiateVariableFont(font, axes, updateFontNames=True)
            static.flavor = None
            # Un seul nom de famille (Fraunces s'appelle « Fraunces NonWonky » une fois figée).
            for rec in static["name"].names:
                if rec.nameID in (1, 16):
                    rec.string = name
            suffix = wname if style == "normal" else ("Italic" if weight == 400 else "BoldItalic")
            static.save(out / f"{name}-{suffix}.ttf")
            print(out / f"{name}-{suffix}.ttf")
