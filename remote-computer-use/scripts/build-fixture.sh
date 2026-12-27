#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app=.build/WindowTest.app/Contents
mkdir -p "$app/MacOS"
cp test/fixture/Info.plist "$app/Info.plist"
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" -swift-version 6 \
  -warnings-as-errors test/fixture/WindowTest.swift -o "$app/MacOS/WindowTest"
