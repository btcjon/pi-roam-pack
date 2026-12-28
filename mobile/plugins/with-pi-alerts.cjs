// Puts the alert service (the extension that opens Pi's sealed alerts) into the iOS project, with the App Group whose
// keychain it shares with the app. Runs on every prebuild.
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("expo/config-plugins");
const { cpSync, mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const NAME = "AlertService";
/** Compiled into the extension and, by its podspec, into the app. */
const SHARED = ["PiVault.swift", "PiCategory.swift", "PiAlertContent.swift"];
const plist = (entries) =>
	`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${entries}</dict>\n</plist>\n`;

module.exports = function withPiAlerts(config, { server, push }) {
	const bundle = config.ios.bundleIdentifier;
	const group = `group.${bundle}`;
	config = withInfoPlist(config, (mod) => {
		mod.modResults.PiServer = server;
		mod.modResults.PiPush = push;
		mod.modResults.PiAppGroup = group;
		return mod;
	});
	config = withEntitlementsPlist(config, (mod) => {
		mod.modResults["aps-environment"] = push === "sandbox" ? "development" : "production";
		mod.modResults["com.apple.security.application-groups"] = [group];
		return mod;
	});
	config = withDangerousMod(config, [
		"ios",
		(mod) => {
			const root = mod.modRequest.projectRoot;
			const target = join(mod.modRequest.platformProjectRoot, NAME);
			mkdirSync(target, { recursive: true });
			cpSync(join(root, "plugins/alert-service/AlertService.swift"), join(target, "AlertService.swift"));
			for (const file of SHARED)
				cpSync(join(root, "modules/pi-alerts/ios/Shared", file), join(target, file));
			writeFileSync(
				join(target, `${NAME}.entitlements`),
				plist(`\t<key>com.apple.security.application-groups</key>\n\t<array>\n\t\t<string>${group}</string>\n\t</array>\n`),
			);
			writeFileSync(
				join(target, "Info.plist"),
				plist(
					`${Object.entries({
						CFBundleDisplayName: "Pi",
						CFBundleExecutable: "$(EXECUTABLE_NAME)",
						CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
						CFBundleName: "$(PRODUCT_NAME)",
						CFBundlePackageType: "$(PRODUCT_BUNDLE_PACKAGE_TYPE)",
						CFBundleShortVersionString: "$(MARKETING_VERSION)",
						CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
						PiAppGroup: group,
					})
						.map(([key, value]) => `\t<key>${key}</key>\n\t<string>${value}</string>\n`)
						.join("")}\t<key>NSExtension</key>\n\t<dict>\n\t\t<key>NSExtensionPointIdentifier</key>\n\t\t<string>com.apple.usernotifications.service</string>\n\t\t<key>NSExtensionPrincipalClass</key>\n\t\t<string>$(PRODUCT_MODULE_NAME).${NAME}</string>\n\t</dict>\n`,
				),
			);
			return mod;
		},
	]);
	return withXcodeProject(config, (mod) => {
		const project = mod.modResults;
		if (project.pbxTargetByName(NAME) || project.pbxTargetByName(`"${NAME}"`)) return mod;
		// Without these two sections `addTargetDependency` adds nothing, and Xcode may build the app first.
		const { objects } = project.hash.project;
		objects.PBXTargetDependency ??= {};
		objects.PBXContainerItemProxy ??= {};
		const target = project.addTarget(NAME, "app_extension", NAME, `${bundle}.alerts`);
		const files = ["AlertService.swift", ...SHARED];
		const folder = project.addPbxGroup([...files, "Info.plist", `${NAME}.entitlements`], NAME, NAME);
		project.addToPbxGroup(folder.uuid, project.getFirstProject().firstProject.mainGroup);
		project.addBuildPhase(files, "PBXSourcesBuildPhase", "Sources", target.uuid);
		project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
		const settings = {
			CODE_SIGN_ENTITLEMENTS: `${NAME}/${NAME}.entitlements`,
			CODE_SIGN_STYLE: "Automatic",
			CURRENT_PROJECT_VERSION: mod.ios.buildNumber ?? "1",
			GENERATE_INFOPLIST_FILE: "NO",
			INFOPLIST_FILE: `${NAME}/Info.plist`,
			IPHONEOS_DEPLOYMENT_TARGET: "17.0",
			MARKETING_VERSION: mod.version,
			PRODUCT_BUNDLE_IDENTIFIER: `"${bundle}.alerts"`,
			SKIP_INSTALL: "YES",
			SWIFT_VERSION: "5.0",
			TARGETED_DEVICE_FAMILY: '"1"',
			...(mod.ios.appleTeamId ? { DEVELOPMENT_TEAM: mod.ios.appleTeamId } : {}),
		};
		const lists = project.pbxXCConfigurationList();
		const configurations = lists[target.pbxNativeTarget.buildConfigurationList].buildConfigurations;
		const all = project.pbxXCBuildConfigurationSection();
		for (const { value } of configurations) Object.assign(all[value].buildSettings, settings);
		// A simulator build made without any signing (`PI_UNSIGNED=1`) carries its rights in the program itself, as Xcode's
		// own simulator builds do. Never for a phone: there only a signature gives them.
		if (process.env.PI_UNSIGNED === "1")
			for (const { buildSettings } of Object.values(all)) {
				// The app's own rights are written after this step, always at this path.
				const app = mod.modRequest.projectName;
				const rights = buildSettings?.INFOPLIST_FILE === `${app}/Info.plist` ? `${app}/${app}.entitlements` : buildSettings?.CODE_SIGN_ENTITLEMENTS;
				if (!rights) continue;
				buildSettings['"OTHER_LDFLAGS[sdk=iphonesimulator*]"'] = [
					...(buildSettings.OTHER_LDFLAGS ?? ['"$(inherited)"']),
					...["__entitlements", "__ents_der"].flatMap((section) => [
						'"-sectcreate"', '"__TEXT"', `"${section}"`,
						`"$(SRCROOT)/${rights}${section === "__ents_der" ? ".der" : ""}"`,
					]),
				];
			}
		return mod;
	});
};
