import UserNotifications

/// The buttons of an alert. Each question has its own, so each gets a category of its own.
enum PiCategory {
  static let prefix = "ask-"
  static let words = "words"
  static let choice = "choice-"
  /// iOS keeps every category an app ever set; the oldest ones go.
  private static let keep = 30

  static func add(alert: String, choices: [String], done: @escaping (String) -> Void) {
    // Every button needs the phone unlocked: with Face ID that is a look at it, without opening the app.
    var actions: [UNNotificationAction] = choices.enumerated().map { index, choice in
      UNNotificationAction(identifier: "\(self.choice)\(index)", title: choice, options: [.authenticationRequired])
    }
    actions.append(
      UNTextInputNotificationAction(
        identifier: words,
        title: choices.isEmpty ? "Answer" : "Write an answer",
        options: [.authenticationRequired],
        textInputButtonTitle: "Send",
        textInputPlaceholder: "Your answer"
      )
    )
    let id = prefix + alert
    let category = UNNotificationCategory(
      identifier: id,
      actions: actions,
      intentIdentifiers: [],
      hiddenPreviewsBodyPlaceholder: "Pi has a question",
      options: []
    )
    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { shown in
      let inUse = Set(shown.map(\.request.content.categoryIdentifier))
      center.getNotificationCategories { all in
        let old = all.filter { $0.identifier != id }
        let spare = old.filter { !inUse.contains($0.identifier) }
        let kept = old.count > keep ? old.subtracting(spare) : old
        center.setNotificationCategories(kept.union([category]))
        // Reading them back returns once they are set, so the alert finds its buttons.
        center.getNotificationCategories { _ in done(id) }
      }
    }
  }
}
