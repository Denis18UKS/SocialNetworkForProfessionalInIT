#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
for c in python3 node npm rsync sudo curl flock; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
cd "$APP"
test -f src/lib/notification-sounds.ts
test -f public/sw.js
test -d node_modules
exec 9>/run/lock/socialbird-sound-repair.lock
flock -n 9 || { echo "Sound repair already running"; exit 1; }
STAGE=$(mktemp -d /opt/socialbird/.update-sounds.XXXXXXXX)
BACKUP=$(mktemp -d /opt/socialbird/sound-repair-backup.XXXXXXXX)
ACTIVATED=0; DIST_MOVED=0
FILES=(src/lib/notification-sounds.ts public/sw.js public/sounds/socialbird)
for f in "${FILES[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$BACKUP/$(dirname "$f")"; cp -a "$f" "$BACKUP/$f"; fi; done
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && ACTIVATED)); then for f in "${FILES[@]}"; do rm -rf -- "$APP/$f"; if [[ -e "$BACKUP/$f" ]]; then mkdir -p "$APP/$(dirname "$f")"; cp -a "$BACKUP/$f" "$APP/$f"; fi; done; if ((DIST_MOVED)); then rm -rf -- "$APP/dist"; mv "$BACKUP/dist" "$APP/dist"; fi; echo "Rolled back: $BACKUP" >&2; fi; rm -rf -- "$STAGE"; exit "$rc"; }
trap cleanup EXIT
echo "[1/4] Inspect current HTTP sound response"
curl -sS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 -o /dev/null -w "Before: HTTP %{http_code}; MIME %{content_type}\n" https://socialbird.ru/sounds/socialbird/personal-soft.wav || true
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude "/.update-*" --exclude "/.video-build.*" --exclude "/.apps-build.*" --exclude "/.livekit-*" "$APP/" "$STAGE/"
ln -s "$APP/node_modules" "$STAGE/node_modules"
echo "[2/4] Regenerating all 15 original WAV presets and fixing source permissions"
python3 - "$STAGE" <<'PY'
import sys, math, wave, struct, re, os
from pathlib import Path
root=Path(sys.argv[1])
sounds=root/'public/sounds/socialbird'
sounds.mkdir(parents=True,exist_ok=True)
for p in (root/'public',root/'public/sounds',sounds):
    p.chmod(0o755)
for i,c in enumerate(['personal','group','general','incoming','outgoing']):
    for j,t in enumerate(['bird','soft','digital']):
        duration=2.4 if i>=3 else .65
        notes=[(0,.12,660+55*i),(.14,.18,880+55*i)] if i<3 else [(0,.25,440+55*i),(.30,.25,660+55*i),(.75,.22,440+55*i)]
        rate=22050;frames=[]
        for n in range(round(duration*rate)):
            x=n/rate;v=0
            for start,length,f in notes:
                q=x-start
                if 0<=q<length:
                    freq=f*(.78 if j==1 else 1.16 if j==2 else 1)
                    env=min(q/.018,1,(length-q)/.05)
                    v+=.28*max(0,env)*(math.sin(2*math.pi*freq*q)+(.15*math.sin(4*math.pi*freq*q) if j==2 else 0))
            frames.append(struct.pack('<h',int(max(-1,min(1,v))*32767)))
        file=sounds/f'{c}-{t}.wav'
        with wave.open(str(file),'wb') as w:
            w.setparams((1,2,rate,0,'NONE','not compressed'));w.writeframes(b''.join(frames))
        file.chmod(0o644)
        with wave.open(str(file),'rb') as w:
            assert w.getnchannels()==1 and w.getsampwidth()==2 and w.getframerate()==22050 and w.getnframes()==round(duration*rate)
p=root/'src/lib/notification-sounds.ts'
s=p.read_text()
if 'SOCIALBIRD_SOUND_REPAIR_V3' not in s:
    anchor='function refreshRing(){'
    if anchor not in s: raise RuntimeError('Unexpected sound engine version; no changes deployed')
    helper="""// SOCIALBIRD_SOUND_REPAIR_V3
// Web Locks are preferred. Browsers without them still play in the visible tab.
function withSoundLock(name:string,fn:(acquired:boolean)=>Promise<void>):Promise<void>{
 if(navigator.locks)return navigator.locks.request(name,{ifAvailable:true},lock=>fn(Boolean(lock)));
 if(document.visibilityState!=='visible')return fn(false);
 return fn(true);
}
"""
    old='navigator.locks.request('
    # Rewrite only the two known call sites, not the helper itself.
    if s.count(old)!=2: raise RuntimeError('Unexpected sound lock integration; no changes deployed')
    s=s.replace("if(!navigator.locks){return;} // Older browsers without Web Locks do not safely coordinate multiple tabs.",'')
    s=s.replace('if(!navigator.locks)return;','')
    s=s.replace("navigator.locks.request(","withSoundLock(").replace(",{ifAvailable:true},async lock=>",",async lock=>")
    if s.count('withSoundLock(')!=2 or '{ifAvailable:true},async lock=>' in s: raise RuntimeError('Sound lock patch mismatch')
    s=s.replace(anchor,helper+anchor,1)
    old=".wav"
    # Cache bust only the built-in asset URL; leave custom data URLs untouched.
    s,n=re.subn(r'(/sounds/socialbird/[^\n]*?\.wav)(?=\x60)',r'\1?v=3',s,count=1)
    if n!=1: raise RuntimeError('Built-in WAV URL not recognized; no changes deployed')
    p.write_text(s)
    sw=root/'public/sw.js'
    old=sw.read_text()
    new,n=re.subn(r"(const OFFLINE_VERSION = ')[^']+(')",r"\1socialbird-offline-sounds-v3\2",old,count=1)
    if n: sw.write_text(new)
print('15 WAV presets verified, sound engine patch prepared')

PY
chown -R socialbird:socialbird "$STAGE"
chmod 755 "$STAGE"
echo "[3/4] Building frontend in staging"
sudo -H -u socialbird bash -c 'cd "$1" && npm run build' _ "$STAGE"
test -s "$STAGE/dist/index.html"
if [[ -d "$APP/dist/assets" ]]; then mkdir -p "$STAGE/dist/assets"; cp -an "$APP/dist/assets/." "$STAGE/dist/assets/"; fi
find "$STAGE/dist/sounds/socialbird" -type f -name "*.wav" -exec chmod 644 {} +
chmod 755 "$STAGE/dist" "$STAGE/dist/sounds" "$STAGE/dist/sounds/socialbird"
for f in "$STAGE"/public/sounds/socialbird/*.wav; do cmp -s "$f" "$STAGE/dist/sounds/socialbird/$(basename "$f")"; done
echo "[4/4] Activating and verifying all sound URLs"
ACTIVATED=1
install -m 644 -o socialbird -g socialbird "$STAGE/src/lib/notification-sounds.ts" "$APP/src/lib/notification-sounds.ts"
install -m 644 -o socialbird -g socialbird "$STAGE/public/sw.js" "$APP/public/sw.js"
install -d -m 755 -o socialbird -g socialbird "$APP/public/sounds" "$APP/public/sounds/socialbird"
for f in "$STAGE"/public/sounds/socialbird/*.wav; do install -m 644 -o socialbird -g socialbird "$f" "$APP/public/sounds/socialbird/$(basename "$f")"; done
mv "$APP/dist" "$BACKUP/dist"; DIST_MOVED=1; mv "$STAGE/dist" "$APP/dist"
for f in "$APP"/public/sounds/socialbird/*.wav; do
  name=$(basename "$f"); mime=$(curl -fsS --max-time 15 --resolve socialbird.ru:443:127.0.0.1 -o "$STAGE/check.wav" -w "%{content_type}" "https://socialbird.ru/sounds/socialbird/$name?v=3")
  cmp -s "$f" "$STAGE/check.wav" || { echo "Invalid HTTP body for $name" >&2; exit 1; }
  case "$mime" in audio/*|application/octet-stream) ;; *) echo "Unexpected MIME: $name $mime" >&2; exit 1;; esac
  echo "$name: OK ($mime)"
done
echo "GITUS_SOUNDS_OK: 15/15"
echo "Backup: $BACKUP"
echo "No API restart. No database or S3 changes."
