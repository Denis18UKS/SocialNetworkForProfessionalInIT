/* Shared guest invitation panel for web and Windows administration. */
(function(){
 'use strict';
 const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
 const dt=v=>new Date(Number(v)*1000).toLocaleString('ru-RU');
 const flag=v=>Number(v)!==0;
 function render(state){
  const data=state.guestData||{invites:[],guests:[]};
  const invites=data.invites.map(i=>{
   const live=!flag(i.revoked)&&Number(i.expires)*1000>Date.now(),left=Math.max(0,Number(i.max_uses)-Number(i.used));
   return '<tr><td><strong>'+esc(i.label)+'</strong><div class="subtle">'+esc(i.id)+'</div></td><td>'+esc(dt(i.expires))+'</td><td>'+esc(i.session_seconds/3600)+' ч</td><td>'+esc(i.used)+' / '+esc(i.max_uses)+'</td><td>'+(live?left?'Активна':'Исчерпана':flag(i.revoked)?'Отозвана':'Истекла')+'</td><td>'+(live?'<button class="secondary guest-revoke-invite" data-id="'+esc(i.id)+'">Отозвать</button>':'—')+'</td></tr>';
  }).join('');
  const guests=data.guests.map(g=>'<tr><td>'+esc(g.nickname)+' <span class="badge">Гость</span><div class="subtle">#'+esc(g.user_id)+'</div></td><td>'+esc(g.github_name||'—')+'</td><td>'+esc(dt(g.expires))+'</td><td>'+esc(flag(g.converted)?'Обычный аккаунт':g.active?'Активен':'Неактивен')+'</td><td>'+(g.active?'<button class="secondary guest-revoke-user" data-id="'+esc(g.user_id)+'">Завершить доступ</button>':'—')+'</td></tr>').join('');
  return '<div class="panel stack"><h3>Создать закрытое приглашение</h3><p class="muted">Ссылка даёт временный доступ без почты и пароля. Срок сессии не превышает срок действия приглашения.</p><form id="guest-create-form" class="stack"><div class="field"><label for="guest-label">Название</label><input id="guest-label" required maxlength="100" placeholder="Например, студенческое тестирование"/></div><div class="field"><label for="guest-hours">Срок действия ссылки, часов (1–720)</label><input id="guest-hours" type="number" min="1" max="720" value="168" required/></div><div class="field"><label for="guest-session-hours">Максимальная длительность сессии, часов</label><input id="guest-session-hours" type="number" min="1" max="720" value="24" required/></div><div class="field"><label for="guest-max-uses">Количество активаций (1–1000)</label><input id="guest-max-uses" type="number" min="1" max="1000" value="10" required/></div><button class="primary" type="submit" '+(state.busy?'disabled':'')+'>Создать приглашение</button></form>'+
   (state.guestInviteUrl?'<div class="stack"><label for="guest-created-link">Ссылка доступна только сейчас — скопируйте её</label><input id="guest-created-link" readonly value="'+esc(state.guestInviteUrl)+'"/><button class="secondary" id="guest-copy-link">Копировать ссылку</button></div>':'')+'</div>'+
   '<div class="panel"><h3>Приглашения</h3><div class="table-wrap"><table class="table"><thead><tr><th>Название</th><th>Действует до</th><th>Сессия</th><th>Активации</th><th>Статус</th><th>Действия</th></tr></thead><tbody>'+(invites||'<tr><td colspan="6" class="empty">Нет приглашений</td></tr>')+'</tbody></table></div></div>'+
   '<div class="panel"><h3>Гостевые аккаунты</h3><div class="table-wrap"><table class="table"><thead><tr><th>Ник</th><th>GitHub (не подтверждён)</th><th>Доступ до</th><th>Статус</th><th>Действия</th></tr></thead><tbody>'+(guests||'<tr><td colspan="5" class="empty">Нет гостей</td></tr>')+'</tbody></table></div></div>'+historyPanel(state,data);
 }

 function historyPanel(state,data){
  const h=state.guestHistory||{},archives=h.archives||[],p=h.preview;
  return '<div class="panel stack"><h3>Архивы гостевых переписок</h3><p class="muted">Сохранение и перенос на постоянный аккаунт. Архив содержит личную переписку; храните экспорт в защищённом месте. Вложения сохраняются ссылками на файлы.</p>'+
   '<div class="field"><label>Создать архив гостя</label><select id="gh-guest"><option value="">Выберите гостя</option>'+data.guests.filter(g=>!flag(g.converted)).map(g=>'<option value="'+esc(g.user_id)+'">'+esc(g.nickname)+' (#'+esc(g.user_id)+')</option>').join('')+'</select><button class="primary" id="gh-save">Сохранить архив</button></div>'+
   '<button class="secondary" id="gh-refresh">Обновить список архивов</button>'+
   '<div class="field"><label>Архив на сервере</label><select id="gh-archive"><option value="">Выберите архив</option>'+archives.map(a=>'<option value="'+esc(a.id)+'" '+(a.id===h.archiveId?'selected':'')+'>'+esc(a.nickname)+' (#'+esc(a.guest_id)+') · '+esc(a.message_count)+' сообщ. · '+esc(new Date(a.created_at).toLocaleString('ru-RU'))+'</option>').join('')+'</select><button class="secondary" id="gh-export" '+(!h.archiveId?'disabled':'')+'>Экспорт JSON</button></div>'+
   '<div class="field"><label>Или загрузите ранее экспортированный архив</label><input id="gh-import" type="file" accept=".json,application/json"/>'+(h.envelope?'<span class="badge">Файл выбран</span>':'')+'</div>'+
   '<div class="field"><label>Целевой зарегистрированный аккаунт — ID пользователя</label><input id="gh-target" type="number" min="1" value="'+esc(h.targetId||'')+'" placeholder="ID постоянного аккаунта"/></div>'+
   '<button class="secondary" id="gh-preview">Предпросмотр переноса</button>'+
   (p?'<div class="panel stack"><h4>Проверка переноса: '+esc(p.nickname)+' → '+esc(p.targetName)+' (#'+esc(p.targetId)+')</h4><p>Доступно для восстановления: '+esc(p.count)+' сообщений</p>'+p.dialogs.map(d=>'<div class="subtle">'+esc(d.name)+' · '+esc(d.count)+' · '+esc(d.skip|| (d.merge?'Объединение':'Новый диалог'))+'</div>').join('')+p.limitations.map(t=>'<div class="subtle">'+esc(t)+'</div>').join('')+
   '<button class="secondary" id="gh-consent" '+(!p.count?'disabled':'')+'>Отправить код согласия на почту владельца</button>'+
   (h.challenge?'<form class="stack" id="gh-restore"><div class="field"><label>Код из письма владельца (6 цифр)</label><input id="gh-code" required pattern="[0-9]{6}" maxlength="6" inputmode="numeric"/></div><div class="field"><label>Основание подтверждения личности</label><input id="gh-reason" required minlength="10" maxlength="500" placeholder="Как проверена принадлежность гостевой истории"/></div><label><input type="checkbox" id="gh-verified" required/> Я проверил принадлежность гостевого и постоянного аккаунтов одному человеку</label><button class="primary" type="submit">Восстановить переписку</button></form>':'')+'</div>':'')+
   '</div>';
 }
 function bindHistory(state,api,redraw,run){
  const h=state.guestHistory||=( {archives:[]} );
  const source=()=>h.envelope?{envelope:h.envelope}:{archiveId:h.archiveId};
  const getTarget=()=>Number(document.getElementById('gh-target')?.value);
  const reset=()=>{h.preview=null;h.challenge=null;};
  const load=async()=>{h.archives=await api.getGuestHistory();};
  document.getElementById('gh-refresh')?.addEventListener('click',()=>void run(load));
  document.getElementById('gh-save')?.addEventListener('click',()=>{const guestId=Number(document.getElementById('gh-guest')?.value);if(!guestId)return;void run(async()=>{const a=await api.createGuestHistory({guestId});await load();h.archiveId=a.id;h.envelope=null;reset();state.notice='Архив сохранён: '+a.messages+' сообщений.';});});
  document.getElementById('gh-archive')?.addEventListener('change',e=>{h.archiveId=e.target.value;h.envelope=null;reset();redraw();});
  document.getElementById('gh-target')?.addEventListener('input',e=>{h.targetId=Number(e.target.value)||'';reset();});
  document.getElementById('gh-import')?.addEventListener('change',async e=>{const f=e.target.files?.[0];if(!f)return;try{if(f.size>1900000)throw Error('Архив слишком большой');const parsed=JSON.parse(await f.text());if(parsed.format!=='socialbird.guest-history.v1')throw Error('Неизвестный формат архива');h.envelope=parsed;h.archiveId='';reset();state.notice='Архив выбран; подпись проверит сервер.';redraw();}catch(e){state.error=e.message;redraw();}});
  document.getElementById('gh-export')?.addEventListener('click',()=>{if(h.archiveId)void run(async()=>{const out=await api.exportGuestHistory(h.archiveId);if(!out?.cancelled)state.notice='Архив экспортирован.';});});
  document.getElementById('gh-preview')?.addEventListener('click',()=>{const targetId=getTarget();if(!targetId||(!h.archiveId&&!h.envelope)){state.error='Выберите архив и укажите ID аккаунта';redraw();return;}h.targetId=targetId;reset();void run(async()=>{h.preview=await api.previewGuestHistory({...source(),targetId});});});
  document.getElementById('gh-consent')?.addEventListener('click',()=>{if(!h.preview||getTarget()!==h.preview.targetId)return;void run(async()=>{const c=await api.consentGuestHistory({...source(),targetId:h.targetId});h.challenge=c.challenge;state.notice='Код согласия отправлен владельцу.';});});
  document.getElementById('gh-restore')?.addEventListener('submit',async e=>{e.preventDefault();const p=h.preview,code=document.getElementById('gh-code').value,reason=document.getElementById('gh-reason').value.trim(),verifiedOwnership=document.getElementById('gh-verified').checked;if(!p||getTarget()!==p.targetId||!h.challenge||!verifiedOwnership)return;if(!await window.SBDialog.confirm('Перенести доступную историю на аккаунт '+p.targetName+' (#'+p.targetId+')? Проверьте владельца аккаунта.'))return;void run(async()=>{const result=await api.restoreGuestHistory({...source(),targetId:p.targetId,challenge:h.challenge,code,reason,verifiedOwnership});reset();state.notice='Перенесено: '+result.moved+'; восстановлено: '+result.restored+'; дубликаты: '+result.duplicates+'; пропущено: '+result.skipped+'.';});});
 }

 function bind(state,api,redraw){
  const run=async fn=>{if(state.busy)return;state.busy=true;state.error='';state.notice='';redraw();try{await fn();state.guestData=await api.getGuestInvites();}catch(e){state.error=e.message||String(e);}finally{state.busy=false;redraw();}};
  bindHistory(state,api,redraw,run);
  document.getElementById('guest-create-form')?.addEventListener('submit',e=>{
   e.preventDefault();const label=document.getElementById('guest-label').value.trim(),hours=Number(document.getElementById('guest-hours').value),sessionHours=Number(document.getElementById('guest-session-hours').value),maxUses=Number(document.getElementById('guest-max-uses').value);
   if(sessionHours>hours){state.error='Срок гостевой сессии не может превышать срок ссылки.';redraw();return;}
   void run(async()=>{const r=await api.createGuestInvite({label,hours,sessionHours,maxUses});state.guestInviteUrl=r.url;state.notice='Приглашение создано.';});
  });
  document.getElementById('guest-copy-link')?.addEventListener('click',async()=>{
   const field=document.getElementById('guest-created-link');if(!field)return;
   try{await navigator.clipboard.writeText(field.value);state.notice='Ссылка скопирована.';redraw();}catch{field.focus();field.select();state.notice='Скопируйте выделенную ссылку вручную.';}
  });
  document.querySelectorAll('.guest-revoke-invite').forEach(button=>button.addEventListener('click',async()=>{if(await window.SBDialog.confirm('Отозвать ссылку и завершить все её временные сессии?'))void run(async()=>{await api.revokeGuestInvite(button.dataset.id);state.guestInviteUrl='';state.notice='Приглашение отозвано.';});}));
  document.querySelectorAll('.guest-revoke-user').forEach(button=>button.addEventListener('click',async()=>{if(await window.SBDialog.confirm('Завершить доступ этого гостя?'))void run(async()=>{await api.revokeGuestAccount(Number(button.dataset.id));state.notice='Гостевой доступ завершён.';});}));
 }
 window.SBGuestAdmin=Object.freeze({render,bind});
})();
