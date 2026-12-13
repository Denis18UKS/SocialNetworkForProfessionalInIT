#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
[[ $EUID -eq 0 ]] || { echo 'Run on VPS as root'; exit 1; }
for c in python3 node npm rsync sudo curl flock ffprobe systemctl; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
cd "$APP"
for f in src/components/SoundSettings.tsx src/lib/notification-sounds.ts backend/sound-settings.cjs backend/server.production.js; do test -f "$f"; done
# Preserve the existing larger parser for non-MP3 formats; chunk routes use ordinary JSON.
grep -Fq SOCIALBIRD_SOUND_SIZE_V1 backend/server.production.js || { echo 'Install the previous sound-size update first.'; exit 1; }
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-mp3-stream.lock
flock -n 9 || { echo 'MP3 update already running'; exit 1; }
STAGE=$(mktemp -d /opt/socialbird/.update-mp3.XXXXXXXX)
BACKUP=$(mktemp -d /root/socialbird-mp3-backup.XXXXXXXX)
FILES=(src/components/SoundSettings.tsx src/lib/notification-sounds.ts backend/sound-settings.cjs)
ACTIVATED=0; DIST_MOVED=0; RESTARTED=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && ACTIVATED)); then for f in "${FILES[@]}"; do cp -a "$BACKUP/$f" "$APP/$f"; done; if ((DIST_MOVED)); then rm -rf -- "$APP/dist"; mv "$BACKUP/dist" "$APP/dist"; fi; if ((RESTARTED)); then systemctl restart pm2-socialbird; fi; echo "Rolled back: $BACKUP" >&2; fi; rm -rf -- "$STAGE"; exit "$rc"; }
trap cleanup EXIT
echo '[1/5] Backing up sources and preparing isolated build'
for f in "${FILES[@]}"; do mkdir -p "$BACKUP/$(dirname "$f")"; cp -a "$f" "$BACKUP/$f"; done
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude '/.update-*' --exclude '/.video-build.*' --exclude '/.apps-build.*' --exclude '/.livekit-*' "$APP/" "$STAGE/"
ln -s "$APP/node_modules" "$STAGE/node_modules"
mkdir -p "$STAGE/backend"
# Do not replace an unknown future sound API version.
grep -Fq 'module.exports={registerSoundSettings,validate};' "$APP/backend/sound-settings.cjs"
grep -Eq 'SOCIALBIRD_SOUND_SIZE_V1|SOCIALBIRD_MP3_STREAM_V1' "$APP/backend/sound-settings.cjs"
echo '[2/5] Preparing chunked MP3 upload and streaming playback'
cat > "$STAGE/backend/sound-settings.cjs" <<'SOCIALBIRD_MP3_BACKEND'
'use strict';
// SOCIALBIRD_MP3_STREAM_V1
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const CATEGORIES=['personal','group','general','incoming','outgoing'];
const BUILTINS=['bird','soft','digital'];
const MAX=5*1024*1024; // Existing inline format limit, not used for MP3 uploads.
const CHUNK=256*1024;
const RESERVE=1024**3;
const TTL=2*60*60*1000;
const isKey=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const defaults=()=>({enabled:true,volume:0.65,tone:'bird',custom:null});
function validate(cat,p){
 if(!CATEGORIES.includes(cat)||typeof p?.enabled!=='boolean'||typeof p.volume!=='number'||!Number.isFinite(p.volume)||p.volume<0||p.volume>1||![...BUILTINS,'custom'].includes(p.tone))fail(400,'Некорректные настройки звука.');
 let custom=p.custom??null;
 if(custom!==null){
  if(custom.fileId!==undefined){
   if(!isKey(custom.fileId)||custom.mime!=='audio/mpeg'||typeof custom.name!=='string')fail(400,'Некорректная ссылка на MP3.');
   custom={name:custom.name.slice(0,100),mime:'audio/mpeg',data:'',fileId:custom.fileId};
  }else{
   if(typeof custom.data!=='string'||custom.data.length>Math.ceil(MAX/3)*4+4||typeof custom.name!=='string'||!['audio/mpeg','audio/wav','audio/ogg','audio/mp4','audio/webm'].includes(custom.mime)||!/^[A-Za-z0-9+/]+={0,2}$/.test(custom.data))fail(400,'Аудиофайл не поддерживается (максимум 5 МиБ для встроенного формата).');
   const b=Buffer.from(custom.data,'base64');
   const magic={'audio/mpeg':b.subarray(0,3).toString()==='ID3'||(b[0]===255&&(b[1]&224)===224),'audio/wav':b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WAVE','audio/ogg':b.subarray(0,4).toString()==='OggS','audio/mp4':b.subarray(4,8).toString()==='ftyp','audio/webm':b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))};
   if(!b.length||b.length>MAX||!magic[custom.mime])fail(400,'Некорректный аудиофайл.');
   custom={name:custom.name.slice(0,100),mime:custom.mime,data:b.toString('base64')};
  }
 }
 if(p.tone==='custom'&&!custom)fail(400,'Выберите аудиофайл.');
 return {enabled:p.enabled,volume:p.volume,tone:p.tone,custom};
}
function registerSoundSettings({app,db,verifyToken,storageRoot=path.join(__dirname,'notification-audio')}){
 const root=path.resolve(storageRoot),sessions=new Map(),busy=new Set();let schema;
 const ensure=()=>schema ||= Promise.all([db.query(`CREATE TABLE IF NOT EXISTS notification_sound_settings (user_id BIGINT NOT NULL, category VARCHAR(20) NOT NULL, value_json MEDIUMTEXT NOT NULL, PRIMARY KEY(user_id,category)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`),fs.mkdir(root,{recursive:true,mode:0o700})]).catch(e=>{schema=null;throw e;});
 const file=(id,partial=false)=>path.join(root,id+(partial?'.part':'.mp3'));
 const unlink=async p=>{try{await fs.unlink(p);}catch(e){if(e.code!=='ENOENT')console.error('Sound file cleanup:',e.code||e.name);}};
 const wrap=fn=>async(req,res)=>{try{if(req.user?.scope==='admin-desktop')return res.sendStatus(403);const id=Number(req.user?.id);if(!Number.isSafeInteger(id)||id<1)return res.sendStatus(401);const [users]=await db.query('SELECT id,isBlocked FROM users WHERE id=?',[id]);if(!users.length||users[0].isBlocked==='заблокирован')return res.sendStatus(403);await ensure();res.set('Cache-Control','private, no-store');await fn(req,res,id);}catch(e){if(!e.status)console.error('Sound settings:',e.code||e.name);if(!res.headersSent)res.status(e.status||503).json({message:e.status?e.message:'Настройки звука недоступны.'});}};
 const mutation=fn=>wrap(async(req,res,id)=>{if(busy.has(id))fail(409,'Дождитесь завершения предыдущей операции со звуком.');busy.add(id);try{await fn(req,res,id);}finally{busy.delete(id);}});
 const category=req=>{const c=req.params.category;if(!CATEGORIES.includes(c))fail(400,'Неизвестная категория звука.');return c;};
 const current=async(id,c)=>{const [rows]=await db.query('SELECT value_json FROM notification_sound_settings WHERE user_id=? AND category=?',[id,c]);try{return validate(c,JSON.parse(rows[0]?.value_json));}catch{return defaults();}};
 const store=async(id,c,v)=>db.query('INSERT INTO notification_sound_settings(user_id,category,value_json) VALUES(?,?,?) ON DUPLICATE KEY UPDATE value_json=VALUES(value_json)',[id,c,JSON.stringify(v)]);
 const disposeOld=async(old,next)=>{const key=old?.custom?.fileId;if(isKey(key)&&key!==next?.custom?.fileId)await unlink(file(key));};
 const reserve=async(bytes)=>{const stat=await fs.statfs(root,{bigint:true});if(stat.bavail*stat.bsize<BigInt(RESERVE)+BigInt(bytes))fail(507,'Недостаточно свободного места на сервере для мелодии.');};
 const expire=async()=>{const now=Date.now();for(const [id,s] of sessions){if(!busy.has(id)&&now-s.touched>TTL){sessions.delete(id);await unlink(file(s.key,true));}}};
 // Remove abandoned uploads, including after a restart. Never touch committed MP3s.
 const sweep=async()=>{await ensure();await expire();for(const entry of await fs.readdir(root,{withFileTypes:true})){if(entry.isFile()&&/^[a-f0-9]{64}\.part$/.test(entry.name)){const p=path.join(root,entry.name);const stat=await fs.stat(p).catch(()=>null);if(stat&&Date.now()-stat.mtimeMs>TTL&&!Array.from(sessions.values()).some(s=>entry.name===s.key+'.part'))await unlink(p);}}};
 const timer=setInterval(()=>void sweep().catch(()=>{}),10*60*1000);timer.unref();

 const pending=(id,c,key)=>{const s=sessions.get(id);if(!s||s.category!==c||s.key!==key)fail(404,'Загрузка MP3 не найдена. Выберите файл заново.');s.touched=Date.now();return s;};
 app.get('/notification-sounds',verifyToken,wrap(async(req,res,id)=>{
  const [rows]=await db.query('SELECT category,value_json FROM notification_sound_settings WHERE user_id=?',[id]);const settings={master:true,categories:Object.fromEntries(CATEGORIES.map(c=>[c,defaults()]))};
  for(const row of rows){try{const v=JSON.parse(row.value_json);if(row.category==='master')settings.master=v===true;else if(CATEGORIES.includes(row.category))settings.categories[row.category]=validate(row.category,v);}catch{}}
  res.json(settings);
 }));
 app.put('/notification-sounds/:category',verifyToken,mutation(async(req,res,id)=>{
  const c=req.params.category;if(c==='master'){if(typeof req.body?.enabled!=='boolean')return res.sendStatus(400);await store(id,c,req.body.enabled);return res.json({ok:true});}
  const v=validate(c,req.body),old=await current(id,c);
  if(v.custom?.fileId&&v.custom.fileId!==old.custom?.fileId)fail(403,'Чужая ссылка на мелодию.');
  await store(id,c,v);await disposeOld(old,v);res.json({ok:true});
 }));
 app.delete('/notification-sounds',verifyToken,mutation(async(req,res,id)=>{
  const old=await Promise.all(CATEGORIES.map(c=>current(id,c)));await db.query('DELETE FROM notification_sound_settings WHERE user_id=?',[id]);
  const s=sessions.get(id);if(s){sessions.delete(id);await unlink(file(s.key,true));}
  for(const t of old)await disposeOld(t,null);res.json({ok:true});
 }));
 app.post('/notification-sounds/:category/mp3-start',verifyToken,mutation(async(req,res,id)=>{
  const c=category(req),size=req.body?.size,name=req.body?.name;
  if(!Number.isSafeInteger(size)||size<=0||typeof name!=='string'||!name.toLowerCase().endsWith('.mp3'))fail(400,'Выберите MP3-файл.');
  await expire();
  const previous=sessions.get(id);if(previous){sessions.delete(id);await unlink(file(previous.key,true));}
  if(sessions.size>=16)fail(503,'Сервер занят загрузками. Попробуйте позже.');
  await reserve(size);const key=crypto.randomBytes(32).toString('hex');
  await fs.writeFile(file(key,true),'',{flag:'wx',mode:0o600});
  sessions.set(id,{key,category:c,size,name:name.slice(0,100),offset:0,touched:Date.now()});
  res.status(201).json({id:key,chunkSize:CHUNK});
 }));
 app.put('/notification-sounds/:category/mp3-chunk',verifyToken,mutation(async(req,res,id)=>{
  const c=category(req),s=pending(id,c,req.body?.id),data=req.body?.data,offset=req.body?.offset;
  if(!Number.isSafeInteger(offset)||offset<0||typeof data!=='string'||data.length>Math.ceil(CHUNK/3)*4+4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))fail(400,'Некорректная часть MP3.');
  const b=Buffer.from(data,'base64');if(!b.length||b.length>CHUNK||offset+b.length>s.size)fail(400,'Некорректная часть MP3.');
  if(offset<s.offset&&offset+b.length<=s.offset){return res.json({offset:s.offset});} // Safe retry after a lost response.
  if(offset!==s.offset)fail(409,'Нарушена последовательность частей.');
  await reserve(b.length);
  const fd=await fs.open(file(s.key,true),'r+');try{let done=0;while(done<b.length){const {bytesWritten}=await fd.write(b,done,b.length-done,offset+done);if(!bytesWritten)throw Error('short write');done+=bytesWritten;}}finally{await fd.close();}
  s.offset+=b.length;s.touched=Date.now();res.json({offset:s.offset});
 }));
 app.post('/notification-sounds/:category/mp3-complete',verifyToken,mutation(async(req,res,id)=>{
  const c=category(req),s=pending(id,c,req.body?.id),partial=file(s.key,true),final=file(s.key);
  if(s.offset!==s.size||(await fs.stat(partial)).size!==s.size)fail(409,'Загружены не все части MP3.');
  try{const {stdout}=await exec('ffprobe',['-v','error','-protocol_whitelist','file','-format_whitelist','mp3','-show_entries','format=format_name:stream=codec_name,codec_type','-of','json',partial],{timeout:30000,maxBuffer:65536});const info=JSON.parse(stdout);if(info.format?.format_name!=='mp3'||!info.streams?.some(x=>x.codec_type==='audio'&&x.codec_name==='mp3'))throw Error('not mp3');}catch{fail(400,'Файл не является корректным MP3.');}
  const old=await current(id,c),v=validate(c,{...old,tone:'custom',custom:{name:s.name,mime:'audio/mpeg',data:'',fileId:s.key}});
  await fs.rename(partial,final);
  try{await store(id,c,v);}catch(e){await fs.rename(final,partial).catch(()=>{});throw e;}
  sessions.delete(id);await disposeOld(old,v);res.json(v);
 }));
 app.post('/notification-sounds/:category/mp3-cancel',verifyToken,mutation(async(req,res,id)=>{
  const c=category(req),s=pending(id,c,req.body?.id);sessions.delete(id);await unlink(file(s.key,true));res.json({ok:true});
 }));
 // File-specific 256-bit capability; not an account token. Only this MP3 can be read.
 app.get('/notification-sounds/media/:key',(req,res)=>{
  if(!isKey(req.params.key))return res.sendStatus(404);
  res.set({'Content-Type':'audio/mpeg','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
  res.sendFile(file(req.params.key),{acceptRanges:true,cacheControl:false,lastModified:false},err=>{if(err&&!res.headersSent)res.sendStatus(err.status===416?416:404);else if(err)res.destroy?.();});
 });
}
module.exports={registerSoundSettings,validate};

SOCIALBIRD_MP3_BACKEND
python3 - "$STAGE" <<'SOCIALBIRD_MP3_PATCH'
import re,sys
from pathlib import Path
root=Path(sys.argv[1])
p=root/'src/lib/notification-sounds.ts'
s=p.read_text()
if 'SOCIALBIRD_MP3_STREAM_V1' not in s:
    old='custom:{name:string;mime:string;data:string}|null'
    assert s.count(old)==1, 'Unexpected Tone type'
    s=s.replace(old,'custom:{name:string;mime:string;data:string;fileId?:string}|null')
    old='function src(c:Category,t:Tone){return '
    assert s.count(old)==1, 'Unexpected audio source function'
    s=s.replace(old,"// SOCIALBIRD_MP3_STREAM_V1\nfunction src(c:Category,t:Tone){if(t.tone==='custom'&&t.custom?.fileId&&/^[a-f0-9]{64}$/.test(t.custom.fileId))return apiUrl('/notification-sounds/media/'+t.custom.fileId);return ")
    p.write_text(s)
p=root/'src/components/SoundSettings.tsx'
s=p.read_text()
if 'SOCIALBIRD_MP3_STREAM_V1' not in s:
    anchor='    if(!file)return;'
    assert s.count(anchor)==1,'Unexpected upload handler'
    # MP3 branch must run before legacy size validation.
    s=s.replace(anchor,anchor+'''
    // SOCIALBIRD_MP3_STREAM_V1: MP3 is uploaded in bounded pieces, not inline JSON.
    if(file.name.toLowerCase().endsWith('.mp3')){
      if(saving.current)return;
      if(!file.size){toast.error('Файл пустой');return;}
      saving.current=true;setBusy(true);
      const token=localStorage.getItem('token');
      const progress=toast.loading('Загрузка MP3: 0%');
      let id='';
      const call=async<T,>(endpoint:string,method:string,body:unknown)=>{
        if(!token||localStorage.getItem('token')!==token)throw Error('Сессия изменена. Войдите заново.');
        return soundRequest<T>('/'+c+'/'+endpoint,method,body);
      };
      try{
        const start=await call<{id:string;chunkSize:number}>('mp3-start','POST',{name:file.name,size:file.size});
        id=start.id;const chunk=Number(start.chunkSize);
        if(!/^[a-f0-9]{64}$/.test(id)||!Number.isSafeInteger(chunk)||chunk<1||chunk>256*1024)throw Error('Некорректная сессия загрузки');
        for(let offset=0;offset<file.size;){
          const part=file.slice(offset,Math.min(file.size,offset+chunk));
          const data=await new Promise<string>((resolve,reject)=>{
            const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(Error('Файл не прочитан'));reader.readAsDataURL(part);
          });
          let result:{offset:number}|undefined;let error:unknown;
          for(let attempt=0;attempt<3;attempt++){
            try{result=await call<{offset:number}>('mp3-chunk','PUT',{id,offset,data});break;}catch(e){error=e;if(attempt<2)await new Promise(r=>setTimeout(r,500*(attempt+1)));}
          }
          if(!result)throw error||Error('Не удалось отправить часть MP3');
          if(result.offset!==offset+part.size)throw Error('Не совпал размер загруженной части');
          offset=result.offset;toast.loading('Загрузка MP3: '+Math.floor(offset/file.size*100)+'%',{id:progress});
        }
        toast.loading('Проверяем MP3…',{id:progress});
        const next=await call<Tone>('mp3-complete','POST',{id});
        id='';
        if(localStorage.getItem('token')===token)applyPrefs({...getPrefs(),categories:{...getPrefs().categories,[c]:next}});
        toast.success('Мелодия сохранена',{id:progress});
      }catch(e){if(id)await call('mp3-cancel','POST',{id}).catch(()=>{});toast.error(e instanceof Error?e.message:String(e),{id:progress});}
      finally{saving.current=false;setBusy(false);}
      return;
    }
''',1)
    s=s.replace('MP3, WAV, OGG · до 5 МиБ','MP3 без лимита размера · остальные до 5 МиБ').replace('MP3, WAV, OGG · до 512 КиБ','MP3 без лимита размера · остальные до 5 МиБ')
    # Prior 5 MiB update should be installed, but accept the original source as well.
    s=re.sub(r'512\s*\*\s*1024','5*1024*1024',s).replace('512 КиБ','5 МиБ')
    p.write_text(s)
print('MP3 chunked upload and streaming playback integrated.')

SOCIALBIRD_MP3_PATCH
node --check "$STAGE/backend/sound-settings.cjs"
chown -R socialbird:socialbird "$STAGE"
chmod 755 "$STAGE"
echo '[3/5] Building frontend in staging'
sudo -H -u socialbird bash -c 'cd "$1" && npm run build' _ "$STAGE"
test -s "$STAGE/dist/index.html"
grep -rlF 'mp3-complete' "$STAGE/dist/assets" --include='*.js' >/dev/null
if [[ -d "$APP/dist/assets" ]]; then mkdir -p "$STAGE/dist/assets"; cp -an "$APP/dist/assets/." "$STAGE/dist/assets/"; fi
find "$STAGE/dist" -type d -exec chmod 755 {} +
find "$STAGE/dist" -type f -exec chmod 644 {} +
echo '[4/5] Checking active calls before restarting API'
node <<'SOCIALBIRD_CALL_CHECK'
const fs=require('node:fs');const {createRequire}=require('node:module');const cfg=JSON.parse(fs.readFileSync('/etc/socialbird-livekit/credentials.json','utf8'));const {RoomServiceClient}=createRequire('/opt/socialbird-livekit/sdk/package.json')('livekit-server-sdk');
(async()=>{const rooms=(await new RoomServiceClient(cfg.internalUrl,cfg.key,cfg.secret).listRooms()).filter(r=>r.name.startsWith('sb-'));if(rooms.length)throw Error('LiveKit has ongoing rooms. Run update after calls end.');console.log('LiveKit rooms: clear');})().catch(e=>{console.error(e.message);process.exit(1);});
SOCIALBIRD_CALL_CHECK
# Persist audio files in a private backend directory included in full-site backups.
install -d -o socialbird -g socialbird -m 700 "$APP/backend/notification-audio"
ACTIVATED=1
for f in "${FILES[@]}"; do install -m 644 -o socialbird -g socialbird "$STAGE/$f" "$APP/$f"; done
RESTARTED=1; systemctl restart pm2-socialbird
READY=0; for i in $(seq 1 30); do if curl -fsS --max-time 3 http://127.0.0.1:5000/livekit/status | grep -q '"engine":"livekit"'; then READY=1; break; fi; sleep 2; done; [[ "$READY" == 1 ]]
echo '[5/5] Verifying protected routes and activating frontend'
for p in mp3-start mp3-complete mp3-cancel; do code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:5000/notification-sounds/incoming/$p"); [[ "$code" == 401 || "$code" == 403 ]] || { echo "Unexpected response: $p $code"; exit 1; }; done
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X PUT -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:5000/notification-sounds/incoming/mp3-chunk); [[ "$code" == 401 || "$code" == 403 ]]
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' http://127.0.0.1:5000/notification-sounds/media/not-a-key); [[ "$code" == 404 ]]
code=$(curl -sS --max-time 10 --resolve api.socialbird.ru:443:127.0.0.1 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' https://api.socialbird.ru/notification-sounds/incoming/mp3-start); [[ "$code" == 401 || "$code" == 403 ]]
mv "$APP/dist" "$BACKUP/dist"; DIST_MOVED=1; mv "$STAGE/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 'https://socialbird.ru/sounds/socialbird/personal-bird.wav?v=3' -o "$STAGE/check.wav"
cmp -s "$STAGE/check.wav" "$APP/dist/sounds/socialbird/personal-bird.wav"
echo 'GITUS_MP3_STREAM_OK: no fixed MP3 file size limit'
echo "Backup: $BACKUP"
echo 'Existing sounds and database rows retained. New MP3 files: backend/notification-audio; reserve: 1 GiB. S3 and LiveKit configuration unchanged.'
