# Pi Roam iOS Companion App (`mobile/`)

Native iOS 17+ shell for Pi Roam with Face ID gating, encrypted lock-screen push notifications (via a Notification Service Extension), and native voice capture. Pairs with the `plugins/ruddir-phone` server plugin.

## Structure

- **`src/`**: React Native / Expo shell hosting your Pi Roam web UI behind Face ID, plus native sheets for questions, approvals, and voice.
- **`modules/pi-alerts/`**: Key generation (`answerKey` + Face ID-gated `faceKey`), signed responses, and notification actions.
- **`modules/pi-voice/`**: Native on-device speech recognition module.
- **`plugins/alert-service/`**: Notification Service Extension that decrypts sealed push payloads.
- **`ios/`**: Prebuilt Xcode project (`RuddirPi.xcworkspace`) ready to configure and sign.
- **`server/ruddir-phone/`**: Copy of the server plugin with unit/integration tests.

## Build on a Mac with Xcode

1. **Install dependencies:**
   ```bash
   cd mobile
   npm ci
   ```

2. **Set your Pi Roam URL, Bundle ID, and Apple Team ID:**
   - **`app.config.js`**:
     - Replace `YOUR_APPLE_TEAM_ID` in `ios.appleTeamId` with your 10-character Apple Developer Team ID.
     - Replace `com.example.pi-roam` with your own `PRODUCT_BUNDLE_IDENTIFIER` (and keep the `group.<bundle>` App Group matching).
   - **Xcode / Signing (`ios/RuddirPi.xcworkspace`)**:
     - Open `ios/RuddirPi.xcworkspace` in Xcode.
     - For **both** targets (`RuddirPi` and `AlertService`), set **Signing & Capabilities → Team** (`DEVELOPMENT_TEAM`) to your Apple Team ID, and update the Bundle Identifier (`PRODUCT_BUNDLE_IDENTIFIER`) to `<your-bundle-id>` and `<your-bundle-id>.alerts` with matching App Group `group.<your-bundle-id>`.
     - Also update `kSecAttrService` in `ios/AlertService/PiVault.swift` and `modules/pi-alerts/ios/Shared/PiVault.swift`, and `BUNDLE_ID` in `plugins/ruddir-phone/apple.ts` to match your bundle ID.
   - **Server URL**:
     - Set `EXPO_PUBLIC_PI_SERVER_URL=https://pi.example.com/` (your Pi Roam URL) in your environment, `eas.json`, or `phone-build.sh`.

3. **Build for Simulator (no signing needed):**
   ```bash
   PI_SERVER=http://127.0.0.1:48766/ ./simulator-build.sh
   ```

4. **Build for your iPhone:**
   - **Interactive in Xcode:** run `./phone-build.sh compile` once, then open `ios/RuddirPi.xcworkspace`, select your iPhone, and press Run.
   - **Headless over SSH (optional):** set up a dedicated signing keychain with `scripts/setup-build-keychain.sh --p12 /path/to/apple-dev.p12`, then run:
     ```bash
     BUNDLE_ID=com.example.pi-roam \
     TEAM_ID=YOUR_APPLE_TEAM_ID \
     DEVICE_UDID=YOUR_IPHONE_UDID \
     EXPO_PUBLIC_PI_SERVER_URL=https://pi.example.com/ \
     ./scripts/push-to-iphone.sh
     ```

## Server Push Setup (APNs)

Install `plugins/ruddir-phone` on your Pi Roam host and configure your APNs `.p8` key via fnox (`~/.config/fnox/ruddir-phone.toml`):

- `RUDDIR_APNS_PRIVATE_KEY` (key contents with `\n` line breaks)
- `RUDDIR_APNS_KEY_ID` (`YOUR_APNS_KEY_ID`)
- `RUDDIR_APNS_TEAM_ID` (`YOUR_APPLE_TEAM_ID`)

Use `PI_PUSH=sandbox` for Xcode development builds, or `PI_PUSH=production` for ad hoc / TestFlight / App Store builds.

## Security Model

- Plain questions can be answered from the lock screen once unlocked.
- Approvals and sensitive prompts never show lock-screen action buttons; they open the app and require Face ID for every decision.
- The app re-locks after 60 seconds in the background.
- Server origin and APNs environment are compiled into the app at build time.
- Push tokens, device IDs, and alert IDs grant no access without the device's P-256 signatures.

## Checks

```bash
npm run typecheck
npm run test:server
```
