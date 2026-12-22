#!/bin/bash
# Fetch only the reviewed guide files. Never execute upstream package scripts.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
revision=f86bda736bdb4cf7391e097b74adb0c2c8b700d0
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone -q --depth 1 --revision="$revision" https://github.com/GoogleChrome/modern-web-guidance.git "$tmp/upstream"
cmp "$here/LICENSE" "$tmp/upstream/LICENSE"
guides="$tmp/upstream/skills/modern-web-guidance/guides"
test -s "$guides/html/html.md"
if [[ -e "$here/guides" ]]; then
    diff -qr "$guides" "$here/guides"
else
    cp -R "$guides" "$here/"
fi
