import AVFoundation
import ExpoModulesCore
import UIKit

/// Listening and reading aloud, both on the phone. The screens decide what is sent.
public class PiVoiceModule: Module {
  private static let aloudKey = "voice.aloud"
  @MainActor private lazy var listener = PiListener()
  @MainActor private lazy var reader = PiReader()

  public func definition() -> ModuleDefinition {
    Name("PiVoice")
    Events("onWords", "onEnd", "onRead")

    Function("isAllowed") { PiListener.allowed }
    AsyncFunction("ask") { () async -> String in await PiListener.ask() }

    AsyncFunction("start") { @MainActor () -> String in
      self.reader.stop()
      self.listener.onWords = { [weak self] in self?.sendEvent("onWords", ["text": $0]) }
      self.listener.onEnd = { [weak self] text, problem in self?.sendEvent("onEnd", ["text": text, "problem": problem ?? ""]) }
      UIImpactFeedbackGenerator(style: .medium).impactOccurred()
      return self.listener.start()
    }
    AsyncFunction("finish") { @MainActor () -> Void in self.listener.finish() }
    AsyncFunction("cancel") { @MainActor () -> Void in self.listener.cancel() }

    /// Reads `text`; `onRead` when it ends by itself.
    AsyncFunction("read") { @MainActor (text: String) -> Void in
      self.reader.onDone = { [weak self] in self?.sendEvent("onRead", [:]) }
      self.reader.read(text)
    }
    AsyncFunction("hush") { @MainActor () -> Void in self.reader.stop() }

    Function("readsAloud") { UserDefaults.standard.bool(forKey: Self.aloudKey) }
    Function("setReadsAloud") { (on: Bool) in UserDefaults.standard.set(on, forKey: Self.aloudKey) }
  }
}

/// iOS's own voice, in the phone's language.
@MainActor final class PiReader: NSObject, AVSpeechSynthesizerDelegate {
  var onDone: () -> Void = {}
  private let voice = AVSpeechSynthesizer()

  override init() {
    super.init()
    voice.delegate = self
  }

  func read(_ text: String) {
    voice.stopSpeaking(at: .immediate)
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
    try? session.setActive(true)
    let words = AVSpeechUtterance(string: text)
    #if targetEnvironment(simulator)
      // It would come out of the Mac's speakers.
      words.volume = 0
    #endif
    voice.speak(words)
  }

  func stop() {
    guard voice.isSpeaking else { return }
    voice.stopSpeaking(at: .immediate)
    release()
  }

  private func release() {
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  nonisolated func speechSynthesizer(_: AVSpeechSynthesizer, didFinish _: AVSpeechUtterance) {
    Task { @MainActor in
      self.release()
      self.onDone()
    }
  }
}
