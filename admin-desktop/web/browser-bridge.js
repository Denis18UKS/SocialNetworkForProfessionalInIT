/* Browser adapter for the same renderer shipped in the desktop installer.
   Administrative session is memory-only and requires the existing email 2FA. */
(() => {
  'use strict';
  const API = 'https://api.socialbird.ru';
  let loginToken='', adminToken='', expires=0, loginUser='', cinemaFrame=null;
  const files=new Map(), listeners=new Set();
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const requireSession=()=>{
    if(!adminToken||Date.now()>=expires||localStorage.getItem('role')!=='admin'||localStorage.getItem('token')!==loginUser){
      clear();throw Error('Сессия администратора завершена. Войдите заново.');
    }
    return adminToken;
  };
  function clear(){
    loginToken='';adminToken='';expires=0;loginUser='';files.clear();listeners.clear();
    cinemaFrame?.remove();cinemaFrame=null;
  }
  async function request(route,{method='GET',body,token,raw=false,timeout=30000}={}){
    if(!/^\/(?:admin\/|login$)/.test(route))throw Error('Недопустимый маршрут');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const response=await fetch(API+route,{method,headers:{Accept:'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':raw?'application/octet-stream':'application/json'})},body:body===undefined?undefined:raw?body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw Error(data.message||'HTTP '+response.status);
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
    login:async credentials=>{
      clear();
      const siteToken=localStorage.getItem('token');
      if(!siteToken||localStorage.getItem('role')!=='admin')throw Error('Войдите на сайт с аккаунтом администратора.');
      const data=await request('/login',{method:'POST',body:{emailOrUsername:String(credentials?.emailOrUsername||'').trim(),password:String(credentials?.password||'')}});
      if(data?.user?.role!=='admin'||!data.token)throw Error('Требуется роль администратора.');
      loginUser=siteToken;loginToken=data.token;return {user:data.user};
    },
    requestCode:()=>{if(!loginToken)throw Error('Сначала войдите.');return request('/admin/desktop/request-code',{method:'POST',token:loginToken,body:{}});},
    confirmCode:async p=>{
      if(!loginToken||localStorage.getItem('token')!==loginUser)throw Error('Сначала войдите.');
      const data=await request('/admin/desktop/confirm-code',{method:'POST',token:loginToken,body:{challengeId:p.challengeId,code:p.code}});
      if(!data.token||!data.admin)throw Error('Не получена защищённая сессия.');
      adminToken=data.token;expires=Date.now()+Number(data.expiresInSeconds||1800)*1000;loginToken='';
      return {admin:data.admin,expiresInSeconds:data.expiresInSeconds};
    },
    getGuestInvites:()=>admin('/admin/desktop/guest-invites'),
    createGuestInvite:p=>admin('/admin/desktop/guest-invites','POST',{label:p.label,hours:p.hours,sessionHours:p.sessionHours,maxUses:p.maxUses}),
    revokeGuestInvite:id=>{if(!/^[a-f0-9-]{36}$/.test(String(id)))throw Error('Некорректная ссылка');return admin('/admin/desktop/guest-invites/'+id,'DELETE');},
    revokeGuestAccount:id=>admin('/admin/desktop/guest-accounts/'+number(id),'DELETE'),
    getStats:()=>admin('/admin/desktop/stats'),
    getUsers:async q=>({users:await admin('/admin/v2/users?search='+encodeURIComponent(String(q||'')))}),
    getAudit:()=>admin('/admin/desktop/audit?limit=120'),
    getPosts:()=>admin('/admin/posts'),
    setPostStatus:p=>admin('/admin/posts/'+number(p.id)+'/status','PATCH',{status:p.status}),
    deletePost:p=>admin('/admin/posts/'+number(p.id),'DELETE'),
    setBlocked:p=>admin('/admin/v2/users/'+number(p.id)+'/block',p.blocked?'POST':'DELETE',p.blocked?{reason:String(p.reason||'').slice(0,500)}:undefined),
    deleteUser:p=>admin('/admin/v2/users/'+number(p.id),'DELETE',{reason:String(p.reason||'Удалено администратором').slice(0,500)}),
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
      const root='/admin/desktop/cinema/uploads';
      const started=await admin(root,'POST',{fileName:f.name,fileSize:f.size,mimeType:f.type||'video/mp4'});
      const chunk=Number(started.chunkSize),count=Number(started.totalChunks);
      if(!Number.isSafeInteger(chunk)||chunk<=0||count!==Math.ceil(f.size/chunk)||!started.uploadId)throw Error('Некорректная сессия загрузки');
      const base=root+'/'+encodeURIComponent(started.uploadId);let next=0,loaded=0;
      const worker=async()=>{while(next<count){const i=next++,part=f.slice(i*chunk,Math.min(f.size,(i+1)*chunk));let last;
        for(let attempt=0;attempt<3;attempt++){try{await request(base+'/chunks/'+i,{method:'PUT',body:part,raw:true,token:requireSession(),timeout:120000});last=null;break;}catch(e){last=e;if(attempt<2)await sleep(350*(attempt+1));}}
        if(last)throw last;loaded+=part.size;notify({fileId:id,name:f.name,loaded,total:f.size,percent:Math.min(95,Math.round(loaded/f.size*95))});
      }};
      const results=await Promise.allSettled(Array.from({length:Math.min(4,count)},worker));const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
      const result=await poll(await request(base+'/complete',{method:'POST',body:{},token:requireSession(),timeout:180000}),f);files.delete(String(id));return result;
    },
    normalizeExistingCinemaVideo:async p=>poll(await admin('/admin/desktop/cinema/normalize-existing','POST',{mediaUrl:p.mediaUrl}),{name:p.name||'Видео',size:0}),
    onCinemaUploadProgress:callback=>{listeners.add(callback);return()=>listeners.delete(callback);},
    openCinemaManager:()=>{
      requireSession();if(cinemaFrame)return {opened:true};
      const overlay=document.createElement('section');overlay.className='web-cinema-overlay';
      const close=document.createElement('button');close.type='button';close.className='secondary web-cinema-close';close.textContent='← Вернуться в админку';
      const frame=document.createElement('iframe');frame.title='Библиотека C-Party';frame.src='./cinema.html';frame.referrerPolicy='no-referrer';
      overlay.append(close,frame);document.body.append(overlay);cinemaFrame=overlay;
      close.onclick=()=>{overlay.remove();cinemaFrame=null;listeners.clear();};return {opened:true};
    },
    logout:async()=>clear(),
    openSite:()=>{window.top.location.href='https://socialbird.ru/';}
  };
  Object.defineProperty(window,'socialBirdAdmin',{value:Object.freeze(api),writable:false,configurable:false});
  window.addEventListener('storage',e=>{if(e.key==='token'||e.key==='role'){if(loginUser&&localStorage.getItem('token')!==loginUser||localStorage.getItem('role')!=='admin'){clear();location.reload();}}});
  window.addEventListener('pagehide',clear);
})();
