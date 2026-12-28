// Which alerts show their words, on a Mac without a simulator. Compiled with the real `PiAlertContent.swift`; the keychain,
// the seal and the buttons are stand-ins, so nothing of the Mac is read. Run by `test/run.sh`.
import UserNotifications

struct PiAlertWords {
  let alert = "a1"
  let device: String
  let level = "open"
  let text: String? = nil
  let choices: [String]? = nil
  let approval: Bool? = true
}
enum PiSeal { static func open(_ sealed: String) -> PiAlertWords? { PiAlertWords(device: sealed) } }
enum PiVault {
  static var device: String?
  static func deviceId() -> String? { device }
}
enum PiCategory { static func add(alert: String, choices: [String], done: @escaping (String) -> Void) { done("") } }

@main enum Test {
  static func title(for device: String, on phone: String?) -> (String, Bool) {
    PiVault.device = phone
    let content = UNMutableNotificationContent()
    content.title = "Pi"
    content.userInfo = ["sealed": device]
    var shown: UNNotificationContent = content
    PiAlertContent.fill(content) { shown = $0 }
    return (shown.title, shown.userInfo["alert"] != nil)
  }

  static func main() {
    var bad = 0
    func check(_ name: String, _ got: (String, Bool), _ want: (String, Bool)) {
      if got != want { bad += 1 }
      print(got == want ? "ok  " : "FAIL", name, got)
    }
    check("this phone's alert shows", title(for: "new", on: "new"), ("Pi needs your approval", true))
    check("an earlier registration's stays closed", title(for: "old", on: "new"), ("Pi", false))
    check("a phone that isn't connected shows nothing", title(for: "old", on: nil), ("Pi", false))
    exit(bad == 0 ? 0 : 1)
  }
}
