# Builds the Linux packages inside WSL. Called by release.ps1: linux-build.sh <project folder> <version>
set -euo pipefail
SRC="$1"; VERSION="$2"
# A copy on the Linux disk: the Windows node_modules and target must not be reused, and signing keys stay behind.
rsync -a --delete --exclude node_modules --exclude target --exclude gen --exclude dist --exclude apk-pack --exclude '*.zip' --exclude '*.jks' --exclude keystore.properties --exclude '*.log' "$SRC/" /root/cadence/
cd /root/cadence
npm ci --no-audit --no-fund > /tmp/npm.log 2>&1 || { tail -5 /tmp/npm.log; exit 1; }
APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri -- build --bundles appimage,deb > /tmp/build.log 2>&1 || { tail -20 /tmp/build.log; exit 1; }
mkdir -p "$SRC/src-tauri/target/linux"
cp "src-tauri/target/release/bundle/appimage/Cadence_${VERSION}_amd64.AppImage" "src-tauri/target/release/bundle/deb/Cadence_${VERSION}_amd64.deb" "$SRC/src-tauri/target/linux/"
