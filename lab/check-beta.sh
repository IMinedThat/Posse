#!/bin/sh
# The browser scenarios share a controller port. Keep them sequential.
set -eu
cd "$(dirname "$0")/.."
npm run check-local
node lab/live.mjs --beta
node --import tsx lab/provider-matrix.mjs
node_modules/.bin/tsc -p mobile/expo
(
 cd mobile/expo
 # Expo's Xcode tooling loads plist through simple-plist using CommonJS.
 node <<'JS'
const assert = require("node:assert/strict");
const plist = require("simple-plist");
const config = { CFBundleDisplayName: "Posse & Co", CFBundleVersion: "1",
  UIBackgroundModes: ["fetch"], UIFileSharingEnabled: false };
assert.deepEqual(plist.parse(plist.stringify(config)), config);
assert.deepEqual(plist.parse(plist.bplistCreator(config)), config);
JS
 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 node_modules/.bin/expo export --platform all --output-dir ../../build/companion
)
node lab/inventory.mjs
