// GITUS_CPARTY_S3_V2
/* Browser adapter for the same renderer shipped in the desktop installer.
   Administrative session is tab-scoped, expires on the server, and requires email 2FA. */
(() => {
  'use strict';
  const API = 'https://api.socialbird.ru';
  let loginToken='', adminToken='', expires=0, loginUser='', cinemaFrame=null;
  // GITUS_ADMIN_UPLOAD_V2: no password or privileged token in persistent localStorage.
  const SESSION='sb.admin.session.v2',UPLOADS='sb.admin.uploads.v2';
  const files=new Map(), listeners=new Set();
  let activeUploads=0;
  const readStore=(key,fallback)=>{try{return JSON.parse(sessionStorage.getItem(key)||'null')??fallback;}catch{return fallback;}};
  const writeStore=(key,value)=>{try{sessionStorage.setItem(key,JSON.stringify(value));}catch{}};
  const dropStore=key=>{try{sessionStorage.removeItem(key);}catch{}};
  const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
  const siteBinding=token=>digest(new TextEncoder().encode(token));
  const subject=token=>{try{const p=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');return Number(JSON.parse(atob(p)).id);}catch{return 0;}};
  const fileKey=async f=>{
    const span=65536,positions=[0,Math.max(0,Math.floor(f.size/2)-span/2),Math.max(0,f.size-span)];
    const samples=await Promise.all(positions.map(async p=>digest(await f.slice(p,p+span).arrayBuffer())));
    return digest(new TextEncoder().encode(JSON.stringify([f.name,f.size,f.lastModified,...samples])));
  };
  const uploadRecord=key=>readStore(UPLOADS,{})[key];
  const saveUpload=(key,value)=>{const all=readStore(UPLOADS,{});if(value){delete all[key];all[key]=value;}else delete all[key];const entries=Object.entries(all).slice(-20);writeStore(UPLOADS,Object.fromEntries(entries));};
  async function remember(){
    if(!adminToken||!loginUser)return;
    writeStore(SESSION,{token:adminToken,expires,binding:await siteBinding(loginUser)});
  }
  async function restore(){
    const saved=readStore(SESSION,null),site=localStorage.getItem('token');
    if(!saved||!site||localStorage.getItem('role')!=='admin'||!Number.isFinite(saved.expires)||saved.expires<=Date.now()){dropStore(SESSION);return null;}
    if(saved.binding!==await siteBinding(site)){dropStore(SESSION);return null;}
    try{
      const data=await request('/admin/desktop/session',{token:saved.token});
      if(!data?.ok||!data.admin||Number(data.admin.id)!==subject(site)){dropStore(SESSION);throw Error('Сессия недействительна');}
      adminToken=saved.token;expires=saved.expires;loginUser=site;
      return {admin:data.admin,expiresInSeconds:Math.floor((expires-Date.now())/1000)};
    }catch(e){if(e.status===401||e.status===403)dropStore(SESSION);throw e;}
  }
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const requireSession=()=>{
    if(!adminToken||Date.now()>=expires||localStorage.getItem('role')!=='admin'||localStorage.getItem('token')!==loginUser){
      clear();throw Error('Сессия администратора завершена. Войдите заново.');
    }
    return adminToken;
  };
  function clear(){
    loginToken='';adminToken='';expires=0;loginUser='';files.clear();listeners.clear();dropStore(SESSION);
    cinemaFrame?.remove();cinemaFrame=null;
  }
  async function request(route,{method='GET',body,token,raw=false,timeout=30000}={}){
    if(!/^\/(?:admin\/|login$)/.test(route))throw Error('Недопустимый маршрут');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const response=await fetch(API+route,{method,headers:{Accept:'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':raw?'application/octet-stream':'application/json'})},body:body===undefined?undefined:raw?body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw Object.assign(Error(data.message||'HTTP '+response.status),{status:response.status});
      return data;
    }finally{clearTimeout(timer);}
  }
  const admin=(route,method='GET',body)=>request(route,{method,body,token:requireSession()});
  const number=id=>{const n=Number(id);if(!Number.isSafeInteger(n)||n<=0)throw Error('Некорректный ID');return n;};
  const exportId=id=>{if(!/^[a-f0-9]{64}$/.test(String(id)))throw Error('Некорректный архив');return id;};
  const notify=p=>{for(const fn of listeners)try{fn(p);}catch{}};
  const poll=async(status,record={name:'Видео',size:0})=>{
    const deadline=Date.now()+6*3600000;
    while(status?.processing&&status?.jobId&&status?.jobKey){
      requireSession();
      if(Date.now()>deadline)throw Error('Истекло время ожидания обработки.');
      await sleep(2000);
      if(!/^[a-f0-9-]{36}$/i.test(status.jobId))throw Error('Некорректное задание обработки');
      const next=await request('/admin/desktop/cinema/transcode/'+encodeURIComponent(status.jobId)+'?key='+encodeURIComponent(status.jobKey));
      if(next.status==='error')throw Error(next.error||'Ошибка подготовки видео');
      if(next.status==='ready'&&next.mediaUrl){status=next;break;}
      notify({name:record.name,loaded:record.size,total:record.size,percent:98,phase:next.stage,message:'Подготовка видео для плеера…'});
    }
    if(!status?.mediaUrl)throw Error('Сервер не вернул готовое видео');
    notify({name:record.name,loaded:record.size,total:record.size,percent:100,complete:true,message:'Видео готово.'});
    return status;
  };
  const pick=()=>new Promise(resolve=>{
    requireSession();
    const input=document.createElement('input');input.type='file';input.accept='video/*,.mkv,.mov,.avi,.m4v';input.hidden=true;
    document.body.append(input);
    let done=false;const finish=f=>{if(done)return;done=true;input.remove();if(!f){resolve(null);return;}const id=crypto.randomUUID();files.set(id,f);resolve({fileId:id,name:f.name,size:f.size,mimeType:f.type||'video/mp4'});};
    input.addEventListener('change',()=>finish(input.files?.[0]||null),{once:true});input.addEventListener('cancel',()=>finish(null),{once:true});input.click();
  });
  const api={
    restoreSession:restore,
    login:async credentials=>{
      clear();
      const siteToken=localStorage.getItem('token');
      if(!siteToken||localStorage.getItem('role')!=='admin')throw Error('Войдите на сайт с аккаунтом администратора.');
      const data=await request('/login',{method:'POST',body:{emailOrUsername:String(credentials?.emailOrUsername||'').trim(),password:String(credentials?.password||'')}});
      if(data?.user?.role!=='admin'||!data.token||!subject(siteToken)||subject(data.token)!==subject(siteToken))throw Error('Требуется роль администратора.');
      loginUser=siteToken;loginToken=data.token;return {user:data.user};
    },
    requestCode:()=>{if(!loginToken)throw Error('Сначала войдите.');return request('/admin/desktop/request-code',{method:'POST',token:loginToken,body:{}});},
    confirmCode:async p=>{
      if(!loginToken||localStorage.getItem('token')!==loginUser)throw Error('Сначала войдите.');
      const data=await request('/admin/desktop/confirm-code',{method:'POST',token:loginToken,body:{challengeId:p.challengeId,code:p.code}});
      if(!data.token||!data.admin)throw Error('Не получена защищённая сессия.');
      adminToken=data.token;expires=Date.now()+Number(data.expiresInSeconds||1800)*1000;loginToken='';
      await remember();return {admin:data.admin,expiresInSeconds:data.expiresInSeconds};
    },
    getGuestHistory:()=>admin('/admin/desktop/guest-history'),
    createGuestHistory:p=>admin('/admin/desktop/guest-history/create','POST',p),
    previewGuestHistory:p=>admin('/admin/desktop/guest-history/preview','POST',p),
    restoreGuestHistory:p=>admin('/admin/desktop/guest-history/restore','POST',p),
    exportGuestHistory:async id=>{if(!/^[a-f0-9-]{36}$/.test(String(id)))throw Error('Некорректный архив');const data=await admin('/admin/desktop/guest-history/'+id+'/export');const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='socialbird-guest-'+id+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);return {ok:true};},
    getGuestInvites:()=>admin('/admin/desktop/guest-invites'),
    createGuestInvite:p=>admin('/admin/desktop/guest-invites','POST',{label:p.label,hours:p.hours,sessionHours:p.sessionHours,maxUses:p.maxUses}),
    revokeGuestInvite:id=>{if(!/^[a-f0-9-]{36}$/.test(String(id)))throw Error('Некорректная ссылка');return admin('/admin/desktop/guest-invites/'+id,'DELETE');},
    revokeGuestAccount:id=>admin('/admin/desktop/guest-accounts/'+number(id),'DELETE'),
    getStats:()=>admin('/admin/desktop/stats'),
    getUsers:async q=>{const [users,removed]=await Promise.all([admin('/admin/v2/users?search='+encodeURIComponent(String(q||''))),admin('/admin/desktop/guest-removed')]);const ids=new Set((removed.ids||[]).map(Number));return {users:(Array.isArray(users)?users:[]).filter(u=>!ids.has(Number(u.id)))};},
    getAudit:()=>admin('/admin/desktop/audit?limit=120'),
    getPosts:()=>admin('/admin/posts'),
    setPostStatus:p=>admin('/admin/posts/'+number(p.id)+'/status','PATCH',{status:p.status}),
    deletePost:p=>admin('/admin/posts/'+number(p.id),'DELETE'),
    setBlocked:p=>admin('/admin/v2/users/'+number(p.id)+'/block',p.blocked?'POST':'DELETE',p.blocked?{reason:String(p.reason||'').slice(0,500)}:undefined),
    deleteUser:p=>p.guest?admin('/admin/desktop/guest-accounts/'+number(p.id)+'/remove','POST',{reason:String(p.reason||'Удалено администратором').slice(0,500)}):admin('/admin/v2/users/'+number(p.id),'DELETE',{reason:String(p.reason||'Удалено администратором').slice(0,500)}),
    setRole:p=>admin('/admin/desktop/users/'+number(p.id)+'/role','PATCH',{role:p.role}),
    getExportCode:()=>admin('/admin/exports/request-code','POST',{}),
    startExport:p=>admin('/admin/exports','POST',{kind:p.kind,challengeId:p.challengeId,code:p.code,password:p.password}),
    getExports:()=>admin('/admin/exports'),
    deleteExport:id=>admin('/admin/exports/'+exportId(id),'DELETE'),
    downloadExport:async id=>{
      const path='/admin/exports/'+exportId(id);
      const job=await admin(path);if(job.status!=='ready')throw Error('Архив не готов.');
      const ticket=await admin(path+'/ticket','POST',{});
      if(!/^\/admin\/exports\/download\/[a-f0-9]{64}$/.test(String(ticket.path)))throw Error('Недействительная ссылка.');
      const link=document.createElement('a');link.href=API+ticket.path;link.download='';link.rel='noreferrer';link.referrerPolicy='no-referrer';document.body.append(link);link.click();link.remove();
      return {ok:true,started:true};
    },
    getCinemaTitles:(f={})=>admin('/admin/desktop/cinema/titles?'+new URLSearchParams({q:String(f.q||''),type:String(f.type||'')})),
    getCinemaTitle:id=>admin('/admin/desktop/cinema/titles/'+number(id)),
    createCinemaTitle:p=>admin('/admin/desktop/cinema/titles','POST',p||{}),
    updateCinemaTitle:p=>admin('/admin/desktop/cinema/titles/'+number(p.id),'PATCH',p.data||{}),
    deleteCinemaTitle:id=>admin('/admin/desktop/cinema/titles/'+number(id),'DELETE'),
    addCinemaEpisode:p=>admin('/admin/desktop/cinema/titles/'+number(p.titleId)+'/episodes','POST',p.data||{}),
    updateCinemaEpisode:p=>admin('/admin/desktop/cinema/episodes/'+number(p.id),'PATCH',p.data||{}),
    deleteCinemaEpisode:id=>admin('/admin/desktop/cinema/episodes/'+number(id),'DELETE'),
    pickCinemaVideo:pick,
    uploadCinemaVideo:async id=>{
      const f=files.get(String(id));if(!f)throw Error('Выберите файл заново.');
      if(activeUploads)throw Error('Дождитесь завершения текущей загрузки.');
      activeUploads++;
      try{
        requireSession();const key=await fileKey(f),binding=String(subject(loginUser)),root='/admin/desktop/cinema/uploads';
        let saved=uploadRecord(key),started=null;
        if(saved?.binding===binding&&saved.uploadId){
          try{started=await admin(root+'/'+encodeURIComponent(saved.uploadId));}
          catch(e){if(e.status!==404&&e.status!==410)throw e;saveUpload(key,null);}
        }
        if(started?.result){
          const result=await poll(started.result,f);return result;
        }
        if(!started){
          started=await admin(root,'POST',{fileName:f.name,fileSize:f.size,mimeType:f.type||'video/mp4'});
          saveUpload(key,{binding,uploadId:started.uploadId});
        }
        const chunk=Number(started.chunkSize),count=Number(started.totalChunks);
        if(!Number.isSafeInteger(chunk)||chunk<=0||count!==Math.ceil(f.size/chunk)||!started.uploadId||started.fileSize!==undefined&&Number(started.fileSize)!==f.size)throw Error('Некорректная сессия загрузки');
        const base=root+'/'+encodeURIComponent(started.uploadId),received=new Set((started.receivedChunks||[]).filter(i=>Number.isSafeInteger(i)&&i>=0&&i<count));
        const sizeAt=i=>Math.min(chunk,f.size-i*chunk);
        let direct=Boolean(started.direct),renewing=null,lastRenew=0;
        const renew=async()=>{
          if(Date.now()-lastRenew<60000||expires-Date.now()>3600000)return;
          if(!renewing)renewing=(async()=>{
            try{const renewed=await admin(base+'/keepalive','POST',{});if(renewed.token){adminToken=renewed.token;expires=Date.now()+Number(renewed.expiresInSeconds)*1000;await remember();lastRenew=Date.now();}}
            catch(e){if(e.status!==409)throw e;}
          })().finally(()=>{renewing=null;});
          return renewing;
        };
        const sendPart=async(i,part)=>{
          await renew();
          if(direct){
            const signed=await admin(base+'/parts/'+i+'/url');
            if(signed.direct&&signed.url&&new URL(signed.url).protocol==='https:'){
              const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),600000);
              try{const response=await fetch(signed.url,{method:'PUT',body:part,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal});if(response.ok)return;}catch{}finally{clearTimeout(timer);}
            }
            direct=false;
          }
          await request(base+'/chunks/'+i,{method:'PUT',body:part,raw:true,token:requireSession(),timeout:600000});
        };
        let next=0,loaded=[...received].reduce((n,i)=>n+sizeAt(i),0),initial=loaded,start=performance.now(),stopped=false;
        const progress=()=>{
          const speed=(loaded-initial)/Math.max(1,(performance.now()-start)/1000),eta=speed>0?(f.size-loaded)/speed:0;
          notify({fileId:id,name:f.name,loaded,total:f.size,percent:Math.min(95,Math.round(loaded/f.size*95)),speedBytesPerSecond:speed,etaSeconds:eta,resumed:initial>0});
        };
        progress();
        const worker=async()=>{while(!stopped&&next<count){
          const i=next++;if(received.has(i))continue;
          const part=f.slice(i*chunk,Math.min(f.size,(i+1)*chunk));let last;
          for(let attempt=0;attempt<5;attempt++){
            try{await sendPart(i,part);last=null;break;}
            catch(e){last=e;if([400,401,403,404,413,507].includes(e.status))break;if(attempt<4)await sleep(Math.min(10000,500*2**attempt));}
          }
          if(last){stopped=true;throw last;}loaded+=part.size;progress();
        }};
        const results=await Promise.allSettled(Array.from({length:Math.min(6,count)},worker));const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
        await renew();notify({name:f.name,loaded:f.size,total:f.size,percent:98,phase:'s3-complete',message:'ООХ завершает multipart-загрузку…'});
        const completed=await request(base+'/complete',{method:'POST',body:{},token:requireSession(),timeout:900000});
        if(completed.storage!=='s3')throw Error('ООХ не подтвердило завершение загрузки.');
        const result=await poll(completed,f);return result;
      }finally{activeUploads--;}
    },
    normalizeExistingCinemaVideo:async p=>poll(await admin('/admin/desktop/cinema/normalize-existing','POST',{mediaUrl:p.mediaUrl}),{name:p.name||'Видео',size:0}),
    onCinemaUploadProgress:callback=>{listeners.add(callback);return()=>listeners.delete(callback);},
    openCinemaManager:()=>{
      requireSession();if(cinemaFrame)return {opened:true};
      const overlay=document.createElement('section');overlay.className='web-cinema-overlay';
      const close=document.createElement('button');close.type='button';close.className='secondary web-cinema-close';close.textContent='← Вернуться в админку';
      const frame=document.createElement('iframe');frame.title='Библиотека C-Party';frame.src='./cinema.html';frame.referrerPolicy='no-referrer';
      overlay.append(close,frame);document.body.append(overlay);cinemaFrame=overlay;
      close.onclick=()=>{if(activeUploads&&!window.confirm('Загрузка ещё идёт. При закрытии окна может потребоваться снова выбрать этот же файл. Закрыть?'))return;overlay.remove();cinemaFrame=null;listeners.clear();};return {opened:true};
    },
    logout:async()=>{clear();dropStore(UPLOADS);},
    openSite:()=>{window.top.location.href='https://socialbird.ru/';}
  };
  Object.defineProperty(window,'socialBirdAdmin',{value:Object.freeze(api),writable:false,configurable:false});
  window.addEventListener('storage',e=>{if(e.key==='token'||e.key==='role'){if(loginUser&&localStorage.getItem('token')!==loginUser||localStorage.getItem('role')!=='admin'){clear();location.reload();}}});
  window.addEventListener('pagehide',()=>{files.clear();listeners.clear();});
  window.addEventListener('beforeunload',event=>{if(activeUploads){event.preventDefault();event.returnValue='';}});
})();
