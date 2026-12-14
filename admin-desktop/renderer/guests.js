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
   '<div class="panel"><h3>Гостевые аккаунты</h3><div class="table-wrap"><table class="table"><thead><tr><th>Ник</th><th>GitHub (не подтверждён)</th><th>Доступ до</th><th>Статус</th><th>Действия</th></tr></thead><tbody>'+(guests||'<tr><td colspan="5" class="empty">Нет гостей</td></tr>')+'</tbody></table></div></div>';
 }
 function bind(state,api,redraw){
  const run=async fn=>{if(state.busy)return;state.busy=true;state.error='';state.notice='';redraw();try{await fn();state.guestData=await api.getGuestInvites();}catch(e){state.error=e.message||String(e);}finally{state.busy=false;redraw();}};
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
