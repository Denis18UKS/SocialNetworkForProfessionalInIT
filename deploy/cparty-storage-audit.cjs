'use strict';
// Read-only audit by default. --migrate uploads referenced legacy files and verifies SHA256;
// --delete-verified additionally removes a local original only after durable mapping and full comparison.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const app='/opt/socialbird/current',cloud=require(app+'/backend/cparty-s3.cjs');
const migrate=process.argv.includes('--migrate'),remove=process.argv.includes('--delete-verified');
if(remove&&!migrate)throw Error('--delete-verified requires --migrate');
const sql=s=>execFileSync('mysql',['--batch','--raw','--skip-column-names','socialbird','-e',s],{encoding:'utf8',maxBuffer:32*1024*1024});
const records=s=>sql(s).trim().split('\n').filter(Boolean).map(JSON.parse);
const q=v=>v==null?'NULL':"CONVERT(0x"+Buffer.from(String(v)).toString('hex')+" USING utf8mb4)";
const media='/cinema/media/';
const keyPrefix='socialbird/cinema/v1/';
const localRoots=[path.join(app,'backend/uploads/cinema_media'),'/var/lib/socialbird/cinema-media'];
const local=new Map();
for(const root of localRoots){if(!fs.existsSync(root))continue;for(const name of fs.readdirSync(root)){if(!/^[A-Za-z0-9._-]+$/.test(name)||name.startsWith('.'))continue;const full=path.join(root,name),st=fs.lstatSync(full);if(st.isFile()&&!st.isSymbolicLink()){if(!local.has(name))local.set(name,[]);local.get(name).push({full,size:st.size});}}}
const digest=async stream=>{const h=crypto.createHash('sha256');let size=0;for await(const b of stream){h.update(b);size+=b.length;}return {hash:h.digest('hex'),size};};
async function head(key){try{return await cloud.send('HeadObject',{Key:key});}catch(e){if(e.name==='NotFound'||e.name==='NoSuchKey'||e.$metadata?.httpStatusCode===404)return null;throw e;}}
async function main(){
 cloud.assertStore();
 const refs=records("SELECT JSON_OBJECT('kind','movie','id',id,'title',title,'type',content_type,'public',is_public,'url',media_url,'owner',created_by) FROM cinema_titles UNION ALL SELECT JSON_OBJECT('kind','episode','id',e.id,'title',CONCAT(t.title,' S',e.season_number,' E',e.episode_number),'type','series','public',t.is_public,'url',e.media_url,'owner',t.created_by) FROM cinema_episodes e JOIN cinema_titles t ON t.id=e.title_id UNION ALL SELECT JSON_OBJECT('kind','room','id',id,'title',room_name,'type',source_type,'public',visibility='public','url',media_url,'owner',owner_id) FROM cinema_rooms WHERE media_url IS NOT NULL");
 const va=records("SELECT JSON_OBJECT('name',media_name) FROM va_videos"),vaNames=new Set(va.map(v=>v.name));
 const grouped=new Map();
 for(const r of refs){console.log(JSON.stringify({catalog:r.kind,id:r.id,title:r.title,type:r.type,public:!!Number(r.public),media:r.url||null}));if(typeof r.url==='string'&&r.url.startsWith(media)&&/^[A-Za-z0-9._-]+$/.test(r.url.slice(media.length))){const name=r.url.slice(media.length);if(!grouped.has(name))grouped.set(name,[]);grouped.get(name).push(r);}}
 const tableExists=name=>Number(sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name="+q(name)).trim())>0;
 const newRefs=new Set(refs.map(r=>String(r.url||'')));
 const newRows=tableExists('cparty_s3_uploads')?records("SELECT JSON_OBJECT('id',id,'kind',kind,'owner',owner,'key',object_key,'state',state,'name',file_name,'bytes',bytes,'legacy_url',legacy_url,'expires',expires_at) FROM cparty_s3_uploads"):[];
 const knownNew=new Map(newRows.map(r=>[r.key,r]));
 for(const r of newRows)console.log(JSON.stringify({s3Upload:r.id,kind:r.kind,state:r.state,name:r.name,bytes:r.bytes,referenced:newRefs.has(cloud.URL_PREFIX+r.id)||!!r.legacy_url&&newRefs.has(r.legacy_url),expires:r.expires}));
 if(tableExists('cinema_upload_sessions'))for(const r of records("SELECT JSON_OBJECT('id',upload_id,'owner',user_id,'name',original_name,'bytes',file_size,'expires',expires_at) FROM cinema_upload_sessions"))console.log(JSON.stringify({legacyUpload:r}));
 if(tableExists('cinema_upload_results'))for(const r of records("SELECT JSON_OBJECT('id',upload_id,'owner',user_id,'result',result_json) FROM cinema_upload_results")){const result=typeof r.result==='string'?JSON.parse(r.result):r.result;console.log(JSON.stringify({legacyCompleted:r.id,mediaUrl:result?.mediaUrl||null,name:result?.fileName||null,referenced:newRefs.has(result?.mediaUrl),processing:!!result?.processing}));}
 for(const root of localRoots){const jobs=path.join(root,'.jobs');if(!fs.existsSync(jobs))continue;for(const name of fs.readdirSync(jobs)){if(!/^[a-f0-9-]{36}\.json$/i.test(name))continue;try{const j=JSON.parse(fs.readFileSync(path.join(jobs,name),'utf8'));console.log(JSON.stringify({legacyJob:j.jobId||name,status:j.status,name:j.originalName||j.fileName||null,bytes:j.originalFileSize||j.fileSize||null,mediaUrl:j.mediaUrl||null,referenced:newRefs.has(j.mediaUrl)}));}catch{}}}
 const duplicates=new Map();
 for(const [name,files] of local){for(const f of files){console.log(JSON.stringify({local:name,bytes:f.size,referenced:grouped.has(name)||vaNames.has(name),directory:path.dirname(f.full)}));if(!duplicates.has(f.size))duplicates.set(f.size,[]);duplicates.get(f.size).push(name);}}
 for(const [bytes,names] of duplicates)if(names.length>1)console.log(JSON.stringify({possibleDuplicates:names,bytes,verified:false}));
 let objects=0,bytes=0;for(const prefix of [keyPrefix,cloud.PREFIX]){let token;do{const page=await cloud.send('ListObjectsV2',{Prefix:prefix,...(token?{ContinuationToken:token}:{})});for(const o of page.Contents||[]){objects++;bytes+=Number(o.Size);const name=o.Key.slice(prefix.length);if(prefix===keyPrefix&&!grouped.has(name)&&!vaNames.has(name)||prefix===cloud.PREFIX&&(!knownNew.has(o.Key)||!(newRefs.has(cloud.URL_PREFIX+knownNew.get(o.Key).id)||newRefs.has(knownNew.get(o.Key).legacy_url))))console.log(JSON.stringify({unreferencedS3:o.Key,bytes:Number(o.Size)}));}token=page.IsTruncated?page.NextContinuationToken:null;}while(token);}
 console.log(JSON.stringify({summary:{titles:refs.filter(r=>r.kind==='movie').length,episodes:refs.filter(r=>r.kind==='episode').length,hidden:refs.filter(r=>r.kind==='movie'&&!Number(r.public)).length,localFiles:[...local.values()].flat().length,s3Objects:objects,s3Bytes:bytes}}));
 if(!migrate){console.log('AUDIT_ONLY: nothing deleted or uploaded');return;}
 // Initialize only our own metadata table. Never change VA keys or catalog URLs.
 await cloud.schema({query:async s=>{sql(s);}});
 for(const [name,rs] of grouped){
  const files=local.get(name);if(!files?.length)continue;
  if(files.length!==1||vaNames.has(name)){console.log(JSON.stringify({skipped:name,reason:'multiple local copies or VA reference'}));continue;}
  const existing=await head(keyPrefix+name);if(existing){console.log(JSON.stringify({skipped:name,reason:'existing legacy S3 object; no automatic deletion'}));continue;}
  const f=files[0],url=media+name,uid=Number(rs[0].owner);if(!Number.isSafeInteger(uid)||uid<1||f.size<=0){console.log(JSON.stringify({skipped:name,reason:'owner/size unknown'}));continue;}
  const mapped=records("SELECT JSON_OBJECT('id',id,'key',object_key,'bytes',bytes,'state',state) FROM cparty_s3_uploads WHERE legacy_url="+q(url));
  const hash=crypto.createHash('sha256').update('legacy:'+url).digest('hex');const stableId=[hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join('-');
  const id=mapped[0]?.id||stableId,key=cloud.PREFIX+id,mime=cloud.mimeOf(name,'video/mp4')||'video/mp4';
  const original=await digest(fs.createReadStream(f.full));let remote=await head(key);
  if(!remote){let uploadId;try{uploadId=(await cloud.send('CreateMultipartUpload',{Key:key,ContentType:mime,Metadata:{'cparty-owner':String(uid),'cparty-id':id}})).UploadId;const fh=await fs.promises.open(f.full,'r');const parts=[];try{for(let pos=0,n=1;pos<f.size;pos+=cloud.CHUNK,n++){const buffer=Buffer.alloc(Math.min(cloud.CHUNK,f.size-pos));const read=await fh.read(buffer,0,buffer.length,pos);if(read.bytesRead!==buffer.length)throw Error('Local file changed');const result=await cloud.send('UploadPart',{Key:key,UploadId:uploadId,PartNumber:n,Body:buffer,ContentLength:buffer.length});parts.push({PartNumber:n,ETag:result.ETag});}}finally{await fh.close();}await cloud.send('CompleteMultipartUpload',{Key:key,UploadId:uploadId,MultipartUpload:{Parts:parts}});}catch(e){if(uploadId)await cloud.send('AbortMultipartUpload',{Key:key,UploadId:uploadId}).catch(()=>{});throw e;}remote=await head(key);}
  const checked=await digest((await cloud.send('GetObject',{Key:key})).Body);
  if(!remote||Number(remote.ContentLength)!==f.size||checked.size!==original.size||checked.hash!==original.hash)throw Error('S3 verification failed for '+name);
  if(!mapped.length)sql("INSERT INTO cparty_s3_uploads(id,owner,kind,object_key,file_name,bytes,mime,part_size,state,legacy_url,touched_at,expires_at) VALUES("+[q(id),uid,q('library'),q(key),q(name),f.size,q(mime),cloud.CHUNK,q('ready'),q(url),'NOW()','DATE_ADD(NOW(),INTERVAL 1 DAY)'].join(',')+")");
  const check=records("SELECT JSON_OBJECT('key',object_key,'state',state) FROM cparty_s3_uploads WHERE legacy_url="+q(url));
  if(check[0]?.key!==key||check[0]?.state!=='ready')throw Error('Durable mapping missing');
  if(remove){const current=await digest(fs.createReadStream(f.full));if(current.hash!==original.hash||current.size!==original.size)throw Error('Original changed');fs.unlinkSync(f.full);}
  console.log(JSON.stringify({migrated:name,bytes:f.size,sha256:original.hash,localRemoved:remove}));
 }
}
main().catch(e=>{console.error('Audit/migration failed:',e.message);process.exitCode=1;});
