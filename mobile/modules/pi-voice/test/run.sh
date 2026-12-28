#!/bin/sh
# On a Mac: no signing, no simulator, no microphone.
cd "$(dirname "$0")" || exit 1
out=$(mktemp -d)
swiftc -parse-as-library -o "$out/test" words.swift ../ios/PiWords.swift && "$out/test"
code=$?
rm -rf "$out"
exit $code
