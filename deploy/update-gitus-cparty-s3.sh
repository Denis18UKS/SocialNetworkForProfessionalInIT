#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in node npm sudo curl flock rsync; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
for f in backend/admin-desktop.js backend/admin-cinema-library.js backend/socialbird-final-platform.js backend/cinema-stream.js backend/video-store.cjs backend/cinema-cloud.cjs src/pages/CinemaParty.tsx src/pages/CinemaTitle.tsx public/admin-console/index.html; do test -f "$f"; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-cparty-s3.lock
flock -n 9 || { echo "C-Party S3 update already running"; exit 1; }
run() { sudo -u "$APP_USER" "$@"; }
pm() { sudo -u "$APP_USER" -H env PM2_HOME="$PM2_DIR" node "$PM2_CLI" "$@"; }
echo "[preflight] Checking existing SocialBird PM2 daemon before modifying files"
if [[ ! -S "$PM2_DIR/rpc.sock" || ! -r "$PM2_DIR/pm2.pid" ]]; then echo "Existing PM2 daemon socket/PID not found in $PM2_DIR; no application files changed" >&2; exit 1; fi
pid=$(cat "$PM2_DIR/pm2.pid")
[[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null || { echo "Existing PM2 daemon is not running; no application files changed" >&2; exit 1; }
daemon_user=$(ps -p "$pid" -o user:64= | xargs)
[[ "$daemon_user" == "$APP_USER" ]] || { echo "Unexpected PM2 daemon owner: $daemon_user" >&2; exit 1; }
global_dir=$(sudo -u "$APP_USER" -H npm root -g 2>/dev/null || true)
root_pm2=$(command -v pm2 || true)
if [[ -n "$root_pm2" ]]; then root_pm2=$(readlink -f "$root_pm2" || true); fi
client=/var/lib/socialbird/.local/gitus-pm2-client
PM2_CLI=""
for candidate in "$client/node_modules/pm2/bin/pm2" "$global_dir/pm2/bin/pm2" /usr/local/lib/node_modules/pm2/bin/pm2 /usr/lib/node_modules/pm2/bin/pm2 /usr/share/nodejs/pm2/bin/pm2 "$root_pm2"; do
  [[ -n "$candidate" ]] && run test -r "$candidate" || continue
  PM2_CLI="$candidate"
  if pm describe socialbird-api >/dev/null 2>&1; then break; fi
  PM2_CLI=""
done
if [[ -z "$PM2_CLI" ]]; then
  daemon_title=$(ps -p "$pid" -o args=)
  if [[ "$daemon_title" =~ PM2[[:space:]]+v([0-9]+\.[0-9]+\.[0-9]+) ]]; then version="${BASH_REMATCH[1]}"; else echo "Cannot determine installed PM2 version; no application files changed" >&2; exit 1; fi
  echo "Installing private PM2 client $version for socialbird (existing daemon and global installation remain unchanged)"
  install -d -o "$APP_USER" -g "$APP_USER" -m 0750 "$client"
  sudo -u "$APP_USER" -H npm install --prefix "$client" --no-audit --no-fund --save-exact "pm2@$version"
  PM2_CLI="$client/node_modules/pm2/bin/pm2"
fi
pm describe socialbird-api >/dev/null || { echo "Cannot connect to existing socialbird-api; no application files changed" >&2; exit 1; }
echo "[preflight] PM2 client ready: $PM2_CLI"
echo "[1/6] Fetching C-Party S3 update"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-cparty-s3.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-cparty-s3.XXXXXXXX)
chmod 700 "$backup"
backend=(backend/admin-desktop.js backend/admin-cinema-library.js backend/socialbird-final-platform.js backend/cinema-stream.js backend/cparty-s3.cjs)
front=(src/pages/CinemaParty.tsx src/pages/CinemaTitle.tsx src/lib/cinema-upload.ts public/admin-console)
files=("${backend[@]}" "${front[@]}" deploy/cparty-storage-audit.cjs)
for f in "${files[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
activated=0; dist_moved=0; restarted=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && activated)); then for f in "${files[@]}"; do rm -rf -- "$APP/$f"; if [[ -e "$backup/$f" ]]; then mkdir -p "$APP/$(dirname "$f")"; cp -a "$backup/$f" "$APP/$f"; fi; done; if ((dist_moved)); then rm -rf "$APP/dist"; mv "$backup/dist" "$APP/dist"; fi; if ((restarted)); then pm restart socialbird-api; fi; echo "C-Party S3 update failed; restored $backup" >&2; fi; rm -rf -- "$stage"; exit "$rc"; }
trap cleanup EXIT
echo "[2/6] Preparing live-source patches; no media directories are copied"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude "/.update-*" --exclude "/.video-build.*" --exclude "/.apps-build.*" --exclude "/.livekit-*" "$APP/" "$stage/"
mkdir -p "$stage/backend" "$stage/deploy"
for f in backend/admin-desktop.js backend/admin-cinema-library.js backend/socialbird-final-platform.js backend/cinema-stream.js; do cp -a "$APP/$f" "$stage/$f"; done
ln -s "$APP/backend/video-store.cjs" "$stage/backend/video-store.cjs"
if [[ -d "$APP/backend/node_modules" ]]; then ln -s "$APP/backend/node_modules" "$stage/backend/node_modules"; fi
ln -s "$APP/node_modules" "$stage/node_modules"
sources=(backend/cparty-s3.cjs src/lib/cinema-upload.ts deploy/cparty-storage-audit.cjs deploy/apply-gitus-cparty-s3.mjs deploy/apply-gitus-cparty-admin.mjs admin-desktop/main.cjs admin-desktop/preload.cjs admin-desktop/renderer/app.js admin-desktop/renderer/export.js admin-desktop/renderer/launcher.js admin-desktop/renderer/select.js admin-desktop/renderer/guests.js admin-desktop/renderer/cinema.js admin-desktop/renderer/styles.css admin-desktop/renderer/cinema.css admin-desktop/renderer/index.html admin-desktop/renderer/cinema.html admin-desktop/web/browser-bridge.js deploy/apply-cinema-format-normalization-v1.mjs deploy/apply-cinema-existing-normalize-v1.mjs deploy/apply-cinema-desktop-format-v1.mjs deploy/build-gitus-admin-console.mjs)
for f in "${sources[@]}"; do mkdir -p "$stage/$(dirname "$f")"; run git show "$ref:$f" > "$stage/$f"; done
node - "$stage/backend/admin-desktop.js" <<'JS'
const fs=require("fs"),f=process.argv[2];let s=fs.readFileSync(f,"utf8");if(!s.includes("GITUS_ADMIN_SESSION_V2")){if(!s.includes("const ADMIN_SESSION_TTL = '30m';"))throw Error("Unknown admin session TTL");s=s.replace("const ADMIN_SESSION_TTL = '30m';","const ADMIN_SESSION_TTL = '12h'; // GITUS_ADMIN_SESSION_V2").replace("sessionMinutes: 30","sessionMinutes: 720").replace("expiresInSeconds: 30 * 60","expiresInSeconds: 12 * 60 * 60");fs.writeFileSync(f,s);}
JS
chown -R socialbird:socialbird "$stage"
chmod 755 "$stage"
run bash -c 'set -e; cd "$1"; node deploy/apply-gitus-cparty-s3.mjs; node deploy/apply-cinema-desktop-format-v1.mjs; node deploy/apply-gitus-cparty-admin.mjs; node deploy/build-gitus-admin-console.mjs' _ "$stage"
node - "$stage/public/admin-console/index.html" <<'JS'
const fs=require("fs"),f=process.argv[2],config=JSON.parse(fs.readFileSync("/etc/socialbird-video/config.json","utf8")),url=new URL(config.endpoint);if(url.protocol!=="https:")throw Error("S3 endpoint must use HTTPS");let html=fs.readFileSync(f,"utf8");const old="connect-src https://api.socialbird.ru;";if(!html.includes(old))throw Error("Admin CSP anchor missing");html=html.replace(old,"connect-src https://api.socialbird.ru "+url.origin+";");fs.writeFileSync(f,html);
JS
for f in "${backend[@]}"; do node --check "$stage/$f"; done
for f in "$stage"/public/admin-console/*.js; do node --check "$f"; done
node --check "$stage/deploy/cparty-storage-audit.cjs"
node --check "$stage/admin-desktop/main.cjs"
echo "[3/6] Checking existing S3 client and real multipart round trip (tiny isolated test object)"
run node - "$stage/backend/cparty-s3.cjs" <<'JS'
const nodeCrypto=require("node:crypto");
if(!globalThis.crypto)globalThis.crypto=nodeCrypto.webcrypto;
const s=require(process.argv[2]);(async()=>{s.assertStore();const key=s.PREFIX+"selftest-"+nodeCrypto.randomUUID();let id,completed=false;try{const created=await s.send("CreateMultipartUpload",{Key:key,ContentType:"application/octet-stream"});id=created.UploadId;const bytes=Buffer.from("SocialBird C-Party S3 preflight");const part=await s.send("UploadPart",{Key:key,UploadId:id,PartNumber:1,Body:bytes,ContentLength:bytes.length});const listed=await s.send("ListParts",{Key:key,UploadId:id});if(listed.Parts?.length!==1||Number(listed.Parts[0].Size)!==bytes.length)throw Error("S3 list parts mismatch");await s.send("CompleteMultipartUpload",{Key:key,UploadId:id,MultipartUpload:{Parts:[{PartNumber:1,ETag:part.ETag}]}});completed=true;const head=await s.send("HeadObject",{Key:key});if(Number(head.ContentLength)!==bytes.length)throw Error("S3 size mismatch");const result=await s.send("GetObject",{Key:key,Range:"bytes=0-4"});const chunks=[];for await(const chunk of result.Body)chunks.push(chunk);if(Buffer.concat(chunks).toString()!=="Socia")throw Error("S3 Range mismatch");console.log("S3 multipart + Range: OK; signed direct upload available:",s.directAvailable);}finally{if(completed)await s.send("DeleteObject",{Key:key});else if(id)await s.send("AbortMultipartUpload",{Key:key,UploadId:id});}})().catch(e=>{console.error("S3 preflight failed:",e.name,e.code||"",e.message);process.exit(1);});
JS
echo "[4/6] Building frontend in staging"
run bash -c 'cd "$1" && npm run build' _ "$stage"
test -s "$stage/dist/index.html"
test -s "$stage/dist/admin-console/browser-bridge.js"
grep -Fq GITUS_CPARTY_S3_V2 "$stage/dist/admin-console/browser-bridge.js"
grep -rlF "/cinema/cparty/uploads" "$stage/dist/assets" --include="*.js" >/dev/null
if [[ -d "$APP/dist/assets" ]]; then cp -an "$APP/dist/assets/." "$stage/dist/assets/"; fi
if [[ -d "$stage/dist/sounds/socialbird" ]]; then find "$stage/dist/sounds" -type d -exec chmod 755 {} +; find "$stage/dist/sounds/socialbird" -type f -name "*.wav" -exec chmod 644 {} +; fi
chmod 755 "$stage/dist"
echo "[5/6] Activating C-Party backend and checking auth"
activated=1
for f in "${files[@]}"; do if [[ -d "$stage/$f" ]]; then rm -rf "$APP/$f"; cp -a "$stage/$f" "$APP/$f"; else install -m 644 -o socialbird -g socialbird "$stage/$f" "$APP/$f"; fi; done
restarted=1; pm restart socialbird-api
healthy=0; for attempt in {1..30}; do if curl -fsS --max-time 3 http://127.0.0.1:5000/native-push/status >/dev/null 2>&1; then healthy=1; break; fi; sleep 1; done; [[ "$healthy" == 1 ]]
for route in /cinema/cparty/uploads /admin/desktop/cinema/uploads; do code=$(curl -sS --max-time 10 -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json" -d "{}" "http://127.0.0.1:5000$route"); [[ "$code" == 401 || "$code" == 403 ]] || { echo "$route returned $code" >&2; exit 1; }; done
mv "$APP/dist" "$backup/dist"; dist_moved=1; mv "$stage/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
echo "[6/6] Read-only media inventory (not deleting duplicates)"
echo "GITUS_CPARTY_S3_OK: $ref"
echo "Backup: $backup"
if node "$APP/deploy/cparty-storage-audit.cjs"; then echo "CPARTY_STORAGE_AUDIT_OK"; else echo "WARNING: audit failed; run separately. No media was deleted."; fi
echo "For existing referenced local movies, run the migration separately after reviewing the inventory."
