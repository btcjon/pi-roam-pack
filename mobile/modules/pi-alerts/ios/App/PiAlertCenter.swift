import ExpoModulesCore
import UIKit
import UserNotifications

/// Takes what he does with an alert. All of it is native, so an answer from the lock screen doesn't wait for the page.
final class PiAlertCenter: NSObject, UNUserNotificationCenterDelegate {
  static let shared = PiAlertCenter()

  /// The alert he opened, until the app shows it.
  private(set) var opened: String?
  var onOpen: ((String) -> Void)?
  private(set) var pushToken = ""
  private var tokenWaiters: [CheckedContinuation<String, Never>] = []

  func takeOpened() -> String? {
    defer { opened = nil }
    return opened
  }

  // MARK: Apple's token

  func got(token: String) {
    pushToken = token
    let waiters = tokenWaiters
    tokenWaiters = []
    waiters.forEach { $0.resume(returning: token) }
    if !token.isEmpty { Task { await PiDesk.shared.token(token) } }
  }

  @MainActor func freshToken() async -> String {
    if !pushToken.isEmpty { return pushToken }
    let token = await withCheckedContinuation { waiter in
      tokenWaiters.append(waiter)
      UIApplication.shared.registerForRemoteNotifications()
      DispatchQueue.main.asyncAfter(deadline: .now() + 10) { if !self.tokenWaiters.isEmpty { self.got(token: "") } }
    }
    #if targetEnvironment(simulator)
      // A simulator without Apple's push service: the test's own push needs no token.
      return token.isEmpty ? String(repeating: "0", count: 64) : token
    #else
      return token
    #endif
  }

  // MARK: Alerts

  // Both in their form with a completion handler: UIKit wants it called on the main thread and ends the app otherwise,
  // which the `async` form doesn't promise.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    Task { @MainActor in
      await take(response)
      completionHandler()
    }
  }

  @MainActor private func take(_ response: UNNotificationResponse) async {
    let content = response.notification.request.content
    guard let alert = content.userInfo["alert"] as? String else { return }
    var answer: [String: String] = [:]
    let action = response.actionIdentifier
    if action == PiCategory.words, let text = (response as? UNTextInputNotificationResponse)?.userText {
      let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !text.isEmpty { answer["text"] = text }
    } else if action.hasPrefix(PiCategory.choice), let index = Int(action.dropFirst(PiCategory.choice.count)),
      let choices = content.userInfo["choices"] as? [String], choices.indices.contains(index)
    {
      answer["choice"] = choices[index]
    } else if action == UNNotificationDefaultActionIdentifier {
      opened = alert
      onOpen?(alert)
      return
    }
    if answer.isEmpty { return }
    // iOS stops the app when this returns; the background task keeps it for the retries.
    let task = UIApplication.shared.beginBackgroundTask(withName: "Pi answer")
    let outcome = await PiDesk.shared.answer(alert, answer, tries: 3)
    await tell(outcome, answer, content)
    UIApplication.shared.endBackgroundTask(task)
  }

  /// Says when an answer didn't count. The alert went with his press, so silence would mean "sent".
  private func tell(_ outcome: PiOutcome, _ answer: [String: String], _ old: UNNotificationContent) async {
    let content = UNMutableNotificationContent()
    content.threadIdentifier = "pi"
    switch outcome {
    case .answered:
      return
    case .elsewhere, .used, .over:
      content.title = "Already answered"
      content.body = "Pi had an answer before this one. Yours changed nothing."
    case .refused:
      content.title = "Not sent"
      content.body = "This phone is no longer connected to Pi. Open the app to connect it again."
    case .clock:
      content.title = "Not sent"
      content.body = "This phone's clock is off by more than five minutes."
    case .face:
      content.title = "Not sent"
      content.body = "This one needs Face ID. Open to answer it."
      content.userInfo = old.userInfo
    case .offline, .failed:
      // The question again, with its buttons. The answer may have arrived all the same; giving it again counts once.
      content.title = "Pi didn't confirm it. Answer again"
      content.body = old.body
      content.userInfo = old.userInfo
      content.categoryIdentifier = old.categoryIdentifier
      content.sound = .default
    }
    let id = "pi-note-\(old.userInfo["alert"] as? String ?? "")"
    try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
  }

  /// Takes alerts off the screen whose question is settled.
  func remove(where gone: @escaping (String) -> Bool) async {
    let center = UNUserNotificationCenter.current()
    let ids = await center.deliveredNotifications().filter { shown in
      (shown.request.content.userInfo["alert"] as? String).map(gone) ?? false
    }.map(\.request.identifier)
    center.removeDeliveredNotifications(withIdentifiers: ids)
  }
}

public class PiAlertsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // The keychain outlives a deleted app; its registration must not.
    if !UserDefaults.standard.bool(forKey: "installed") {
      PiKeys.forget()
      UserDefaults.standard.set(true, forKey: "installed")
    }
    UNUserNotificationCenter.current().delegate = PiAlertCenter.shared
    if PiDesk.device() != nil { application.registerForRemoteNotifications() }
    #if targetEnvironment(simulator)
      // A simulated push doesn't run the extension. A test starts the app with `-sealed <text>` instead: the extension's own
      // code fills the alert, and it shows eight seconds later, on the lock screen by then.
      if let sealed = UserDefaults.standard.string(forKey: "sealed") {
        let content = UNMutableNotificationContent()
        content.userInfo = ["sealed": sealed]
        content.title = "Pi"
        content.body = "Something needs you."
        content.sound = .default
        PiAlertContent.fill(content) { filled in
          let later = UNTimeIntervalNotificationTrigger(timeInterval: 8, repeats: false)
          UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: filled, trigger: later))
        }
      }
    #endif
    return true
  }

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    PiAlertCenter.shared.got(token: deviceToken.map { String(format: "%02x", $0) }.joined())
  }

  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    PiAlertCenter.shared.got(token: "")
  }

  /// Pi says that a question is settled. It names the alert, nothing else, so it needs no seal: all it can do is hide one.
  public func application(
    _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    guard let over = userInfo["over"] as? String else { return completionHandler(.noData) }
    Task { @MainActor in
      await PiAlertCenter.shared.remove { $0 == over }
      completionHandler(.newData)
    }
  }
}
