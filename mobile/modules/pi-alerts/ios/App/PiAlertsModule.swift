import ExpoModulesCore
import LocalAuthentication
import UserNotifications

/// What the app's screens may ask of the native part. No key and no signature for free use ever reaches them: they name
/// an alert and an answer, and Face ID is asked in here.
public class PiAlertsModule: Module {
  private lazy var backSwipe = PiBackSwipe { [weak self] in self?.sendEvent("onBack") }

  public func definition() -> ModuleDefinition {
    Name("PiAlerts")
    Events("onOpen", "onBack")
    Constant("server") { PiDesk.origin }

    OnStartObserving {
      PiAlertCenter.shared.onOpen = { [weak self] alert in self?.sendEvent("onOpen", ["alert": alert]) }
    }
    OnStopObserving { PiAlertCenter.shared.onOpen = nil }

    /// From now on a swipe from the left edge sends `onBack`.
    AsyncFunction("watchBack") { @MainActor in self.backSwipe.attach() }

    Function("isConnected") { PiDesk.device() != nil }
    Function("takeOpened") { PiAlertCenter.shared.takeOpened() }

    /// The copy of the page's sign-in, readable only while the phone is unlocked.
    Function("signIn") { PiVault.read(.signIn).flatMap { String(data: $0, encoding: .utf8) } }
    Function("keepSignIn") { (signIn: String?) throws in
      guard let signIn else { return PiVault.remove(.signIn) }
      try PiVault.write(.signIn, Data(signIn.utf8), whenUnlocked: true)
    }

    AsyncFunction("permission") { () async -> String in
      switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
      case .authorized, .provisional, .ephemeral: return "yes"
      case .denied: return "no"
      default: return "unasked"
      }
    }

    AsyncFunction("askPermission") { () async -> Bool in
      (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }

    /// "yes", "no" (cancelled or not him) or "none" (no Face ID on this phone).
    AsyncFunction("unlock") { (reason: String) async -> String in
      do {
        _ = try await PiKeys.faceID(reason)
        return "yes"
      } catch PiProblem.noFaceID {
        return "none"
      } catch {
        return "no"
      }
    }

    /// Makes new keys and signs a registration with both, after Face ID. The signed-in page sends it; Pi's answer goes to
    /// `connected`.
    AsyncFunction("prepare") { (name: String) async throws -> [String: String]? in
      guard let face = try? await PiKeys.faceID("Connect this iPhone to Pi") else { return nil }
      PiKeys.forget()
      try PiKeys.make()
      let keys = try PiKeys.publicKeys()
      let token = await PiAlertCenter.shared.freshToken()
      let payload = try PiDesk.json([
        "do": "register", "origin": PiDesk.origin, "name": name, "answerKey": keys.answer, "faceKey": keys.face,
        "sealKey": keys.seal, "pushToken": token, "push": PiDesk.push, "at": PiDesk.now(),
      ])
      return [
        "payload": payload, "signature": try PiKeys.sign(payload), "faceSignature": try PiKeys.sign(payload, face: face),
        "pushToken": token,
      ]
    }

    AsyncFunction("connected") { (device: String, pushToken: String) throws in
      try PiDesk.keep(PiDevice(device: device, pushToken: pushToken, last: PiDesk.now()))
    }

    AsyncFunction("disconnect") { () async in
      await PiDesk.shared.leave()
      PiKeys.forget()
      await PiAlertCenter.shared.remove { _ in true }
    }

    /// The card behind an alert, as JSON, or the outcome that says why there is none.
    AsyncFunction("read") { (alert: String) async throws -> [String: String] in
      let (outcome, card) = await PiDesk.shared.read(alert)
      if let outcome { return ["outcome": outcome.rawValue] }
      return ["card": try PiDesk.json(card)]
    }

    /// Answers in the app. With `reason`, Face ID is asked right now, for this one answer, and the face key signs it.
    AsyncFunction("answer") { (alert: String, answer: [String: String], reason: String?) async -> String in
      var face: LAContext?
      if let reason {
        do { face = try await PiKeys.faceID(reason) } catch PiProblem.noFaceID { return "noFaceID" } catch { return "cancelled" }
      }
      let outcome = await PiDesk.shared.answer(alert, answer, face: face, tries: 2)
      if ![PiOutcome.offline, .failed, .face, .clock].contains(outcome) { await PiAlertCenter.shared.remove { $0 == alert } }
      return outcome.rawValue
    }

    /// Takes alerts off the lock screen that were settled elsewhere.
    AsyncFunction("tidy") { () async in
      guard PiDesk.device() != nil, let waiting = await PiDesk.shared.waiting() else { return }
      await PiAlertCenter.shared.remove { !waiting.contains($0) }
    }
  }
}
