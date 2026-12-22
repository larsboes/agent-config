// speech AUDIO LOCALE [--install]: transcribe on this Mac with Apple's SpeechAnalyzer (macOS 26).
// Prints one JSON object per segment: start (seconds), text, confidence.
import AVFoundation
import Speech

struct Segment: Encodable {
    let start: Double
    let text: String
    let confidence: Double?
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

@main struct Main {
    static func main() async {
        let arguments = CommandLine.arguments
        guard arguments.count >= 3 else { fail("usage: speech AUDIO LOCALE [--install]") }
        do {
            try await transcribe(arguments[1], arguments[2], install: arguments.contains("--install"))
        } catch {
            fail(error.localizedDescription)
        }
    }

    static func transcribe(_ path: String, _ language: String, install: Bool) async throws {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language))
        else { fail("macOS has no speech model for \(language)") }
        let transcriber = SpeechTranscriber(
            locale: locale, transcriptionOptions: [], reportingOptions: [],
            attributeOptions: [.audioTimeRange, .transcriptionConfidence])
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            guard install else {
                fail("the speech model for \(language) is not on this Mac. Run again with --install-language.")
            }
            try await request.downloadAndInstall()
        }
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        async let printing: Void = {
            for try await result in transcriber.results {
                let scores = result.text.runs.compactMap(\.transcriptionConfidence)
                let segment = Segment(
                    start: result.range.start.seconds, text: String(result.text.characters),
                    confidence: scores.isEmpty ? nil : scores.reduce(0, +) / Double(scores.count))
                print(String(decoding: try JSONEncoder().encode(segment), as: UTF8.self))
            }
        }()
        let audio = try AVAudioFile(forReading: URL(fileURLWithPath: path))
        if let end = try await analyzer.analyzeSequence(from: audio) {
            try await analyzer.finalizeAndFinish(through: end)
        } else {
            await analyzer.cancelAndFinishNow()
        }
        try await printing
    }
}
