@main struct Test {
  static func main() {
    var failed = 0
    func check(_ name: String, _ steps: [(String, Bool)], _ wanted: String) {
      var words = PiWords()
      for (text, closes) in steps { words.hear(text, closes: closes) }
      if words.text == wanted { print("ok   \(name)") } else { failed += 1; print("FAIL \(name): \(words.text)") }
    }
    check("one stretch, corrected as it goes", [("I", false), ("eye want", false), ("I want tea", false)], "I want tea")
    check("a pause that starts the text over", [("I want tea", false), ("I want tea.", true), ("and", false), ("and milk", false)], "I want tea. and milk")
    check("a pause after which the whole text goes on", [("I want tea.", true), ("I want tea and", false), ("I want tea and milk", false)], "I want tea and milk")
    check("two pauses", [("One.", true), ("Two.", true), ("Three", false)], "One. Two. Three")
    check("an empty last result loses nothing", [("Call Mia.", true), ("", true)], "Call Mia.")
    if failed > 0 { fatalError("\(failed) failed") }
  }
}
