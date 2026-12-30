#!/bin/bash
# The signing runner never restores a dependency cache. Verify archives before extraction.
set -euo pipefail
test "$(uname -sm)" = "Darwin arm64"
cd "$RUNNER_TEMP"

fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --location --silent --show-error --retry 3 --output "$1" "$2"
  echo "$3  $1" | shasum -a 256 -c -
}

fetch node.tar.gz https://nodejs.org/dist/v24.23.0/node-v24.23.0-darwin-arm64.tar.gz \
  fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6
fetch electron.zip https://github.com/electron/electron/releases/download/v44.11.5/electron-v44.11.5-darwin-arm64.zip \
  0bed9868a3074ec80af72d15c022a17e74aec52bd7057d207f33d48a6bf0f43b
fetch rcodesign.tar.gz https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/apple-codesign-0.29.0-macos-universal.tar.gz \
  d98372d5524226ccf9dc0eda03d4e4f5826182dabb2fc3f2bd303ed9113a748d

tar -xzf node.tar.gz
tar -xzf rcodesign.tar.gz
bin="$RUNNER_TEMP/node-v24.23.0-darwin-arm64/bin"
export PATH="$bin:$PATH"
corepack enable pnpm
corepack install --global pnpm@11.28.5
test "$(pnpm --version)" = 11.28.5
echo "$bin" >> "$GITHUB_PATH"
{
  echo "OA_ELECTRON_ZIP=$RUNNER_TEMP/electron.zip"
  echo "OA_RCODESIGN=$RUNNER_TEMP/apple-codesign-0.29.0-macos-universal/rcodesign"
} >> "$GITHUB_ENV"
