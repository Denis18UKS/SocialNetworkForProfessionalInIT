/* Shared accessible dropdowns for desktop and web. Keep existing select values,
   validation and change listeners; only replace their visible controls. */
(() => {
 'use strict';
 const controls=new Map();let active=null,serial=0;
 function close(focus=false){
  if(!active)return;
  const c=active;active=null;c.menu.remove();c.button.setAttribute('aria-expanded','false');c.button.removeAttribute('aria-activedescendant');
  if(focus&&c.button.isConnected&&!c.button.disabled)c.button.focus();
 }
 function sync(c){
  const s=c.select;const selected=s.selectedOptions[0];
  c.label.textContent=selected?.textContent?.trim()||'Выберите…';
  c.button.disabled=s.disabled||!!s.closest('fieldset:disabled');
  if(c.button.disabled&&active===c)close();
 }
 function position(c){
  const r=c.button.getBoundingClientRect();
  if(!r.width||r.bottom<0||r.top>innerHeight){close();return;}
  const width=Math.min(Math.max(r.width,180),innerWidth-16);
  c.menu.style.width=width+'px';
  c.menu.style.left=Math.max(8,Math.min(r.left,innerWidth-width-8))+'px';
  const below=innerHeight-r.bottom-12,above=r.top-12;
  const upward=below<180&&above>below;
  const max=Math.max(60,Math.min(280,upward?above:below));
  c.menu.style.maxHeight=max+'px';
  c.menu.style.top=upward?Math.max(8,r.top-Math.min(c.menu.scrollHeight,max)-5)+'px':(r.bottom+5)+'px';
 }
 function highlight(c,i,scroll=true){
  if(!c.items.length)return;
  c.index=Math.max(0,Math.min(i,c.items.length-1));
  c.items.forEach((item,n)=>item.classList.toggle('sb-option-active',n===c.index));
  c.button.setAttribute('aria-activedescendant',c.items[c.index].id);
  if(scroll)c.items[c.index].scrollIntoView({block:'nearest'});
 }
 function choose(c,i){
  const entry=c.entries[i];if(!entry||entry.option.disabled||c.select.disabled)return;
  const changed=c.select.selectedIndex!==entry.index;
  c.select.selectedIndex=entry.index;sync(c);close(true);
  if(changed){c.select.dispatchEvent(new Event('input',{bubbles:true}));c.select.dispatchEvent(new Event('change',{bubbles:true}));}
 }
 function open(c,initial){
  if(c.button.disabled)return;
  close();active=c;c.menu.replaceChildren();
  c.entries=Array.from(c.select.options).map((option,index)=>({option,index})).filter(x=>!x.option.hidden&&!x.option.disabled&&!x.option.parentElement?.disabled);
  c.items=c.entries.map(({option,index},i)=>{
   const item=document.createElement('div');item.className='sb-select-option';item.id=c.menu.id+'-'+i;item.setAttribute('role','option');item.setAttribute('aria-selected',String(index===c.select.selectedIndex));
   const label=document.createElement('span');label.textContent=option.textContent;const check=document.createElement('span');check.className='sb-select-check';check.textContent=index===c.select.selectedIndex?'✓':'';item.append(label,check);
   item.addEventListener('pointermove',()=>highlight(c,i,false));item.addEventListener('mousedown',e=>e.preventDefault());item.addEventListener('click',()=>choose(c,i));return item;
  });
  if(!c.items.length){close();return;}
  c.menu.append(...c.items);document.body.append(c.menu);c.button.setAttribute('aria-expanded','true');position(c);
  const selected=c.entries.findIndex(x=>x.index===c.select.selectedIndex);
  highlight(c,initial==='last'?c.items.length-1:initial==='first'?0:Math.max(0,selected));
 }
 function enhance(s){
  if(controls.has(s)||s.multiple||s.size>1)return;
  const label=document.createElement('span');label.className='sb-select-value';
  const arrow=document.createElement('span');arrow.className='sb-select-arrow';arrow.setAttribute('aria-hidden','true');
  const button=document.createElement('button');button.type='button';button.className='sb-select-trigger';button.setAttribute('role','combobox');button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');
  const name=s.getAttribute('aria-label')||s.labels?.[0]?.textContent?.trim()||s.parentElement?.querySelector('label')?.textContent?.trim()||({'export-kind':'Тип резервной копии','cinema-type':'Тип содержимого','title-type':'Тип карточки'}[s.id])||(s.classList.contains('role-select')?'Роль пользователя':'Выбор');
  button.setAttribute('aria-label',name);button.append(label,arrow);
  const menu=document.createElement('div');menu.className='sb-select-menu';menu.id='sb-select-list-'+(++serial);menu.setAttribute('role','listbox');menu.setAttribute('aria-label',name);button.setAttribute('aria-controls',menu.id);
  const c={select:s,button,label,menu,entries:[],items:[],index:0};controls.set(s,c);
  s.classList.add('sb-native-select');s.setAttribute('aria-hidden','true');s.tabIndex=-1;s.after(button);sync(c);
  s.addEventListener('change',()=>sync(c));
  button.addEventListener('click',()=>active===c?close():open(c));
  button.addEventListener('keydown',e=>{
   const isOpen=active===c;
   if(e.key==='Escape'&&isOpen){e.preventDefault();e.stopPropagation();close(true);return;}
   if(e.key==='Tab'){close();return;}
   if(['ArrowDown','ArrowUp','Home','End','Enter',' '].includes(e.key)){
    e.preventDefault();
    if(!isOpen){open(c,e.key==='Home'?'first':e.key==='End'?'last':undefined);return;}
    if(e.key==='Enter'||e.key===' '){choose(c,c.index);return;}
    highlight(c,e.key==='Home'?0:e.key==='End'?c.items.length-1:c.index+(e.key==='ArrowDown'?1:-1));return;
   }
   if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
    if(!isOpen)open(c);
    if(active!==c)return;
    const letter=e.key.toLocaleLowerCase('ru');const i=c.entries.findIndex(x=>x.option.textContent.trim().toLocaleLowerCase('ru').startsWith(letter));
    if(i>=0){e.preventDefault();highlight(c,i);}
   }
  });
 }
 function reconcile(){
  for(const [s,c] of controls){if(!s.isConnected){if(active===c)close();controls.delete(s);}else sync(c);}
  document.querySelectorAll('select').forEach(enhance);
 }
 document.addEventListener('pointerdown',e=>{if(active&&!active.button.contains(e.target)&&!active.menu.contains(e.target))close();},true);
 window.addEventListener('resize',()=>{if(active)position(active);});
 window.addEventListener('scroll',e=>{if(active&&!active.menu.contains(e.target))position(active);},true);
 // Rendering is frequently replaced by the existing desktop renderer. Rebuild only new selects.
 new MutationObserver(records=>{
  if(records.some(r=>r.type==='attributes'&&r.target.matches?.('select,fieldset,option')||r.type==='childList'&&[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&(n.matches('select,option')||n.querySelector('select')))))reconcile();
 }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','selected','hidden']});
 reconcile();
})();
