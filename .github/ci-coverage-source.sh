#!/usr/bin/env bash
# Coverage is merged from the shards' V8 maps. Keep the pinned Pro sources,
# locale inputs and coverage exclusions, without checking out large media.
set -euo pipefail
dir=src/plugins-pro
revision=$(git rev-parse "HEAD:$dir")
git submodule init -- "$dir"
url=$(git config --get "submodule.$dir.url")
git init -q "$dir"
git -C "$dir" config remote.origin.url "$url"
git -C "$dir" sparse-checkout set --no-cone '/*' '!*.obj' '!*.glb' '!*.jpg' '!*.png'
git -C "$dir" fetch -q --no-tags --depth 1 "$@" origin "$revision"
git -C "$dir" checkout -q --detach "$revision"
test "$(git -C "$dir" rev-parse HEAD)" = "$revision"
test -s "$dir/coverage-exclude.json"
echo "Coverage sources checked out at $revision"
