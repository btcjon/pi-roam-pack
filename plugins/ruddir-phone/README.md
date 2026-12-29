# Phone

Companion server plugin for the Pi Roam iOS app. Tells your companion iPhone app that something waits in Pi, and takes your signed answer.

## How it works

1. **Connect.** The app makes two P-256 keys: `answerKey`, usable while the phone is unlocked, and `faceKey`, usable only after Face ID. From your signed-in page it registers both, each signing the server's origin and that sign-in. The registration ends when you sign out there or disconnect the phone.
2. **Alert.** Every 3 seconds the plugin looks for new questions. One that still waits after 15 seconds goes to Apple as "Something needs you." plus a sealed part only the phone can open. A question answered elsewhere takes its alert back.
3. **Answer.** The phone signs `do`, `alert`, the answer and the time. The server checks the signature, that the time is newer than the last one, and that the alert is that phone's. Pi's own request takes the first answer; any later one gets `elsewhere`.

| What waits | Lock screen | Signature needed |
| --- | --- | --- |
| A plain question (`ruddir.inbox.ask`) | "Pi asks", its words, choices, text reply | `answerKey` |
| The same, with iOS previews set to "Always" | "Pi has a question", no words, no buttons | `answerKey` |
| A plain question in a private place, or one too long for an alert | "Something in Pi needs you", no words, no buttons | `answerKey` |
| A question with words about sending, money, deleting or access | "Something in Pi needs you", no words, no buttons | `faceKey` |
| An approval | "Pi needs your approval", no words, no buttons | `faceKey` |
| Any other kind | "Something in Pi needs you", no words, no buttons | Answered in Pi's page |
| An alert this phone can't open, or one for an earlier registration | "Something needs you." | None: it opens nothing |

The push token, the device id and the alert id grant nothing. Logs hold no question, answer, token or key.

## Keys

Real pushes go out only on the Pi named `big`, and only with these in `~/.config/fnox/ruddir-phone.toml`, an fnox file of its own, so that no other agent gets the key:

- `RUDDIR_APNS_PRIVATE_KEY`: the push key file, with its line ends as `\n`
- `RUDDIR_APNS_KEY_ID`, `RUDDIR_APNS_TEAM_ID`

Configure this key for this app's alerts only. Apple takes it for its test service ("sandbox") and refuses it for the live one, so the app must be a development build from Xcode (`phone-build.sh`). An ad hoc, TestFlight or App Store build needs a key for the live service.

Without them nothing is sent. `RUDDIR_PHONE_TEST_FOLDER` writes pushes as files instead.

## Test

From the repo's root: `npm run test:server`. It needs links in `server/node_modules` to `@earendil-works/*`, `typebox` and `@types` of an installed Pi Roam. `test/live.ts` starts a throwaway Pi for the simulator; its orders are on `127.0.0.1:48766`.
