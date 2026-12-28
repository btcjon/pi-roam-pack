// What the app and the extension that opens its alerts share: the keychain of their App Group, and the seal.

import CryptoKit
import Foundation
import Security

enum PiVault {
  enum Name: String {
    /// Opens alerts. Readable on a locked phone, as alerts arrive there.
    case seal
    /// Which registration this is, and where. No secret.
    case device
    /// The two signing keys: what the Secure Enclave gives back for them, of no use on another phone.
    case answerKey
    case faceKey
    /// The copy of the page's sign-in, for when WebKit wiped the page's own.
    case signIn
  }

  private static func query(_ name: Name) -> [CFString: Any] {
    var query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "com.example.pi-roam.alerts",
      kSecAttrAccount: name.rawValue,
      kSecUseDataProtectionKeychain: true,
    ]
    if let group = Bundle.main.object(forInfoDictionaryKey: "PiAppGroup") as? String {
      query[kSecAttrAccessGroup] = group
    }
    return query
  }

  static func read(_ name: Name) -> Data? {
    var query = query(name)
    query[kSecReturnData] = true
    var found: CFTypeRef?
    return SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess ? found as? Data : nil
  }

  /// Never leaves this phone: not in a backup, not in iCloud.
  static func write(_ name: Name, _ data: Data, whenUnlocked: Bool = false) throws {
    remove(name)
    var query = query(name)
    query[kSecValueData] = data
    query[kSecAttrAccessible] = whenUnlocked
      ? kSecAttrAccessibleWhenUnlockedThisDeviceOnly
      : kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(query as CFDictionary, nil)
    guard status == errSecSuccess else { throw PiProblem.keychain(status) }
  }

  /// The registration this phone has now, by its id; none when it isn't connected.
  static func deviceId() -> String? {
    struct Registration: Decodable { let device: String }
    return read(.device).flatMap { try? JSONDecoder().decode(Registration.self, from: $0) }?.device
  }

  static func remove(_ name: Name) {
    SecItemDelete(query(name) as CFDictionary)
  }
}

enum PiProblem: Error {
  case keychain(OSStatus)
  case noFaceID
  case cancelled
  case notConnected
}

extension Data {
  init?(base64url text: String) {
    var text = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while text.count % 4 != 0 { text += "=" }
    self.init(base64Encoded: text)
  }

  var base64url: String {
    base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}

/// What an alert says once it is open. `level` is "ask" (its choices become buttons) or "open".
struct PiAlertWords: Decodable {
  let alert: String
  let device: String
  let level: String
  let text: String?
  let choices: [String]?
  let approval: Bool?
}

enum PiSeal {
  /// The counterpart of `seal` in `server/ruddir-phone/crypto.ts`.
  static func open(_ sealed: String) -> PiAlertWords? {
    guard
      let bytes = Data(base64url: sealed), bytes.count > 60,
      let raw = PiVault.read(.seal),
      let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: raw),
      let from = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: bytes.prefix(32)),
      let shared = try? key.sharedSecretFromKeyAgreement(with: from),
      let box = try? ChaChaPoly.SealedBox(combined: bytes.dropFirst(32))
    else { return nil }
    let secret = shared.hkdfDerivedSymmetricKey(
      using: SHA256.self,
      salt: from.rawRepresentation + key.publicKey.rawRepresentation,
      sharedInfo: Data("ruddir-phone/seal/1".utf8),
      outputByteCount: 32
    )
    guard let text = try? ChaChaPoly.open(box, using: secret) else { return nil }
    return try? JSONDecoder().decode(PiAlertWords.self, from: text)
  }
}
