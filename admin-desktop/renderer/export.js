(() => {
  const api=window.socialBirdAdmin;
  let active=null,timer=0;
  const labels={database:'База данных',site:'Файлы сайта',configuration:'Конфигурация',s3:'Объектное хранилище',done:'Готово',error:'Ошибка'};
  const el=(tag,text,klass)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(klass)n.className=klass;return n;};
  function mount(panel){
    let challenge='',busy=false;
    panel.className='panel';
    panel.innerHTML='<h3>Резервное копирование</h3><p class="muted">AES-256 ZIP. Код отправляется на email администратора. Пароль архива сохраните отдельно.</p><div class="toolbar"><select id="export-kind"><option value="db">База данных (SQL в ZIP)</option><option value="full">Полная копия сайта</option></select><button class="secondary" id="export-code">Получить код</button></div><div class="toolbar"><input id="export-otp" placeholder="Код из письма" maxlength="6" inputmode="numeric" autocomplete="one-time-code"><input id="export-password" type="password" placeholder="Пароль ZIP, от 16 символов" minlength="16" maxlength="128" autocomplete="new-password"><button class="primary" id="export-start">Создать архив</button></div><p id="export-message" class="muted" role="status"></p><div id="export-jobs"></div>';
    const get=id=>panel.querySelector('#'+id),message=x=>{get('export-message').textContent=String(x||'');};
    async function run(fn){if(busy)return;busy=true;const controls=[...panel.querySelectorAll('button,input,select')];controls.forEach(x=>x.disabled=true);try{await fn();}catch(e){message(e.message||'Ошибка экспорта');}finally{busy=false;controls.forEach(x=>x.disabled=false);void refresh();}}
    async function refresh(){if(busy||!panel.isConnected)return;try{
      const data=await api.getExports();if(!panel.isConnected||busy)return;
      const list=get('export-jobs');list.replaceChildren();
      for(const j of data.jobs||[]){
        if(!/^[a-f0-9]{64}$/.test(String(j.id)))continue;
        const row=el('div','','panel');row.append(el('strong',(j.kind==='db'?'База данных':'Полная копия')+' · '+(labels[j.stage]||j.stage)));
        if(j.status==='running'){row.append(el('p',Number(j.total)>0?Math.floor(Number(j.done)/Number(j.total)*100)+'% видео':'Подготовка архива…','muted'));const p=el('progress');if(j.total>0){p.max=Number(j.total);p.value=Number(j.done);}row.append(p);}
        if(j.status==='ready'){row.append(el('p',(Number(j.size)/1048576).toFixed(2)+' МиБ'));const b=el('button','Скачать ZIP','secondary');b.onclick=()=>run(async()=>{const r=await api.downloadExport(j.id);if(r.ok)message(r.started?'Скачивание архива начато.':'Архив сохранён.');});row.append(b);}
        if(j.error)row.append(el('p',j.error,'muted'));
        if(j.status!=='running'){const b=el('button','Удалить','ghost');b.onclick=()=>run(async()=>{await api.deleteExport(j.id);message('Архив удалён.');});row.append(b);}
        list.append(row);
      }
      if(!list.children.length)list.append(el('p','Нет готовых или выполняющихся экспортов.','muted'));
    }catch(e){if(panel.isConnected)get('export-jobs').textContent=e.message||'Экспорт недоступен.';}}
    get('export-code').onclick=()=>run(async()=>{const r=await api.getExportCode();challenge=r.challengeId;message('Код отправлен на email.');});
    get('export-start').onclick=()=>run(async()=>{const code=get('export-otp'),password=get('export-password'),kind=get('export-kind');if(!challenge||!/^\d{6}$/.test(code.value)||password.value.length<16)throw Error('Получите код и введите пароль от 16 символов.');try{await api.startExport({kind:kind.value,challengeId:challenge,code:code.value,password:password.value});challenge='';code.value='';message('Архив формируется.');}finally{password.value='';}});
    void refresh();timer=setInterval(()=>void refresh(),3000);
  }
  function reconcile(){const panel=document.getElementById('sb-export-panel');if(panel===active)return;clearInterval(timer);active=panel;if(panel)mount(panel);}
  new MutationObserver(reconcile).observe(document.body,{childList:true,subtree:true});reconcile();
})();