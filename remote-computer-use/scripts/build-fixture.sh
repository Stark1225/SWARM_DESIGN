#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app=.build/WindowTest.app/Contents
mkdir -p "$app/MacOS"
out="$app/MacOS/WindowTest"
if [ -x "$out" ] && [ -f "$app/Info.plist" ] && [ -z "$(find test/fixture scripts/build-fixture.sh -newer "$out" -print -quit)" ]; then exit 0; fi
cp test/fixture/Info.plist "$app/Info.plist"
tmp="$out.$"
trap 'rm -f "$tmp"' EXIT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" -swift-version 6 \
  -warnings-as-errors test/fixture/WindowTest.swift -o "$tmp"
mv "$tmp" "$out"
