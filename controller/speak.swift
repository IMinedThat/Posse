// Reads text aloud into a sound file with the voices installed on this Mac.
// Nothing is played here, written to disk or sent anywhere.
import AVFoundation
import Foundation

func stop(_ code: Int32) -> Never { exit(code) }

struct Voice: Encodable {
    let id: String
    let name: String
    let locale: String
    // 1 is the small built-in kind, 2 is enhanced and 3 is premium.
    let quality: Int
}

func list(_ wanted: String) -> [Voice] {
    let language = String(wanted.prefix(while: { $0 != "-" }))
    var seen = Set<String>()
    return AVSpeechSynthesisVoice.speechVoices()
        .filter { v in
            // Leaves out singing, joke and old robot voices.
            v.language.prefix(while: { $0 != "-" }) == language
                && v.voiceTraits.isEmpty
                && !v.identifier.contains(".eloquence.")
                && !v.identifier.contains(".speech.synthesis.voice.")
        }
        .sorted {
            ($0.quality.rawValue, $0.language == wanted ? 1 : 0, $1.name)
                > ($1.quality.rawValue, $1.language == wanted ? 1 : 0, $0.name)
        }
        .filter { seen.insert("\($0.name) \($0.language) \($0.quality.rawValue)").inserted }
        .map {
            Voice(id: $0.identifier, name: $0.name, locale: $0.language, quality: $0.quality.rawValue)
        }
}

func wav(_ samples: Data, rate: Int) -> Data {
    var file = Data()
    func put<T: FixedWidthInteger>(_ x: T) {
        withUnsafeBytes(of: x.littleEndian) { file.append(contentsOf: $0) }
    }
    file.append(contentsOf: "RIFF".utf8)
    put(UInt32(36 + samples.count))
    file.append(contentsOf: "WAVEfmt ".utf8)
    put(UInt32(16))
    put(UInt16(1))
    put(UInt16(1))
    put(UInt32(rate))
    put(UInt32(rate * 2))
    put(UInt16(2))
    put(UInt16(16))
    file.append(contentsOf: "data".utf8)
    put(UInt32(samples.count))
    file.append(samples)
    return file
}

let words = CommandLine.arguments
guard words.count >= 2 else { stop(2) }
if words[1] == "--list" {
    guard words.count == 3, let json = try? JSONEncoder().encode(list(words[2])) else { stop(2) }
    FileHandle.standardOutput.write(json)
    stop(0)
}
guard let voice = AVSpeechSynthesisVoice(identifier: words[1]),
    let text = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8),
    !text.isEmpty
else { stop(2) }
let line = AVSpeechUtterance(string: text)
line.voice = voice
let reader = AVSpeechSynthesizer()
var samples = Data()
var rate = 0
reader.write(line) { buffer in
    guard let part = buffer as? AVAudioPCMBuffer else { return }
    if part.frameLength == 0 {
        guard !samples.isEmpty else { stop(1) }
        FileHandle.standardOutput.write(wav(samples, rate: rate))
        stop(0)
    }
    rate = Int(part.format.sampleRate)
    for i in 0..<Int(part.frameLength) {
        let x: Int16
        if let float = part.floatChannelData {
            x = Int16(max(-1, min(1, float[0][i])) * 32767)
        } else if let whole = part.int16ChannelData {
            x = whole[0][i]
        } else {
            stop(1)
        }
        withUnsafeBytes(of: x.littleEndian) { samples.append(contentsOf: $0) }
    }
}
RunLoop.main.run(until: Date().addingTimeInterval(25))
stop(1)
