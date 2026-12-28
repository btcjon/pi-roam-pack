import UserNotifications

/// Turns a sealed alert into what shows. Apple and the network carried it sealed; here it gets its words and its buttons.
/// Anything that doesn't open, or that was meant for another registration, stays "Something needs you."
enum PiAlertContent {
  static func fill(_ content: UNMutableNotificationContent, done: @escaping (UNNotificationContent) -> Void) {
    let sealed = content.userInfo["sealed"] as? String
    content.userInfo = [:]
    content.threadIdentifier = "pi"
    guard let sealed, let words = PiSeal.open(sealed), words.device == PiVault.deviceId() else { return done(content) }
    content.userInfo = ["alert": words.alert]
    guard words.level == "ask", let text = words.text else {
      content.title = words.approval == true ? "Pi needs your approval" : "Something in Pi needs you"
      content.body = "Open to see it. Face ID comes first."
      return done(content)
    }
    let choices = words.choices ?? []
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      // iOS shows an alert's words only once the phone knows his face, unless he set previews to "Always". Then anyone
      // could read them, so they stay out.
      if settings.showPreviewsSetting == .always {
        content.title = "Pi has a question"
        content.body = "Open to read it."
        return done(content)
      }
      content.title = "Pi asks"
      content.body = text
      content.userInfo = ["alert": words.alert, "text": text, "choices": choices]
      PiCategory.add(alert: words.alert, choices: choices) { category in
        content.categoryIdentifier = category
        done(content)
      }
    }
  }
}
