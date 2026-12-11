import Foundation
import Vision
import AppKit

struct OcrItem: Codable {
    let text: String
    let x: Double
    let y: Double
    let w: Double
    let h: Double
    let confidence: Float
}

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: vision_ocr <image_path>\n", stderr)
    exit(1)
}

let path = CommandLine.arguments[1]
guard let img = NSImage(contentsOfFile: path),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Failed to load image: \(path)\n", stderr)
    exit(2)
}

let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.recognitionLanguages = ["zh-Hans", "zh-Hant", "ja-JP", "en-US"]
req.usesLanguageCorrection = false

let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do {
    try handler.perform([req])
    var items: [OcrItem] = []
    for obs in req.results ?? [] {
        if let top = obs.topCandidates(1).first {
            let b = obs.boundingBox
            // Convert bottom-left Vision coords to top-left (y=0 at top, y=1 at bottom)
            let topY = 1.0 - (b.origin.y + b.size.height)
            items.append(OcrItem(
                text: top.string,
                x: Double(b.origin.x),
                y: Double(topY),
                w: Double(b.size.width),
                h: Double(b.size.height),
                confidence: top.confidence
            ))
        }
    }
    // Sort top-to-bottom, left-to-right
    items.sort { a, b in
        if abs(a.y - b.y) > 0.02 { return a.y < b.y }
        return a.x < b.x
    }
    let data = try JSONEncoder().encode(items)
    if let s = String(data: data, encoding: .utf8) {
        print(s)
    }
} catch {
    fputs("OCR failed: \(error)\n", stderr)
    exit(3)
}
