#!/bin/sh
# Every test of the server part, under a memory cap. Needs `node_modules` beside this file (see README.md).
cd "$(dirname "$0")/ruddir-phone" || exit 1
exec systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 timeout -k 5 "${LIMIT:-280}" \
	node --import @earendil-works/pi-roam/v1/testing/register --test --test-force-exit ${@:-test/*.test.ts}
