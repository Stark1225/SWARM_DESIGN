#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)" != Darwin ]; then
  echo "Native computer driver requires macOS 14 or later." >&2
  exit 1
fi
mkdir -p .build
out=.build/rcu-driver
if [ -x "$out" ] && [ -z "$(find native scripts/build-native.sh -newer "$out" -print -quit)" ]; then exit 0; fi
tmp="$out.$$"
trap 'rm -f "$tmp"' EXIT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" \
  -swift-version 6 -warnings-as-errors native/*.swift -o "$tmp"
mv "$tmp" "$out"
