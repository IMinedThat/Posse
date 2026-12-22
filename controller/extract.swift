import Foundation
import Vision
import ImageIO
import PDFKit

// No network, file paths or captured credentials. Only the selected document
// enters stdin and its extracted text leaves stdout.
let raw = FileHandle.standardInput.readDataToEndOfFile()
guard raw.count <= 8 * 1024 * 1024 else {exit(1)}
if raw.starts(with: Data("%PDF-".utf8)) {
    guard let pdf = PDFDocument(data: raw), !pdf.isLocked, pdf.pageCount <= 80,
          let text = pdf.string, !text.isEmpty else {exit(2)}
    print(text)
} else {
    guard let source = CGImageSourceCreateWithData(raw as CFData, nil),
          let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString:Any],
          let width = props[kCGImagePropertyPixelWidth] as? Int,
          let height = props[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0, width <= 12000, height <= 12000, width*height <= 24000000 else {exit(3)}
    let request=VNRecognizeTextRequest()
    request.recognitionLevel = .fast
    request.usesCPUOnly = true
    do { try VNImageRequestHandler(data:raw,options:[:]).perform([request]) } catch {exit(4)}
    for result in request.results ?? [] {
        if let text = result.topCandidates(1).first?.string {print(text)}
    }
}
