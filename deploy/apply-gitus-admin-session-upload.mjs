import fs from 'node:fs';
const adminFile='backend/admin-desktop.js',cinemaFile='backend/admin-cinema-library.js';
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Missing/ambiguous: '+a.slice(0,120));return s.replace(a,()=>b);};
let a=fs.readFileSync(adminFile,'utf8'),c=fs.readFileSync(cinemaFile,'utf8');
if(!a.includes('GITUS_ADMIN_SESSION_V2')){
 a=replace(a,"const ADMIN_SESSION_TTL = '30m';","const ADMIN_SESSION_TTL = '12h'; // GITUS_ADMIN_SESSION_V2");
 a=replace(a,'sessionMinutes: 30','sessionMinutes: 720');
 a=replace(a,'expiresInSeconds: 30 * 60','expiresInSeconds: 12 * 60 * 60');
}
if(!c.includes('GITUS_ADMIN_UPLOAD_V2')){
 const helper=[
 '  // GITUS_ADMIN_UPLOAD_V2: resumable chunks and durable completion result, scoped to administrator.',
 '  let resumeSchema;',
 '  const assembling=new Set();',
 '  const ensureResumeSchema=()=>resumeSchema||=(db.query("CREATE TABLE IF NOT EXISTS cinema_upload_results (upload_id CHAR(36) PRIMARY KEY,user_id BIGINT NOT NULL,result_json JSON NOT NULL,expires_at DATETIME NOT NULL,INDEX(expires_at)) ENGINE=InnoDB").then(()=>undefined).catch(e=>{resumeSchema=null;throw e;}));',
 '  const validUploadId=id=>/^[a-f0-9-]{36}$/i.test(id);',
 '  const expectedPart=(session,i)=>Math.min(Number(session.chunk_size),Number(session.file_size)-i*Number(session.chunk_size));',
 '  const resultFor=async(id,uid)=>{await ensureResumeSchema();const [[r]]=await db.query("SELECT result_json FROM cinema_upload_results WHERE upload_id=? AND user_id=? AND expires_at>NOW()",[id,uid]);return r?(typeof r.result_json==="string"?JSON.parse(r.result_json):r.result_json):null;};',
 '  const storeResult=async(id,uid,result)=>{await ensureResumeSchema();await db.query("INSERT INTO cinema_upload_results(upload_id,user_id,result_json,expires_at) VALUES(?,?,?,DATE_ADD(NOW(),INTERVAL 2 DAY)) ON DUPLICATE KEY UPDATE result_json=VALUES(result_json),expires_at=VALUES(expires_at)",[id,uid,JSON.stringify(result)]);};',
 '  app.get("/admin/desktop/cinema/uploads/:uploadId",verifyDesktopAdmin,async(req,res)=>{',
 '    try{await ensureSchema();res.set("Cache-Control","private, no-store");const id=String(req.params.uploadId),uid=Number(req.desktopAdmin.id);if(!validUploadId(id))return res.sendStatus(404);',
 '      const result=await resultFor(id,uid);if(result)return res.json({uploadId:id,result});',
 '      const [[session]]=await db.query("SELECT * FROM cinema_upload_sessions WHERE upload_id=? AND user_id=? AND expires_at>NOW() LIMIT 1",[id,uid]);',
 '      if(!session)return res.status(404).json({message:"Сессия загрузки не найдена или истекла."});',
 '      if(assembling.has(id))return res.status(409).json({message:"Видео ещё собирается. Повторите попытку позже."});',
 '      const names=await fs.promises.readdir(path.join(uploadsRoot,id)).catch(()=>[]);',
 '      const candidates=names.filter(n=>/^\\d+\\.part$/.test(n)).map(n=>Number(n.slice(0,-5))).filter(i=>i>=0&&i<Number(session.total_chunks));',
 '      const receivedChunks=[];',
 '      for(let offset=0;offset<candidates.length;offset+=32){await Promise.all(candidates.slice(offset,offset+32).map(async i=>{const stat=await fs.promises.stat(path.join(uploadsRoot,id,String(i)+".part")).catch(()=>null);if(stat?.isFile()&&stat.size===expectedPart(session,i))receivedChunks.push(i);}));}',
 '      res.json({uploadId:id,fileSize:Number(session.file_size),chunkSize:Number(session.chunk_size),totalChunks:Number(session.total_chunks),receivedChunks:receivedChunks.sort((a,b)=>a-b)});',
 '    }catch(e){console.error("Cinema upload status:",e.message);res.status(500).json({message:"Не удалось проверить загрузку."});}',
 '  });',
 ].join('\n')+'\n\n';
 const put="  app.put('/admin/desktop/cinema/uploads/:uploadId/chunks/:index'";
 const complete="  app.post('/admin/desktop/cinema/uploads/:uploadId/complete'";
 const pi=c.indexOf(put),ci=c.indexOf(complete,pi);
 if(pi<0||ci<0)throw Error('Cinema upload routes missing');
 let part=c.slice(pi,ci),finish=c.slice(ci);
 const finishEnd=finish.indexOf('\n  });');
 if(finishEnd<0)throw Error('Cinema completion boundary missing');
 let body=finish.slice(0,finishEnd),tail=finish.slice(finishEnd);
 const select='SELECT * FROM cinema_upload_sessions WHERE upload_id = ? AND user_id = ? LIMIT 1';
 part=replace(part,select,'SELECT * FROM cinema_upload_sessions WHERE upload_id = ? AND user_id = ? AND expires_at > NOW() LIMIT 1');
 part=replace(part,'    const index = Number(req.params.index);','    const index = Number(req.params.index);\n    if(!validUploadId(uploadId))return res.sendStatus(404);\n    if(assembling.has(uploadId))return res.status(409).json({message:"Видео собирается."});');
 part=replace(part,'req.body.length <= 0 || req.body.length > Number(session.chunk_size)','req.body.length !== expectedPart(session,index)');
 const writeLine=part.split('\n').find(l=>l.includes('await fs.promises.writeFile(path.join(uploadsRoot, uploadId,'));
 if(!writeLine)throw Error('Chunk write anchor missing');
 part=replace(part,writeLine,[
 '    const target=path.join(uploadsRoot,uploadId,String(index)+".part"),tmp=target+"."+crypto.randomUUID()+".tmp";',
 '    try{await fs.promises.writeFile(tmp,req.body,{flag:"wx",mode:0o600});await fs.promises.rename(tmp,target);}',
 '    catch(e){await fs.promises.rm(tmp,{force:true}).catch(()=>undefined);console.error("Cinema chunk:",e.message);return res.status(e.code==="ENOSPC"?507:500).json({message:"Не удалось сохранить часть видео."});}'
 ].join('\n'));
 part=replace(part,'SET updated_at = CURRENT_TIMESTAMP WHERE upload_id = ?','SET updated_at = CURRENT_TIMESTAMP, expires_at = DATE_ADD(NOW(), INTERVAL 1 DAY) WHERE upload_id = ?');
 body=replace(body,select,'SELECT * FROM cinema_upload_sessions WHERE upload_id = ? AND user_id = ? AND expires_at > NOW() LIMIT 1');
 body=replace(body,'    const uploadId = String(req.params.uploadId);',[
 '    const uploadId = String(req.params.uploadId);',
 '    if(!validUploadId(uploadId))return res.sendStatus(404);',
 '    if(assembling.has(uploadId))return res.status(409).json({message:"Видео ещё собирается."});',
 '    assembling.add(uploadId);',
 '    try{',
 '    const existingResult=await resultFor(uploadId,Number(req.desktopAdmin.id));',
 '    if(existingResult)return res.status(existingResult.processing?202:200).json(existingResult);',
 ].join('\n'));
 body=replace(body,'        written += chunk.length;','        if(chunk.length!==expectedPart(session,index))throw Error("Invalid chunk size");\n        written += chunk.length;');
 const cleanup=body.split('\n').filter(l=>l.includes('await fs.promises.rm(path.join(uploadsRoot, uploadId)')||l.includes("await db.query('DELETE FROM cinema_upload_sessions WHERE upload_id = ?'"));
 if(cleanup.length!==2)throw Error('Unexpected completion cleanup');
 for(const line of cleanup)body=replace(body,line,'');
 const response=body.includes('res.status(202).json({')?'res.status(202).json({':'res.json({';
 const ri=body.lastIndexOf(response),close=body.lastIndexOf('    });');
 if(ri<0||close<ri)throw Error('Unexpected completion response');
 body=body.slice(0,ri)+'const completedResult = {'+body.slice(ri+response.length,close)+'    };\n    await storeResult(uploadId,Number(req.desktopAdmin.id),completedResult);\n'+cleanup.join('\n')+'\n    res.status(completedResult.processing?202:200).json(completedResult);\n    }catch(e){console.error("Cinema completion:",e.message);if(!res.headersSent)res.status(500).json({message:"Не удалось завершить загрузку. Повторите попытку."});}finally{assembling.delete(uploadId);}'+body.slice(close+'    });'.length);
 c=c.slice(0,pi)+helper+part+body+tail;
}
fs.writeFileSync(adminFile,a);fs.writeFileSync(cinemaFile,c);
console.log('GITUS_ADMIN_UPLOAD_V2 backend applied');
