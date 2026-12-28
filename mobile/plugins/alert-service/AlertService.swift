import UserNotifications

/// Runs when an alert reaches the phone, before it shows.
final class AlertService: UNNotificationServiceExtension {
  private var handler: ((UNNotificationContent) -> Void)?
  private var plain: UNNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    handler = contentHandler
    // What shows if time runs out: the words Apple carried, with nothing in it.
    let safe = UNMutableNotificationContent()
    safe.title = request.content.title
    safe.body = request.content.body
    safe.sound = request.content.sound
    plain = safe
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else { return finish(safe) }
    PiAlertContent.fill(content) { self.finish($0) }
  }

  private func finish(_ content: UNNotificationContent) {
    handler?(content)
    handler = nil
  }

  override func serviceExtensionTimeWillExpire() {
    if let plain { finish(plain) }
  }
}
