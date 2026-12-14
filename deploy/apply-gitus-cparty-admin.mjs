import fs from 'node:fs';
const path='admin-desktop/main.cjs';let s=fs.readFileSync(path,'utf8');
if(!s.includes('GITUS_CPARTY_S3_DESKTOP_V2')){
 const start=s.indexOf("ipcMain.handle('admin:cinema-upload-video'");
 const end=s.indexOf("\nipcMain.handle(",start+1);
 if(start<0||end<0)throw Error('Desktop upload integration missing');
 const handler=[
 '// GITUS_CPARTY_S3_DESKTOP_V2',
 'const desktopCinemaUploads=new Map();',
 "ipcMain.handle('admin:cinema-upload-video',async(event,fileId)=>{",
 '  requireDesktopSession();const record=pickedCinemaFiles.get(String(fileId));if(!record)throw Error("Выберите файл заново.");',
 '  const root="/admin/desktop/cinema/uploads",stat=await fs.promises.stat(record.path);',
 '  if(stat.size!==record.size)throw Error("Файл изменился. Выберите его заново.");',
 '  const key=record.path+"|"+stat.size+"|"+stat.mtimeMs;',
 '  let started;const old=desktopCinemaUploads.get(key);',
 '  if(old){try{started=await request(root+"/"+old,{token:requireDesktopSession()});}catch(e){if(e.status!==404)throw e;desktopCinemaUploads.delete(key);}}',
 '  if(started?.result)return started.result;',
 '  if(!started){started=await request(root,{method:"POST",token:requireDesktopSession(),body:{fileName:record.name,fileSize:record.size,mimeType:record.mimeType}});desktopCinemaUploads.set(key,started.uploadId);}',
 '  const chunk=Number(started.chunkSize),count=Number(started.totalChunks);if(!Number.isSafeInteger(chunk)||chunk<=0||count!==Math.ceil(record.size/chunk))throw Error("Некорректная сессия загрузки.");',
 '  const base=root+"/"+encodeURIComponent(started.uploadId),received=new Set((started.receivedChunks||[]).filter(i=>Number.isSafeInteger(i)&&i>=0&&i<count));',
 '  const size=i=>Math.min(chunk,record.size-i*chunk);let next=0,loaded=[...received].reduce((n,i)=>n+size(i),0),initial=loaded,start=Date.now(),stopped=false,renewing=null,lastRenew=0;',
 '  const renew=async()=>{if(desktopTokenExpiresAt-Date.now()>3600000||Date.now()-lastRenew<60000)return;if(!renewing)renewing=(async()=>{try{const d=await request(base+"/keepalive",{method:"POST",token:requireDesktopSession(),body:{}});if(d.token){desktopToken=d.token;desktopTokenExpiresAt=Date.now()+Number(d.expiresInSeconds)*1000;lastRenew=Date.now();}}catch(e){if(e.status!==409)throw e;}})().finally(()=>{renewing=null;});return renewing;};',
 '  const report=()=>{const speed=(loaded-initial)/Math.max(1,(Date.now()-start)/1000);if(!event.sender.isDestroyed())event.sender.send("admin:cinema-upload-progress",{fileId:String(fileId),name:record.name,loaded,total:record.size,percent:Math.min(98,Math.round(loaded/record.size*98)),speedBytesPerSecond:speed,etaSeconds:speed>0?(record.size-loaded)/speed:0,resumed:initial>0});};',
 '  const file=await fs.promises.open(record.path,"r");let direct=Boolean(started.direct);report();',
 '  const worker=async()=>{try{while(!stopped){const i=next++;if(i>=count)return;if(received.has(i))continue;const buffer=Buffer.alloc(size(i));const {bytesRead}=await file.read(buffer,0,buffer.length,i*chunk);if(bytesRead!==buffer.length)throw Error("Файл изменился.");let last;',
 '    for(let n=0;n<5;n++){try{await renew();let sent=false;if(direct){const signed=await request(base+"/parts/"+i+"/url",{token:requireDesktopSession()});if(signed.direct&&signed.url&&new URL(signed.url).protocol==="https:"){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),600000);try{const response=await fetch(signed.url,{method:"PUT",body:buffer,signal:controller.signal,redirect:"error"});sent=response.ok;}catch{}finally{clearTimeout(timer);}}if(!sent)direct=false;}if(!sent)await requestBinary(base+"/chunks/"+i,buffer,requireDesktopSession());last=null;break;}catch(e){last=e;if([400,401,403,404,413,429].includes(e.status))break;if(n<4)await sleep(400*2**n);}}',
 '    if(last)throw last;loaded+=buffer.length;report();',
 '  }}catch(e){stopped=true;throw e;}};',
 '  try{const outcomes=await Promise.allSettled(Array.from({length:Math.min(6,count)},worker));const failure=outcomes.find(x=>x.status==="rejected");if(failure)throw failure.reason;}finally{await file.close();}',
 '  await renew();const result=await request(base+"/complete",{method:"POST",token:requireDesktopSession(),timeoutMs:900000,body:{}});if(result.storage!=="s3"||!result.mediaUrl)throw Error("ООХ не подтвердило завершение.");',
 '  if(!event.sender.isDestroyed())event.sender.send("admin:cinema-upload-progress",{fileId:String(fileId),name:record.name,loaded:record.size,total:record.size,percent:100,complete:true});return result;',
 '});',
 ].join('\n')+'\n';
 s=s.slice(0,start)+handler+s.slice(end);
 s=s.replace('setTimeout(() => controller.abort(), 120000)','setTimeout(() => controller.abort(), 600000)');
 fs.writeFileSync(path,s);
}
console.log('C-Party desktop S3 upload source prepared');
