// Contrôle indépendant du nettoyage : ImageIO décode le fichier d'origine et le fichier nettoyé
// (profil de couleur appliqué) et compare leurs pixels, leur orientation et leur profil ; puis il
// liste ce qu'il lit encore comme métadonnées dans le fichier nettoyé.
// L'orientation est comparée comme propriété, pas en faisant tourner l'image : pour un PNG qui
// porte un paquet XMP, `kCGImageSourceCreateThumbnailWithTransform` ne l'applique pas, alors
// qu'il l'applique au même PNG sans ce paquet (essayé sur macOS 27).
// Usage : swift verifie.swift <dossier des fichiers d'essai> (les sorties sont dans attendu/)
import CoreGraphics
import Foundation
import ImageIO

let dir = URL(fileURLWithPath: CommandLine.arguments[1])

func pixels(_ source: CGImageSource, _ index: Int) -> (Int, Int, [UInt8])? {
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: false,
        kCGImageSourceThumbnailMaxPixelSize: 4096,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary) else { return nil }
    let (w, h) = (image.width, image.height)
    var data = [UInt8](repeating: 0, count: w * h * 4)
    let ctx = CGContext(data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    return (w, h, data)
}

var failures = 0
let names = try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("attendu").path).sorted()
for name in names {
    guard let before = CGImageSourceCreateWithURL(dir.appendingPathComponent(name) as CFURL, nil),
          let after = CGImageSourceCreateWithURL(dir.appendingPathComponent("attendu/\(name)") as CFURL, nil) else { continue }
    let frames = CGImageSourceGetCount(before)
    var same = frames == CGImageSourceGetCount(after) && frames > 0
    var size = ""
    for index in 0..<frames where same {
        guard let a = pixels(before, index), let b = pixels(after, index) else { same = false; break }
        same = a.0 == b.0 && a.1 == b.1 && a.2 == b.2
        if index == 0 { size = "\(a.0)x\(a.1)" }
    }
    let properties = (frames > 0 ? CGImageSourceCopyPropertiesAtIndex(after, 0, nil) as? [String: Any] : nil) ?? [:]
    let original = (frames > 0 ? CGImageSourceCopyPropertiesAtIndex(before, 0, nil) as? [String: Any] : nil) ?? [:]
    let shown = { (p: [String: Any]) in "\(p["Orientation"] ?? 1)|\(p["ProfileName"] ?? "-")" }
    if frames > 0 { same = same && shown(original) == shown(properties) }
    let kept = properties.keys.filter { $0.hasPrefix("{") }.sorted().map { key -> String in
        let inner = (properties[key] as? [String: Any])?.keys.sorted().joined(separator: ",") ?? ""
        return "\(key)[\(inner)]"
    }
    let orientation = properties["Orientation"].map { "\($0)" } ?? "-"
    let profile = properties["ProfileName"] as? String ?? "-"
    if !same && frames > 0 { failures += 1 }
    print("\(same ? "identique" : frames == 0 ? "non décodé" : "DIFFÉRENT") \(name) \(frames) image(s) \(size) orientation=\(orientation) profil=\(profile) reste=\(kept.joined(separator: " "))")
}
exit(failures == 0 ? 0 : 1)
