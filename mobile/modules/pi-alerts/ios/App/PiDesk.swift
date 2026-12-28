import Foundation
import LocalAuthentication

/// This phone's registration with Pi. `last` is the time of its latest message: each one is later than the one before.
struct PiDevice: Codable {
  var device: String
  var pushToken: String
  var last: Int64
}

/// How an answer went. `offline` and `failed` may be tried again.
enum PiOutcome: String {
  case answered, elsewhere, used, over, refused, clock, face, offline, failed
}

/// Talks to the plugin `ruddir.phone` on Pi. Only ever to the address built into the app.
actor PiDesk {
  static let shared = PiDesk()

  static let origin: String = {
    let text = Bundle.main.object(forInfoDictionaryKey: "PiServer") as? String ?? ""
    return text.hasSuffix("/") ? String(text.dropLast()) : text
  }()

  private let session: URLSession = {
    let settings = URLSessionConfiguration.ephemeral
    settings.timeoutIntervalForRequest = 8
    settings.httpShouldSetCookies = false
    settings.requestCachePolicy = .reloadIgnoringLocalCacheData
    return URLSession(configuration: settings, delegate: NoRedirects(), delegateQueue: nil)
  }()

  static func device() -> PiDevice? {
    PiVault.read(.device).flatMap { try? JSONDecoder().decode(PiDevice.self, from: $0) }
  }

  static func keep(_ device: PiDevice) throws {
    try PiVault.write(.device, JSONEncoder().encode(device))
  }

  static func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

  static func json(_ fields: [String: Any]) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]), as: UTF8.self)
  }

  /// Signs `fields` and sends them. The status is 0 when Pi can't be reached.
  private func say(_ fields: [String: Any], face: LAContext? = nil) async -> (status: Int, value: [String: Any]) {
    guard var device = Self.device() else { return (403, [:]) }
    device.last = max(device.last + 1, Self.now())
    var fields = fields
    fields["device"] = device.device
    fields["at"] = device.last
    do {
      try Self.keep(device)
      let payload = try Self.json(fields)
      let body = try Self.json(["payload": payload, "signature": PiKeys.sign(payload, face: face)])
      guard let url = URL(string: Self.origin + "/x/ruddir.phone/signed") else { return (0, [:]) }
      var request = URLRequest(url: url)
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = Data(body.utf8)
      let (data, response) = try await session.data(for: request)
      let value = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
      return ((response as? HTTPURLResponse)?.statusCode ?? 0, value ?? [:])
    } catch {
      return (0, [:])
    }
  }

  func read(_ alert: String) async -> (outcome: PiOutcome?, card: [String: Any]) {
    let (status, value) = await say(["do": "read", "alert": alert])
    return status == 200 ? (nil, value) : (outcome(status, value), [:])
  }

  /// `answer` is `choice` and `text`, or `approved`. Tried again only while Pi can't be reached: Pi takes one answer an
  /// alert, so trying again can't answer twice.
  func answer(_ alert: String, _ answer: [String: String], face: LAContext? = nil, tries: Int = 1) async -> PiOutcome {
    var fields: [String: Any] = answer
    fields["do"] = "answer"
    fields["alert"] = alert
    for attempt in 1...max(1, tries) {
      let (status, value) = await say(fields, face: face)
      let how = outcome(status, value)
      if (how != .offline && how != .failed) || attempt == tries { return how }
      try? await Task.sleep(nanoseconds: UInt64(attempt) * 1_500_000_000)
    }
    return .failed
  }

  private func outcome(_ status: Int, _ value: [String: Any]) -> PiOutcome {
    if status == 200 { return PiOutcome(rawValue: value["answered"] as? String ?? "") ?? .failed }
    if status == 0 { return .offline }
    let error = value["error"] as? String
    if status == 410 { return .over }
    if status == 403 { return error == "face" ? .face : error == "refused" ? .refused : .failed }
    return error == "clock" ? .clock : .failed
  }

  /// Alerts that still wait; nil when Pi can't say.
  func waiting() async -> [String]? {
    let (status, value) = await say(["do": "waiting"])
    return status == 200 ? value["alerts"] as? [String] : nil
  }

  func token(_ token: String) async {
    guard let device = Self.device(), device.pushToken != token else { return }
    let (status, _) = await say(["do": "token", "pushToken": token, "push": Self.push])
    if status == 200, var now = Self.device() {
      now.pushToken = token
      try? Self.keep(now)
    }
  }

  func leave() async { _ = await say(["do": "leave"]) }

  /// Which of Apple's push services makes this build's tokens: set with the entitlement, when the app is built.
  static var push: String { Bundle.main.object(forInfoDictionaryKey: "PiPush") as? String ?? "production" }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}
