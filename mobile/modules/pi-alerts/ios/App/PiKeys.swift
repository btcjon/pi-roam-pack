import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// The two keys this phone signs with. They are made in the Secure Enclave and can't leave it.
///
/// - `answer`: usable while the phone is unlocked. It answers plain questions.
/// - `face`: the hardware uses it only right after Face ID, and drops it for good when the faces on the phone change. The
///   server takes an approval with this key alone, so nothing else in the app can approve.
///
/// A simulator has no such hardware: there the face key is a plain one behind the same Face ID question, which proves
/// the app's way but not the lock on the key.
enum PiKeys {
  static let signedPrefix = Data("ruddir-phone/1\n".utf8)

  /// Asks for Face ID now, never for the passcode: a passcode can be watched.
  static func faceID(_ reason: String) async throws -> LAContext {
    let context = LAContext()
    context.localizedFallbackTitle = ""
    context.touchIDAuthenticationAllowableReuseDuration = 0
    var problem: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &problem) else { throw PiProblem.noFaceID }
    do {
      _ = try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason)
      return context
    } catch {
      throw PiProblem.cancelled
    }
  }

  private static func access(_ flags: SecAccessControlCreateFlags) throws -> SecAccessControl {
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, nil)
    else { throw PiProblem.keychain(errSecParam) }
    return access
  }

  static func make() throws {
    #if targetEnvironment(simulator)
      try PiVault.write(.answerKey, P256.Signing.PrivateKey().rawRepresentation, whenUnlocked: true)
      try PiVault.write(.faceKey, P256.Signing.PrivateKey().rawRepresentation, whenUnlocked: true)
    #else
      let answer = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access(.privateKeyUsage))
      let face = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access([.privateKeyUsage, .biometryCurrentSet]))
      try PiVault.write(.answerKey, answer.dataRepresentation, whenUnlocked: true)
      try PiVault.write(.faceKey, face.dataRepresentation, whenUnlocked: true)
    #endif
    try PiVault.write(.seal, Curve25519.KeyAgreement.PrivateKey().rawRepresentation)
  }

  /// `face` nil signs with the answer key; the context of a passed Face ID signs with the face key.
  static func sign(_ payload: String, face: LAContext? = nil) throws -> String {
    guard let kept = PiVault.read(face == nil ? .answerKey : .faceKey) else { throw PiProblem.notConnected }
    let data = signedPrefix + Data(payload.utf8)
    #if targetEnvironment(simulator)
      return try P256.Signing.PrivateKey(rawRepresentation: kept).signature(for: data).derRepresentation.base64url
    #else
      let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: kept, authenticationContext: face)
      return try key.signature(for: data).derRepresentation.base64url
    #endif
  }

  static func publicKeys() throws -> (answer: String, face: String, seal: String) {
    guard let answer = PiVault.read(.answerKey), let face = PiVault.read(.faceKey), let seal = PiVault.read(.seal)
    else { throw PiProblem.notConnected }
    #if targetEnvironment(simulator)
      let keys = try [answer, face].map { try P256.Signing.PrivateKey(rawRepresentation: $0).publicKey }
    #else
      let keys = try [answer, face].map { try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: $0).publicKey }
    #endif
    let sealKey = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: seal).publicKey
    return (keys[0].x963Representation.base64url, keys[1].x963Representation.base64url, sealKey.rawRepresentation.base64url)
  }

  static func forget() {
    for name in [PiVault.Name.answerKey, .faceKey, .seal, .device] { PiVault.remove(name) }
  }
}
