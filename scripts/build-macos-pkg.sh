#!/bin/sh
set -eu

bundle=$(cd "${1:-src-tauri/target/release/bundle}" && pwd)
app="$bundle/macos/LinkNest.app"
version=$(node -p 'require("./src-tauri/tauri.conf.json").version')
stage=$(mktemp -d "${TMPDIR:-/tmp}/linknest-pkg.XXXXXX")
trap 'rm -rf "$stage"' EXIT

mkdir -p "$stage/root/Applications" "$stage/root/usr/local/bin" "$bundle/pkg"
ditto "$app" "$stage/root/Applications/LinkNest.app"
install -m 0755 "$app/Contents/MacOS/linknest-cli" "$stage/root/usr/local/bin/linknest-cli"
pkgbuild --analyze --root "$stage/root" "$stage/components.plist"
/usr/libexec/PlistBuddy -c 'Set :0:BundleIsRelocatable false' "$stage/components.plist"
pkgbuild --root "$stage/root" --component-plist "$stage/components.plist" \
  --install-location / --identifier com.linknest.desktop.pkg --version "$version" \
  "$bundle/pkg/LinkNest_${version}_$(uname -m).pkg"
