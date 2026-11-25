#!/usr/bin/env bash
# Fetch the official Cubism SDK for Web and lay out what the demo needs.
# Nothing here is committed: the SDK is under Live2D's own licenses and the
# sample model under the Free Material License. See public/models/SOURCE.md.
#
#   vendor/live2d/Framework/src     Framework source (bundled by Vite via @framework)
#   vendor/live2d/Framework/types   declarations generated from it (for tsc)
#   vendor/live2d/Core/*.d.ts       Core typings (global Live2DCubismCore)
#   public/live2d/                  Core runtime and the WebGL shaders, served as files
#   public/models/hiyori/           the Hiyori sample model
#
# --check only verifies the layout and exits non-zero with a hint if it is missing.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
version="5-r.5"
sha256="67064a7fb1812cf502f5c4a03bfe12cc638c75a621bb4acf06bb28763df06ba0"
url="https://cubism.live2d.com/sdk-web/bin/CubismSdkForWeb-${version}.zip"
stamp="$root/vendor/live2d/VERSION"

if [[ "${1:-}" == "--check" ]]; then
  if [[ "$(cat "$stamp" 2>/dev/null)" == "$version" ]]; then exit 0; fi
  echo "Cubism SDK for Web $version is missing. Run: pnpm download:live2d" >&2
  exit 1
fi
if [[ "$(cat "$stamp" 2>/dev/null)" == "$version" ]]; then
  echo "already present: Cubism SDK for Web $version"
  exit 0
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
echo "downloading $url"
curl -fsSL --retry 3 --retry-delay 2 -o "$work/sdk.zip" "$url"
echo "$sha256  $work/sdk.zip" | sha256sum -c -
unzip -q "$work/sdk.zip" -d "$work/x"
sdk="$work/x/CubismSdkForWeb-$version"

rm -rf "$root/vendor/live2d" "$root/public/live2d" "$root/public/models/hiyori"
mkdir -p "$root/vendor/live2d/Framework" "$root/vendor/live2d/Core" "$root/public/live2d" "$root/public/models"
cp -R "$sdk/Framework/src" "$root/vendor/live2d/Framework/src"
cp "$sdk/Framework/tsconfig.json" "$sdk/Framework/LICENSE.md" "$root/vendor/live2d/Framework/"
cp "$sdk/Core/live2dcubismcore.d.ts" "$sdk/Core/LICENSE.md" "$root/vendor/live2d/Core/"
cp "$sdk/Core/live2dcubismcore.min.js" "$root/public/live2d/"
cp -R "$sdk/Framework/Shaders/WebGL" "$root/public/live2d/shaders"
cp -R "$sdk/Samples/Resources/Hiyori" "$root/public/models/hiyori"

# Declarations only; nothing from the SDK is executed here.
"$root/node_modules/.bin/tsc" -p "$root/vendor/live2d/Framework/tsconfig.json" \
  --declaration --emitDeclarationOnly --declarationMap false --sourceMap false \
  --outDir "$root/vendor/live2d/Framework/types"

echo "$version" > "$stamp"
echo "wrote vendor/live2d, public/live2d and public/models/hiyori (Cubism SDK for Web $version)"
