import Foundation

/// The words heard so far. The phone's own recognizer closes a stretch of speech at a pause and may start the next result
/// empty, so what was closed is kept here. Some versions go on with the whole text instead: then it isn't counted twice.
struct PiWords {
  private var kept: [String] = []
  private var now = ""
  private var closed = false

  var text: String { (kept + [now]).filter { !$0.isEmpty }.joined(separator: " ") }

  mutating func hear(_ next: String, closes: Bool) {
    if next.isEmpty { return }
    if closed, !Self.goesOn(from: now, to: next) { kept.append(now) }
    now = next
    closed = closes
  }

  /// Whether `next` is `before` again, with more: its start is the same, apart from marks and capitals.
  private static func goesOn(from before: String, to next: String) -> Bool {
    let (old, new) = (plain(before), plain(next))
    return new.count >= old.count * 3 / 5 && new.prefix(3) == old.prefix(3)
  }

  private static func plain(_ text: String) -> [String] {
    text.lowercased().split { !$0.isLetter && !$0.isNumber && $0 != "'" }.map(String.init)
  }
}
