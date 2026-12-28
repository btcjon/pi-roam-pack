#!/bin/sh
# On a Mac: no signing, no simulator, no keychain.
cd "$(dirname "$0")" || exit 1
out=$(mktemp -d)
swiftc -parse-as-library -o "$out/test" other-device.swift ../ios/Shared/PiAlertContent.swift && "$out/test"
code=$?
rm -rf "$out"
exit $code
