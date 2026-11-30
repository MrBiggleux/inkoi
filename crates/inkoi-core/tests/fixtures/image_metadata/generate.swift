// Fichiers d'essai du nettoyage des métadonnées (ADR 0020 §2) : de vraies images écrites par
// ImageIO (macOS), portant une position GPS, l'appareil, l'auteur, des dates, une légende IPTC,
// un paquet XMP, une miniature, une orientation et un profil de couleur.
// Usage : swift generate.swift <dossier de sortie>
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let out = URL(fileURLWithPath: CommandLine.arguments[1])

func picture(_ w: Int, _ h: Int, alpha: Bool, space: CGColorSpace, shift: CGFloat = 0) -> CGImage {
    let info = alpha ? CGImageAlphaInfo.premultipliedLast.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info)!
    for y in 0..<h {
        for x in 0..<w {
            ctx.setFillColor(red: CGFloat(x) / CGFloat(w), green: CGFloat(y) / CGFloat(h), blue: 0.3 + shift, alpha: 1)
            ctx.fill(CGRect(x: x, y: y, width: 1, height: 1))
        }
    }
    ctx.setFillColor(red: 1, green: 0.9, blue: 0.1, alpha: 1)
    ctx.fill(CGRect(x: w / 2, y: h / 2, width: w / 4, height: h / 6))
    if alpha { ctx.clear(CGRect(x: 0, y: 0, width: w / 3, height: h / 3)) }
    return ctx.makeImage()!
}

let gps: [CFString: Any] = [
    kCGImagePropertyGPSLatitude: 48.8584, kCGImagePropertyGPSLatitudeRef: "N",
    kCGImagePropertyGPSLongitude: 2.2945, kCGImagePropertyGPSLongitudeRef: "E",
    kCGImagePropertyGPSAltitude: 35.0, kCGImagePropertyGPSDateStamp: "2026:07:14",
    kCGImagePropertyGPSTimeStamp: "10:15:00",
]
let exif: [CFString: Any] = [
    kCGImagePropertyExifDateTimeOriginal: "2026:07:14 12:15:00",
    kCGImagePropertyExifLensModel: "Objectif Secret 24mm",
    kCGImagePropertyExifUserComment: "Vacances chez Camille",
    kCGImagePropertyExifBodySerialNumber: "SN-INKOI-0042",
]
let tiff: [CFString: Any] = [
    kCGImagePropertyTIFFMake: "Fairphone", kCGImagePropertyTIFFModel: "FP5-Inkoi",
    kCGImagePropertyTIFFArtist: "Camille Dupont", kCGImagePropertyTIFFSoftware: "Appareil 9.1",
    kCGImagePropertyTIFFDateTime: "2026:07:14 12:15:00",
]
let iptc: [CFString: Any] = [
    kCGImagePropertyIPTCByline: ["Camille Dupont"], kCGImagePropertyIPTCCity: "Paris-Secret",
    kCGImagePropertyIPTCCaptionAbstract: "Legende privee",
]

func props(orientation: Int, _ extra: [CFString: Any] = [:]) -> [CFString: Any] {
    var all: [CFString: Any] = [
        kCGImagePropertyGPSDictionary: gps, kCGImagePropertyExifDictionary: exif,
        kCGImagePropertyTIFFDictionary: tiff, kCGImagePropertyIPTCDictionary: iptc,
        kCGImagePropertyOrientation: orientation,
    ]
    for (key, value) in extra { all[key] = value }
    return all
}

func write(_ name: String, _ type: UTType, _ frames: [(CGImage, [CFString: Any])], file: [CFString: Any]? = nil) {
    let url = out.appendingPathComponent(name)
    let dest = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, frames.count, nil)!
    if let file { CGImageDestinationSetProperties(dest, file as CFDictionary) }
    for (image, properties) in frames { CGImageDestinationAddImage(dest, image, properties as CFDictionary) }
    precondition(CGImageDestinationFinalize(dest), name)
}

let p3 = CGColorSpace(name: CGColorSpace.displayP3)!
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

// Photo de téléphone : tenue debout (orientation 6), profil Display P3, miniature incorporée.
write("photo-gps.jpg", .jpeg, [(picture(48, 32, alpha: false, space: p3), props(orientation: 6, [
    kCGImageDestinationLossyCompressionQuality: 0.8, kCGImageDestinationEmbedThumbnail: true,
]))])
// La même en JPEG progressif (plusieurs balayages), à l'endroit.
write("photo-gps-progressif.jpg", .jpeg, [(picture(40, 40, alpha: false, space: srgb), props(orientation: 1, [
    kCGImageDestinationLossyCompressionQuality: 0.7,
    kCGImagePropertyJFIFDictionary: [kCGImagePropertyJFIFIsProgressive: true],
]))])
// Capture en PNG, transparente, tête en bas (orientation 3), avec ses textes.
let png: [CFString: Any] = [
    kCGImagePropertyPNGAuthor: "Camille Dupont", kCGImagePropertyPNGDescription: "Capture privee",
    kCGImagePropertyPNGSoftware: "Appareil 9.1", kCGImagePropertyPNGTitle: "Titre Secret",
]
write("capture-gps.png", .png, [(picture(36, 24, alpha: true, space: p3), props(orientation: 3, [kCGImagePropertyPNGDictionary: png]))])
// PNG animé (APNG) de deux images.
let frame: [CFString: Any] = [kCGImagePropertyAPNGDelayTime: 0.2]
write("animation-gps.png", .png, [
    (picture(24, 24, alpha: false, space: srgb), props(orientation: 1, [kCGImagePropertyPNGDictionary: png.merging(frame) { $1 }])),
    (picture(24, 24, alpha: false, space: srgb, shift: 0.5), [kCGImagePropertyPNGDictionary: frame]),
], file: [kCGImagePropertyPNGDictionary: [kCGImagePropertyAPNGLoopCount: 0]])
// GIF animé : laissé tel quel par le nettoyage.
let delay: [CFString: Any] = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.2]]
write("animation.gif", .gif, [
    (picture(16, 16, alpha: false, space: srgb), delay), (picture(16, 16, alpha: false, space: srgb, shift: 0.5), delay),
], file: [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]])
// BMP : aucun bloc de métadonnées dans ce format, rien à retirer.
write("image.bmp", .bmp, [(picture(12, 8, alpha: false, space: srgb), [:])])
// HEIC : le nettoyage ne sait pas le faire sans risque, la photo reste telle quelle.
write("photo-gps.heic", .heic, [(picture(64, 64, alpha: false, space: p3), props(orientation: 6))])
