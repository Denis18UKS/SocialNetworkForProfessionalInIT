#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in python3 node npm rsync sudo curl flock mysql systemctl; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
exec 9>/run/lock/socialbird-sound-size.lock
flock -n 9 || { echo "Another sound size update is running"; exit 1; }
packet=$(mysql --protocol=socket -Nse "SELECT @@GLOBAL.max_allowed_packet")
[[ "$packet" =~ ^[0-9]+$ && "$packet" -ge 8388608 ]] || { echo "MySQL max_allowed_packet must be at least 8 MiB; current: $packet"; exit 1; }
FILES=(src/components/SoundSettings.tsx backend/sound-settings.cjs backend/server.production.js)
for f in "${FILES[@]}"; do test -f "$f"; done
test -d dist; test -d node_modules
STAGE=$(mktemp -d /opt/socialbird/.update-sound-size.XXXXXXXX)
BACKUP=$(mktemp -d /root/socialbird-sound-size-backup.XXXXXXXX)
ACTIVATED=0; DIST_MOVED=0; RESTARTED=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && ACTIVATED)); then for f in "${FILES[@]}"; do cp -a "$BACKUP/$f" "$APP/$f"; done; if ((DIST_MOVED)); then rm -rf -- "$APP/dist"; mv "$BACKUP/dist" "$APP/dist"; fi; if ((RESTARTED)); then systemctl restart pm2-socialbird; fi; echo "Rolled back: $BACKUP" >&2; fi; rm -rf -- "$STAGE"; exit "$rc"; }
trap cleanup EXIT
echo "[1/5] Backing up and staging source files"
for f in "${FILES[@]}"; do mkdir -p "$BACKUP/$(dirname "$f")"; cp -a "$f" "$BACKUP/$f"; done
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude "/.update-*" --exclude "/.video-build.*" --exclude "/.apps-build.*" --exclude "/.livekit-*" "$APP/" "$STAGE/"
mkdir -p "$STAGE/backend"; for f in backend/sound-settings.cjs backend/server.production.js; do cp -a "$APP/$f" "$STAGE/$f"; done
ln -s "$APP/node_modules" "$STAGE/node_modules"
echo "[2/5] Updating sound upload limit and testing validation"
python3 - "$STAGE" <<'PY'
from pathlib import Path
import sys,re
root=Path(sys.argv[1])
p=root/'src/components/SoundSettings.tsx'
s=p.read_text()
if 'SOCIALBIRD_SOUND_SIZE_V1' not in s:
    s,n=re.subn(r'512\s*\*\s*1024', '5*1024*1024',s)
    if n<1 or '512 КиБ' not in s: raise RuntimeError('Unexpected sound upload UI; no changes deployed')
    s='// SOCIALBIRD_SOUND_SIZE_V1\n'+s.replace('512 КиБ','5 МиБ')
    p.write_text(s)
p=root/'backend/sound-settings.cjs'
s=p.read_text()
if 'SOCIALBIRD_SOUND_SIZE_V1' not in s:
    s,n=re.subn(r'const MAX\s*=\s*512\s*\*\s*1024\s*;', 'const MAX=5*1024*1024; // SOCIALBIRD_SOUND_SIZE_V1',s,count=1)
    if n!=1: raise RuntimeError('Unexpected server sound limit')
    s=s.replace('512 КиБ','5 МиБ')
    # Bound metadata before JSON storage even for large input.
    p.write_text(s)
p=root/'backend/server.production.js'
s=p.read_text()
if 'SOCIALBIRD_SOUND_SIZE_V1' not in s:
    old="app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '2mb' }));"
    if s.count(old)!=1 or 'const verifyToken =' not in s: raise RuntimeError('Unexpected JSON parser or authentication; no changes deployed')
    new="""// SOCIALBIRD_SOUND_SIZE_V1: larger JSON bodies are allowed only on authenticated sound uploads.
const soundUploadJson = express.json({ limit: '8mb' });
const regularJson = express.json({ limit: process.env.JSON_BODY_LIMIT || '2mb' });
app.use((req,res,next)=>{
    if(req.method!=='PUT'||!/^\\/notification-sounds\\/(personal|group|general|incoming|outgoing)\\/?$/i.test(req.path))return regularJson(req,res,next);
    return verifyToken(req,res,()=>{
        if(req.user?.scope==='admin-desktop')return res.sendStatus(403);
        return soundUploadJson(req,res,next);
    });
});"""
    s=s.replace(old,new,1);p.write_text(s)
print('Frontend 5 MiB, API 5 MiB, authenticated sound JSON 8 MiB; ordinary JSON unchanged.')

PY
node --check "$STAGE/backend/server.production.js"
node --check "$STAGE/backend/sound-settings.cjs"
node - "$STAGE/backend/sound-settings.cjs" <<'JS'
const assert=require('node:assert/strict');
const {validate}=require(process.argv[2]);
const max=5*1024*1024;
function tone(bytes){const b=Buffer.alloc(bytes);b.write('RIFF',0);b.write('WAVE',8);return {enabled:true,volume:.65,tone:'custom',custom:{name:'test.wav',mime:'audio/wav',data:b.toString('base64')}};}
for(const c of ['personal','group','general','incoming','outgoing']){
 assert.equal(validate(c,tone(max)).custom.mime,'audio/wav');
 assert.throws(()=>validate(c,tone(max+1)));
}
assert.equal(validate('personal',tone(128)).custom.name,'test.wav');
assert.equal(validate('personal',{enabled:true,volume:.65,tone:'bird',custom:null}).tone,'bird');
const bad=tone(128);bad.custom.mime='audio/ogg';assert.throws(()=>validate('personal',bad));
console.log('5 categories: 5 MiB accepted; oversized and wrong-format data rejected.');

JS
chown -R socialbird:socialbird "$STAGE"
chmod 755 "$STAGE"
echo "[3/5] Building frontend in staging"
sudo -H -u socialbird bash -c 'cd "$1" && npm run build' _ "$STAGE"
test -s "$STAGE/dist/index.html"
if [[ -d "$APP/dist/assets" ]]; then mkdir -p "$STAGE/dist/assets"; cp -an "$APP/dist/assets/." "$STAGE/dist/assets/"; fi
if [[ -d "$STAGE/dist/sounds/socialbird" ]]; then find "$STAGE/dist/sounds" -type d -exec chmod 755 {} +; find "$STAGE/dist/sounds/socialbird" -type f -name "*.wav" -exec chmod 644 {} +; fi
echo "[4/5] Checking active calls before API restart"
node <<'JS'
const fs=require('node:fs');const {createRequire}=require('node:module');const cfg=JSON.parse(fs.readFileSync('/etc/socialbird-livekit/credentials.json','utf8'));const {RoomServiceClient}=createRequire('/opt/socialbird-livekit/sdk/package.json')('livekit-server-sdk');
(async()=>{const rooms=(await new RoomServiceClient(cfg.internalUrl,cfg.key,cfg.secret).listRooms()).filter(r=>r.name.startsWith('sb-'));if(rooms.length)throw Error('LiveKit has ongoing rooms. Run update after calls end.');console.log('LiveKit rooms: clear');})().catch(e=>{console.error(e.message);process.exit(1);});

JS
ACTIVATED=1
for f in "${FILES[@]}"; do install -m 644 -o socialbird -g socialbird "$STAGE/$f" "$APP/$f"; done
RESTARTED=1; systemctl restart pm2-socialbird
READY=0; for i in $(seq 1 30); do if curl -fsS --max-time 3 http://127.0.0.1:5000/livekit/status | grep -q '"engine":"livekit"'; then READY=1; break; fi; sleep 2; done; [[ "$READY" == 1 ]]
echo "[5/5] Checking access and activating build"
for method in GET PUT; do route=/notification-sounds; [[ "$method" == GET ]] || route+=/personal; code=$(curl -sS --max-time 10 -o /dev/null -w "%{http_code}" -X "$method" "http://127.0.0.1:5000$route"); [[ "$code" == 401 || "$code" == 403 ]] || { echo "Unexpected unauthenticated response: $code"; exit 1; }; done
mv "$APP/dist" "$BACKUP/dist"; DIST_MOVED=1; mv "$STAGE/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 "https://socialbird.ru/sounds/socialbird/personal-bird.wav?v=3" -o "$STAGE/check.wav"
cmp -s "$STAGE/check.wav" "$APP/dist/sounds/socialbird/personal-bird.wav"
echo "GITUS_SOUND_SIZE_OK: 5 MiB per category"
echo "Backup: $BACKUP"
echo "Existing sound settings, database rows, S3 and LiveKit configuration unchanged."
