#!/usr/bin/env bash
# Builds the installable downloads for WLED Panel:
#   Windows installer (.exe), Mac apps (.zip, Apple Silicon and Intel), Linux bundles (.tar.gz, x64 and arm64 / Raspberry Pi).
# Needs: node + npm, makensis (NSIS), python3 with Pillow, zip, tar, curl.
# usage: packaging/build.sh [outdir]      (Node version: NODE_VERSION, default below)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$(cd "$HERE/.." && pwd)"
OUT="${1:-$SRC/../releases}"
NODE_VERSION="${NODE_VERSION:-v26.14.0}"
VERSION="$(node -p "require('$SRC/package.json').version")"
VERSION4="$(echo "$VERSION" | sed -E 's/[^0-9.].*//').0"
WORK="$(mktemp -d)"
CACHE="${NODE_CACHE:-$HOME/.cache/wled-panel-node}"
mkdir -p "$OUT" "$CACHE"
echo "Building WLED Panel $VERSION with Node $NODE_VERSION in $WORK"

fetch() { # download a Node release file and check it against the official checksums
  local f="$1"
  [ -f "$CACHE/SHASUMS256-$NODE_VERSION.txt" ] || curl -sSfL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$CACHE/SHASUMS256-$NODE_VERSION.txt"
  [ -f "$CACHE/$f" ] || curl -sSfL "https://nodejs.org/dist/$NODE_VERSION/$f" -o "$CACHE/$f"
  (cd "$CACHE" && grep " $f\$" "SHASUMS256-$NODE_VERSION.txt" | sha256sum -c - >/dev/null) || { echo "Checksum failed for $f"; exit 1; }
}

# 1. The app itself (same for every platform: bonjour-service is plain JavaScript)
APP="$WORK/app"
mkdir -p "$APP"
cp -r "$SRC/server.js" "$SRC/package.json" "$SRC/package-lock.json" "$SRC/lib" "$SRC/public" "$SRC/media" "$SRC/README.md" "$APP/"
mkdir -p "$APP/packaging" && cp "$HERE/launcher.js" "$APP/packaging/"
(cd "$APP" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
python3 "$HERE/make-icons.py" "$WORK"

# 2. Windows installer
fetch "node-$NODE_VERSION-win-x64.zip"
W="$WORK/win"; mkdir -p "$W"
unzip -q -o "$CACHE/node-$NODE_VERSION-win-x64.zip" "node-$NODE_VERSION-win-x64/node.exe" "node-$NODE_VERSION-win-x64/LICENSE" -d "$WORK/nodewin"
cp "$WORK/nodewin/node-$NODE_VERSION-win-x64/node.exe" "$W/"
cp "$WORK/nodewin/node-$NODE_VERSION-win-x64/LICENSE" "$W/LICENSE-node.txt"
cp -r "$APP" "$W/app"
cp "$WORK/icon.ico" "$W/icon.ico"
makensis -V2 -DOUTFILE="$W/WLED Panel.exe" -DICON="$WORK/icon.ico" -DVERSION="$VERSION" -DVERSION4="$VERSION4" "$HERE/windows/launcher.nsi"
SIZEKB=$(du -sk "$W" | cut -f1)
makensis -V2 -DOUTFILE="$OUT/WLED-Panel-Setup-$VERSION.exe" -DICON="$WORK/icon.ico" -DVERSION="$VERSION" -DVERSION4="$VERSION4" -DSTAGE="$W" -DSIZEKB="$SIZEKB" "$HERE/windows/installer.nsi"

# 3. Mac apps (one per processor type)
for arch in arm64 x64; do
  fetch "node-$NODE_VERSION-darwin-$arch.tar.gz"
  M="$WORK/mac-$arch"; A="$M/WLED Panel.app/Contents"
  mkdir -p "$A/MacOS" "$A/Resources"
  tar -xzf "$CACHE/node-$NODE_VERSION-darwin-$arch.tar.gz" -C "$M" "node-$NODE_VERSION-darwin-$arch/bin/node" "node-$NODE_VERSION-darwin-$arch/LICENSE"
  mv "$M/node-$NODE_VERSION-darwin-$arch/bin/node" "$A/Resources/node"
  mv "$M/node-$NODE_VERSION-darwin-$arch/LICENSE" "$A/Resources/LICENSE-node.txt"
  rm -rf "$M/node-$NODE_VERSION-darwin-$arch"
  cp -r "$APP" "$A/Resources/app"
  cp "$WORK/icon.icns" "$A/Resources/icon.icns"
  sed "s/@VERSION@/$VERSION/g" "$HERE/mac/Info.plist" > "$A/Info.plist"
  cp "$HERE/mac/start" "$A/MacOS/WLED Panel"
  chmod +x "$A/MacOS/WLED Panel" "$A/Resources/node"
  cp "$HERE/mac/READ ME FIRST.txt" "$M/"
  rm -f "$OUT/WLED-Panel-$VERSION-mac-$arch.zip"
  (cd "$M" && zip -qry "$OUT/WLED-Panel-$VERSION-mac-$([ $arch = arm64 ] && echo apple-silicon || echo intel).zip" "WLED Panel.app" "READ ME FIRST.txt")
done

# 4. Linux bundles (x64 PCs and arm64 for Raspberry Pi 4/5 with 64-bit Raspberry Pi OS)
for arch in x64 arm64; do
  fetch "node-$NODE_VERSION-linux-$arch.tar.xz"
  N="wled-panel-$VERSION-linux-$arch"; L="$WORK/$N"
  mkdir -p "$L"
  tar -xJf "$CACHE/node-$NODE_VERSION-linux-$arch.tar.xz" -C "$WORK" "node-$NODE_VERSION-linux-$arch/bin/node" "node-$NODE_VERSION-linux-$arch/LICENSE"
  mv "$WORK/node-$NODE_VERSION-linux-$arch/bin/node" "$L/node"
  mv "$WORK/node-$NODE_VERSION-linux-$arch/LICENSE" "$L/LICENSE-node.txt"
  cp -r "$APP" "$L/app"
  cp "$WORK/icon.png" "$L/icon.png"
  cp "$HERE/linux/wled-panel" "$HERE/linux/install.sh" "$HERE/linux/uninstall.sh" "$HERE/linux/README.txt" "$L/"
  chmod +x "$L/node" "$L/wled-panel" "$L/install.sh" "$L/uninstall.sh"
  tar -czf "$OUT/$N.tar.gz" -C "$WORK" "$N"
done

(cd "$OUT" && sha256sum WLED-Panel-Setup-$VERSION.exe WLED-Panel-$VERSION-mac-*.zip wled-panel-$VERSION-linux-*.tar.gz > SHA256SUMS-$VERSION.txt)
rm -rf "$WORK"
echo "Done:"; ls -la "$OUT"
