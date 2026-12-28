#!/bin/zsh -l
# Builds the app for the simulator on a Mac, unsigned: no signing tool, no keychain, no window. Run from the repo there.
# Usage: PI_SERVER=http://127.0.0.1:48765/ ./simulator-build.sh
set -e
cd "$(dirname "$0")"
export PI_UNSIGNED=1 PI_PUSH=sandbox EXPO_PUBLIC_PI_SERVER_URL="${PI_SERVER:?}" CI=1 COCOAPODS_DISABLE_STATS=1 LANG=en_US.UTF-8
npm ci --no-audit --no-fund --ignore-scripts
npx expo prebuild --platform ios --clean --no-install
for rights in ios/RuddirPi/RuddirPi.entitlements ios/AlertService/AlertService.entitlements; do
	xcrun derq query -f xml -i $rights -o $rights.der --raw
done
(cd ios && pod install)
nice -n 15 xcodebuild -workspace ios/RuddirPi.xcworkspace -scheme RuddirPi -configuration Release -sdk iphonesimulator \
	-destination "generic/platform=iOS Simulator" -derivedDataPath build -jobs "${JOBS:-4}" \
	ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= \
	-quiet build
