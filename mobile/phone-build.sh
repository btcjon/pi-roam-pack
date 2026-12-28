#!/bin/zsh -l
# Builds the app for your iPhone on your Mac, with Xcode's own account. Run from the repo there.
#   ./phone-build.sh compile   everything but the signature: finds build errors without touching a keychain
#   ./phone-build.sh sign      the same, signed; needs `compile` first. It never unlocks or changes a keychain.
# Over SSH `sign` fails (errSecInternalComponent): the keychain opens only in your own desktop session. There he runs `sign`, or
# opens ios/RuddirPi.xcworkspace, picks his iPhone and presses Run.
# A build signed this way gets its alerts from Apple's test service ("sandbox"), which is all his push key may use.
set -e
cd "$(dirname "$0")"
export PI_PUSH=sandbox EXPO_PUBLIC_PI_SERVER_URL=https://pi.example.com/ CI=1 COCOAPODS_DISABLE_STATS=1 LANG=en_US.UTF-8
case "$1" in
compile)
	npm ci --no-audit --no-fund --ignore-scripts
	npx expo prebuild --platform ios --clean --no-install
	(cd ios && pod install)
	# So that Run in Xcode itself works too: the finished app, not one that waits for a developer's server, and Node,
	# which an Xcode started from the Dock doesn't find.
	sed -i "" 's/buildConfiguration = "Debug"/buildConfiguration = "Release"/' ios/RuddirPi.xcodeproj/xcshareddata/xcschemes/RuddirPi.xcscheme
	print -r "export NODE_BINARY=$(command -v node) PI_PUSH=$PI_PUSH EXPO_PUBLIC_PI_SERVER_URL=$EXPO_PUBLIC_PI_SERVER_URL" > ios/.xcode.env.local
	signing=(CODE_SIGNING_ALLOWED=NO)
	;;
sign) signing=(-allowProvisioningUpdates) ;;
*) echo "compile or sign?" && exit 2 ;;
esac
nice -n 15 xcodebuild -workspace ios/RuddirPi.xcworkspace -scheme RuddirPi -configuration Release -sdk iphoneos \
	-destination "generic/platform=iOS" -derivedDataPath build -jobs "${JOBS:-4}" $signing -quiet build
