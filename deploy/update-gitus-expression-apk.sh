#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
USER_NAME=socialbird
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in sudo git node npm rsync curl sha256sum flock unzip; do command -v "$c" >/dev/null; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-livekit-push.lock
flock -n 9 || { echo "Another update is running"; exit 1; }
run(){ sudo -u "$USER_NAME" "$@"; }
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-expression.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-expression.XXXXXXXX)
artifact=$(mktemp -d)
files=(src/components/ChatExpressionPicker.tsx src/components/StickerBubble.tsx src/lib/stickers.ts src/pages/AndroidApp.tsx)
activated=0
cleanup(){
 local rc=$?; trap - EXIT; set +e
 if ((rc!=0 && activated));then
  for f in "${files[@]}";do cp -a "$backup/$f" "$APP/$f";done
  if [[ -d "$backup/dist" ]];then rm -rf "$APP/dist";mv "$backup/dist" "$APP/dist";fi
  if [[ -e "$backup/test-apk" ]];then cp -a "$backup/test-apk" "$APP/public/downloads/SocialBIRD-Android-LiveKit-TEST.apk";else rm -f "$APP/public/downloads/SocialBIRD-Android-LiveKit-TEST.apk";fi
  echo "Rolled back: $backup" >&2
 fi
 rm -rf "$stage" "$artifact"; exit "$rc"
}
trap cleanup EXIT
echo "[1/4] Retrieve verified TEST artifact, not stable release"
if [[ $# -eq 1 ]]; then
 unzip -j "$1" 'SocialBIRD-Android-LiveKit-TEST.apk' 'SHA256SUMS.txt' 'INSTALL.txt' -d "$artifact"
else
 # Public, separate prerelease of the exact verified GitHub Actions artifact.
 base=https://github.com/Denis18UKS/SocialNetworkForProfessionalInIT/releases/download/android-livekit-test-49385107894
 for asset in SocialBIRD-Android-LiveKit-TEST.apk SHA256SUMS.txt INSTALL.txt; do
  curl -fL --retry 3 --connect-timeout 15 --max-time 180 "$base/$asset" -o "$artifact/$asset"
 done
fi
apk=SocialBIRD-Android-LiveKit-TEST.apk
test -s "$artifact/$apk"
grep -Fq 'TEST APK ONLY' "$artifact/INSTALL.txt"
(cd "$artifact";grep -E '^[0-9a-f]{64}  SocialBIRD-Android-LiveKit-TEST\.apk$' SHA256SUMS.txt | sha256sum -c -)
unzip -tq "$artifact/$apk" >/dev/null
echo "[2/4] Build existing live sources in isolation"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ "$APP/" "$stage/"
ln -s "$APP/node_modules" "$stage/node_modules"
for f in "${files[@]}";do
 test -f "$APP/$f"
 mkdir -p "$backup/$(dirname "$f")" "$stage/$(dirname "$f")"
 cp -a "$APP/$f" "$backup/$f"
 run git show "$ref:$f" > "$stage/$f"
done
for name in bug code coffee hello love rocket sleep wow;do
 f="public/stickers/socialbird/bird-$name.svg"
 mkdir -p "$stage/$(dirname "$f")"
 run git show "$ref:$f" > "$stage/$f"
done
mkdir -p "$stage/public/downloads"
install -m 644 "$artifact/$apk" "$stage/public/downloads/$apk"
chown -R "$USER_NAME:$USER_NAME" "$stage";chmod 755 "$stage"
run bash -c 'set -e;cd "$1";npm run build' _ "$stage"
test -s "$stage/dist/index.html"
cmp "$artifact/$apk" "$stage/dist/downloads/$apk"
for name in bug code coffee hello love rocket sleep wow;do test -s "$stage/dist/stickers/socialbird/bird-$name.svg";done
grep -rlF 'GITUS_LIVEKIT_TEST_APK' "$stage/src" >/dev/null
grep -rlF '/downloads/SocialBIRD-Android-LiveKit-TEST.apk' "$stage/dist/assets" --include='*.js' >/dev/null
if [[ -d "$APP/dist/assets" ]];then cp -an "$APP/dist/assets/." "$stage/dist/assets/";fi
echo "[3/4] Activate frontend only; no API restart or database changes"
if [[ -f "$APP/public/downloads/$apk" ]];then cp -a "$APP/public/downloads/$apk" "$backup/test-apk";fi
activated=1
for f in "${files[@]}";do install -m 644 -o "$USER_NAME" -g "$USER_NAME" "$stage/$f" "$APP/$f";done
install -d -o "$USER_NAME" -g "$USER_NAME" -m 755 "$APP/public/downloads" "$APP/public/stickers/socialbird"
install -m 644 -o "$USER_NAME" -g "$USER_NAME" "$artifact/$apk" "$APP/public/downloads/$apk"
for name in bug code coffee hello love rocket sleep wow;do
 f="public/stickers/socialbird/bird-$name.svg"
 if [[ ! -e "$APP/$f" ]];then install -m 644 -o "$USER_NAME" -g "$USER_NAME" "$stage/$f" "$APP/$f";fi
done
mv "$APP/dist" "$backup/dist"
mv "$stage/dist" "$APP/dist"
echo "[4/4] Verify live downloads and stickers"
curl -fsS --max-time 30 --resolve socialbird.ru:443:127.0.0.1 "https://socialbird.ru/downloads/$apk" -o "$artifact/served.apk"
cmp "$artifact/$apk" "$artifact/served.apk"
curl -fsS --max-time 15 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/stickers/socialbird/bird-code.svg -o "$artifact/served.svg"
cmp "$APP/dist/stickers/socialbird/bird-code.svg" "$artifact/served.svg"
curl -fsS --max-time 15 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/android-app >/dev/null
echo "GITUS_EXPRESSION_APK_OK: $ref"
echo "Backup: $backup"
echo "Test APK: https://socialbird.ru/downloads/$apk"
