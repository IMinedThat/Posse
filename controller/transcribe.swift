// Turns one spoken sentence into text with the recognizer built into macOS.
// Raw 16-bit mono audio arrives on standard input. Nothing is written to disk
// or sent anywhere.
import AVFoundation
import Foundation
import Speech

func stop(_ code: Int32) -> Never { exit(code) }

@available(macOS 26, *)
func language(_ wanted: String) async -> Locale? {
    // Only use a language macOS already has. Never start a download from here.
    let installed = await SpeechTranscriber.installedLocales
    let name = wanted.replacingOccurrences(of: "-", with: "_")
    return installed.first { $0.identifier == name }
        ?? installed.first {
            $0.language.languageCode?.identifier == String(name.prefix(2))
        }
}

@available(macOS 26, *)
func transcribe(_ audio: Data, rate: Double, locale: Locale) async throws -> String {
    let module = SpeechTranscriber(locale: locale, preset: .transcription)
    guard let input = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true),
        let output = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]),
        let converter = AVAudioConverter(from: input, to: output),
        let source = AVAudioPCMBuffer(
            pcmFormat: input, frameCapacity: AVAudioFrameCount(audio.count / 2)),
        let result = AVAudioPCMBuffer(
            pcmFormat: output,
            frameCapacity: AVAudioFrameCount(
                Double(audio.count / 2) * output.sampleRate / rate + 4096))
    else { stop(2) }
    source.frameLength = source.frameCapacity
    audio.withUnsafeBytes {
        source.int16ChannelData![0].update(
            from: $0.bindMemory(to: Int16.self).baseAddress!, count: audio.count / 2)
    }
    var given = false
    converter.convert(to: result, error: nil) { _, status in
        status.pointee = given ? .endOfStream : .haveData
        defer { given = true }
        return given ? nil : source
    }
    let analyzer = SpeechAnalyzer(modules: [module])
    async let text = module.results.reduce(into: "") {
        $0 += String($1.text.characters)
    }
    let (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
    feed.yield(AnalyzerInput(buffer: result))
    feed.finish()
    let end = try await analyzer.analyzeSequence(stream)
    if let end {
        try await analyzer.finalizeAndFinish(through: end)
    } else {
        await analyzer.cancelAndFinishNow()
    }
    return try await text.trimmingCharacters(in: .whitespacesAndNewlines)
}

@main
struct Transcribe {
    static func main() async {
        let words = CommandLine.arguments
        guard words.count == 3 else { stop(2) }
        guard #available(macOS 26, *), SpeechTranscriber.isAvailable,
            let locale = await language(words[2])
        else { stop(3) }
        if words[1] == "--check" { stop(0) }
        guard let rate = Double(words[1]), (8000...96000).contains(rate) else { stop(2) }
        let audio = FileHandle.standardInput.readDataToEndOfFile()
        guard audio.count >= 2, audio.count % 2 == 0 else { stop(2) }
        do {
            print(try await transcribe(audio, rate: rate, locale: locale), terminator: "")
        } catch {
            stop(1)
        }
    }
}
