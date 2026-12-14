#!/usr/bin/env bash
set -Eeuo pipefail
# Immutable upstream commit for Twemoji 14.0.2. SVGs are served locally.
root="${1:-public/emoji/twemoji}"
commit=7a3dad4a4da30497093dab22eafba135f02308e1
if [[ -f "$root/.source-commit" ]] && [[ "$(cat "$root/.source-commit")" == "$commit" ]] && [[ -s "$root/1f602.svg" && -s "$root/1f680.svg" ]]; then exit 0; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 --connect-timeout 15 --max-time 180 "https://codeload.github.com/twitter/twemoji/tar.gz/$commit" -o "$tmp/twemoji.tar.gz"
mkdir -p "$tmp/svg"
tar -xzf "$tmp/twemoji.tar.gz" --strip-components=3 -C "$tmp/svg" "twemoji-$commit/assets/svg"
test -s "$tmp/svg/1f602.svg"
test -s "$tmp/svg/1f680.svg"
test "$(find "$tmp/svg" -type f -name '*.svg' | wc -l)" -gt 3000
printf '%s\n' "$commit" > "$tmp/svg/.source-commit"
mkdir -p "$(dirname "$root")"
if [[ -e "$root" ]]; then mv "$root" "$tmp/old"; fi
mv "$tmp/svg" "$root"
