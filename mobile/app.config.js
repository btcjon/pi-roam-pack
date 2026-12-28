// The address and Apple's push service are fixed when the app is built: nothing on the phone can point it elsewhere.
const server = new URL(process.env.EXPO_PUBLIC_PI_SERVER_URL || "https://pi.example.com/").origin;
const push = process.env.PI_PUSH === "sandbox" ? "sandbox" : "production";
const background = "#0c0e12";
const bundle = "com.example.pi-roam";

module.exports = {
	name: "Ruddir Pi",
	slug: "ruddir-mobile-shell",
	version: "0.1.0",
	orientation: "portrait",
	scheme: "ruddir-pi",
	userInterfaceStyle: "dark",
	backgroundColor: background,
	icon: "./assets/icon.png",
	platforms: ["ios"],
	ios: {
		bundleIdentifier: bundle,
		buildNumber: "1",
		appleTeamId: "YOUR_APPLE_TEAM_ID",
		supportsTablet: false,
		infoPlist: {
			ITSAppUsesNonExemptEncryption: false,
			NSFaceIDUsageDescription: "Face ID opens Pi and confirms what you approve.",
			NSMicrophoneUsageDescription: "Lets you talk to Pi.",
			NSSpeechRecognitionUsageDescription: "Turns what you say into text, on this iPhone.",
			UIBackgroundModes: ["remote-notification"],
		},
	},
	// EAS makes a signing profile for the alert extension only when it is named here.
	extra: {
		eas: {
			build: {
				experimental: {
					ios: {
						appExtensions: [
							{
								targetName: "AlertService",
								bundleIdentifier: `${bundle}.alerts`,
								entitlements: { "com.apple.security.application-groups": [`group.${bundle}`] },
							},
						],
					},
				},
			},
		},
	},
	plugins: [
		["expo-splash-screen", { backgroundColor: background }],
		["expo-build-properties", { ios: { deploymentTarget: "17.0" } }],
		["./plugins/with-pi-alerts.cjs", { server, push }],
	],
};
