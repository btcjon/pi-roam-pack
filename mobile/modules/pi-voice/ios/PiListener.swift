import AVFoundation
import Speech

/// The microphone and the phone's own recognizer. No sound leaves the phone: a language the phone can't recognize by itself
/// is refused instead of sent to Apple. Everything here runs on the main queue, apart from the sound itself.
@MainActor final class PiListener {
  var onWords: (String) -> Void = { _ in }
  /// `problem` is nil when it ended as asked.
  var onEnd: (_ text: String, _ problem: String?) -> Void = { _, _ in }

  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var words = PiWords()
  /// Counts the times it listened, so a late result of an earlier one is dropped.
  private var turn = 0
  private var watching: NSObjectProtocol?

  /// "yes", "microphone" or "speech" (switched off for the app).
  static func ask() async -> String {
    if standsIn { return "yes" }
    let speech = await withCheckedContinuation { done in SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0) } }
    guard speech == .authorized else { return "speech" }
    return await AVAudioApplication.requestRecordPermission() ? "yes" : "microphone"
  }

  nonisolated static var allowed: Bool {
    standsIn || SFSpeechRecognizer.authorizationStatus() == .authorized && AVAudioApplication.shared.recordPermission == .granted
  }

  /// "yes", "language" or "failed".
  func start() -> String {
    cancel()
    #if targetEnvironment(simulator)
      pretend()
      return "yes"
    #else
      return listen()
    #endif
  }

  // A simulator would open the microphone of the Mac it runs on. It never does here: it hears what `-heard <text>` says.
  #if targetEnvironment(simulator)
    nonisolated static let standsIn = true
    private var pretending: Task<Void, Never>?

    private func pretend() {
      let said = (UserDefaults.standard.string(forKey: "heard") ?? "").split(separator: " ")
      turn += 1
      words = PiWords()
      pretending = Task { @MainActor [weak self] in
        for count in said.indices {
          try? await Task.sleep(for: .milliseconds(150))
          guard let self, !Task.isCancelled else { return }
          self.words.hear(said[...count].joined(separator: " "), closes: false)
          self.onWords(self.words.text)
        }
      }
    }
  #else
    nonisolated static let standsIn = false
  #endif

  private func listen() -> String {
    guard let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition else { return "language" }
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.addsPunctuation = true
    request.taskHint = .dictation
    let engine = AVAudioEngine()
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
      try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
      try session.setActive(true)
      let format = engine.inputNode.outputFormat(forBus: 0)
      // Without a microphone the tap below would raise an Objective-C exception, which ends the app.
      guard format.sampleRate > 0, format.channelCount > 0 else { throw CocoaError(.featureUnsupported) }
      engine.inputNode.installTap(onBus: 0, bufferSize: 2048, format: format, block: Self.feeding(request))
      engine.prepare()
      try engine.start()
    } catch {
      engine.inputNode.removeTap(onBus: 0)
      release()
      return "failed"
    }
    turn += 1
    let own = turn
    words = PiWords()
    self.engine = engine
    self.request = request
    watching = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.end(own, problem: "interrupted") }
    }
    task = Self.recognize(recognizer, request) { [weak self] text, closes, over, failed in
      self?.heard(own, text, closes, over, failed)
    }
    return "yes"
  }

  /// The microphone closes; the last words may still change for a moment, then `onEnd`.
  func finish() {
    #if targetEnvironment(simulator)
      pretending?.cancel()
    #else
      guard engine != nil else { return }
    #endif
    let own = turn
    stopSound()
    request?.endAudio()
    Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(1.5))
      self?.end(own, problem: nil)
    }
  }

  /// Drops everything; no `onEnd`.
  func cancel() {
    turn += 1
    close()
  }

  private func heard(_ own: Int, _ text: String?, _ closes: Bool, _ over: Bool, _ failed: Bool) {
    guard own == turn else { return }
    if let text {
      words.hear(text, closes: closes)
      onWords(words.text)
    }
    if over || failed {
      // Silence is no failure: the text is then just empty. While it still listens, stopping by itself is one.
      end(own, problem: failed && engine != nil && words.text.isEmpty ? "failed" : nil)
    }
  }

  private func end(_ own: Int, problem: String?) {
    guard own == turn else { return }
    turn += 1
    let text = words.text
    close()
    onEnd(text, problem)
  }

  private func stopSound() {
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
  }

  private func close() {
    #if targetEnvironment(simulator)
      pretending?.cancel()
    #endif
    let open = task != nil
    stopSound()
    task?.cancel()
    task = nil
    request = nil
    if let watching { NotificationCenter.default.removeObserver(watching) }
    watching = nil
    if open { release() }
  }

  private func release() {
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  // Outside the main actor: the system calls these blocks on its own queues, and Swift ends an app that is wrong about that.
  private nonisolated static func feeding(_ request: SFSpeechAudioBufferRecognitionRequest) -> AVAudioNodeTapBlock {
    { buffer, _ in request.append(buffer) }
  }

  private nonisolated static func recognize(
    _ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest,
    _ heard: @escaping @MainActor (_ text: String?, _ closes: Bool, _ over: Bool, _ failed: Bool) -> Void
  ) -> SFSpeechRecognitionTask {
    recognizer.recognitionTask(with: request) { result, error in
      let text = result?.bestTranscription.formattedString
      let (closes, over, failed) = (result?.speechRecognitionMetadata != nil, result?.isFinal == true, error != nil)
      DispatchQueue.main.async { heard(text, closes, over, failed) }
    }
  }
}
