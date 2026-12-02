/* Shared markers: a signed-in member shares their own markers of chosen types (one zone or all zones) through a
   link; people who add the link see them on their map with a ring, read-only, and follow the owner's changes.
   The packs live in the shared_packs table; what a member added is their own notes row '#shared-packs', read with
   their notes (no extra request), so a map load asks for shared markers only when an added pack covers that map.
   Visitors who are not signed in keep what they added in this browser instead ('mnmaps-shared-packs'); it moves to
   their account when they sign in.
   Shared markers never join anyone's own notes, never count toward the note limit and cannot be sent for review. */
'use strict';
window.atlasPacks=(()=>{
 const ROW='#shared-packs',MAX=30,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,pendingKey='mnmaps-pending-pack',localKey='mnmaps-shared-packs';
 let account=null,adapter=null,ready=false,subs=null,subsReadable=true,loaded={scope:'',at:0,key:'',packs:new Map()},busy=null,linkShown=false,packFilter='';
 const scopeOf=c=>c.id+'-'+c.tileRevision,here=()=>config&&!config.zonesFile?scopeOf(config):'';
 const noteMaps=()=>(registry?.maps||[]).filter(c=>!c.zonesFile&&c.tileRevision),mapTitle=id=>(registry?.maps||[]).find(c=>c.id===id)?.title||id;
 const validSub=s=>s&&typeof s==='object'&&!Array.isArray(s)&&typeof s.id==='string'&&uuid.test(s.id)&&typeof s.on==='boolean'&&typeof s.name==='string'&&s.name.length<=60
  &&(s.zone===null||typeof s.zone==='string'&&/^[a-z0-9-]{1,80}$/.test(s.zone))&&(s.owner===undefined||typeof s.owner==='string'&&s.owner.length<=80);
 const readSubs=notes=>{if(!Array.isArray(notes)||notes.length>MAX||!notes.every(validSub)||new Set(notes.map(s=>s.id)).size!==notes.length)throw Error('Shared markers could not be read.');return notes.map(s=>({id:s.id,on:s.on,name:s.name,zone:s.zone,...(s.owner!==undefined?{owner:s.owner}:{})}));};
 // What a visitor who is not signed in added, kept in this browser. Unreadable storage is never overwritten.
 function readLocal(){const raw=localStorage.getItem(localKey);return raw===null?[]:readSubs(JSON.parse(raw));}
 // The world map reads no notes, so it lists an account's packs from the copy of its last notes read in this
 // browser (display only; every change reads the account's own row first).
 const mirrorKey=()=>'mnmaps-shared-packs-'+account?.id;
 function mirror(){try{if(account&&subsReadable)localStorage.setItem(mirrorKey(),JSON.stringify(subs||[]));}catch{}}
 function fromMirror(){if(!account||subs)return;try{const raw=localStorage.getItem(mirrorKey());if(raw!==null)subs=readSubs(JSON.parse(raw));}catch{}}
 function loadLocal(){try{subs=readLocal();subsReadable=true;}catch{subs=[];subsReadable=false;}}
 const covers=s=>s.on&&(s.zone===null||s.zone===config?.id);
 const label=s=>s.name||'Shared markers';
 // Pins of the added packs on this map, as markers the map draws: ids of their own, the pack named on each.
 function pins(){
  if(!subs||alignmentMode||loaded.scope!==here())return [];
  const out=[];for(const s of subs){if(!covers(s))continue;const p=loaded.packs.get(s.id);if(!p)continue;for(const m of p.notes)out.push({...m,id:'shared-'+s.id.slice(0,8)+'-'+m.id.slice(9),shared:{id:s.id,name:label(s),owner:p.owner||s.owner||''}});}
  return out;
 }
 function redraw(){if(!map||loading)return;try{setupCategoryControls();buildPlaceIndex();drawMarkers();}catch{}renderFilters();}
 // The notes read hands over this account's '#shared-packs' row on each map load (null when there is none).
 async function received(row){
  if(!account)return;
  try{subs=row?readSubs(row.notes):[];subsReadable=true;mirror();}catch{subs=[];subsReadable=false;}
  await refresh();
 }
 async function refresh(force=false){
  const scope=here(),wanted=(subs||[]).filter(covers).map(s=>s.id).sort(),key=wanted.join(',');
  if(!adapter||!scope||!wanted.length){if(loaded.scope!==scope||loaded.packs.size){loaded={scope,at:0,key:'',packs:new Map()};redraw();}else renderFilters();return;}
  if(!force&&loaded.scope===scope&&loaded.key===key&&Date.now()-loaded.at<120000){redraw();return;}
  const ask={scope,key,map:config.id};busy=ask;
  try{
   const {data,error}=await adapter.client.rpc('shared_pack_notes',{p_ids:wanted,p_map:config.id,p_scope:scope});if(error)throw error;if(busy!==ask||here()!==scope)return;
   if(!Array.isArray(data))throw Error();const packs=new Map();
   for(const p of data){if(!p||!wanted.includes(p.id)||!Array.isArray(p.notes))continue;packs.set(p.id,{name:String(p.name||'').slice(0,60),owner:String(p.owner_name||'').slice(0,80),notes:p.notes.filter(m=>{try{return valid(m)&&!m.noteType;}catch{return false;}}).slice(0,2000)});}
   for(const s of subs||[])if(wanted.includes(s.id)){const p=packs.get(s.id);s.gone=!p;if(p&&p.name)s.name=p.name;if(p&&p.owner)s.owner=p.owner;}
   loaded={scope,at:Date.now(),key,packs};redraw();
  }catch{if(busy===ask)status('Shared markers could not load. Your own notes are safe.');}
  finally{if(busy===ask)busy=null;}
 }
 // Changes what this account added: always on a fresh read, never over a row this page could not read.
 async function saveSubs(change){
  const uid=account?.id;
  if(!uid){const next=change(readLocal().map(s=>({...s})));if(next.length>MAX)throw Error('You can add up to '+MAX+' shared packs.');localStorage.setItem(localKey,JSON.stringify(next));if(!account){subs=next;subsReadable=true;}return next;}
  for(let attempt=0;attempt<4;attempt++){
   const {data,error}=await adapter.client.from('user_notes').select('notes,updated_at').eq('user_id',uid).eq('map',ROW).maybeSingle();if(error)throw error;
   const current=data?readSubs(data.notes):[],next=change(current.map(s=>({...s})));if(next.length>MAX)throw Error('You can add up to '+MAX+' shared packs.');
   const row={user_id:uid,map:ROW,notes:next,updated_at:new Date(Math.max(Date.now(),(Date.parse(data?.updated_at)||0)+1)).toISOString()};
   const result=data?await adapter.client.from('user_notes').update(row).eq('user_id',uid).eq('map',ROW).eq('updated_at',data.updated_at).select('updated_at'):await adapter.client.from('user_notes').insert(row).select('updated_at');
   if(result.error){if(!data&&result.error.code==='23505')continue;throw result.error;}if(!result.data?.length)continue;
   if(account?.id===uid){subs=next;subsReadable=true;mirror();}return next;
  }throw Error('Changed elsewhere. Please try again.');
 }
 async function toggle(s,on){try{await saveSubs(list=>list.map(x=>x.id===s.id?{...x,on}:x));await refresh();}catch(e){status(e.message&&!/^[A-Z_0-9]+$/.test(e.message)?e.message:'Shared markers could not change. Please try again.');renderFilters();}}
 function remove(s){
  const d=adapter.showDialog('Remove shared markers?');d.append(text('p','“'+label(s)+'” leaves your map. You can add it again from its link while its owner keeps sharing it.'));
  const actions=text('div','','dialog-actions'),go=button('Remove',async()=>{go.disabled=true;try{await saveSubs(list=>list.filter(x=>x.id!==s.id));d.close();await refresh();status('Removed.');}catch{go.disabled=false;status('Shared markers could not change. Please try again.');}},'danger');
  actions.append(button('Cancel',()=>d.close()),go);d.append(actions);
 }
 // "Shared with me" under the type filters: one switch per added pack, and Remove.
 function renderFilters(){
  let box=$('shared-packs');
  if(!box){const after=$('vendor-filter')||$('categories');if(!after)return;box=text('section','','shared-packs');box.id='shared-packs';box.setAttribute('aria-label','Shared with me');after.after(box);}
  const list=subs||[];box.hidden=!list.length&&subsReadable;box.replaceChildren();if(box.hidden)return;
  {const h=text('div','','filter-heading shared-heading');h.append(text('span','Shared with me'+(list.length>3?' ('+list.length+')':'')));box.append(h);}
  const rows=text('div','','shared-pack-list');box.append(rows);
  if(list.length>6){const find=document.createElement('input');find.type='search';find.placeholder='Find a shared pack';find.className='shared-find';find.value=packFilter;find.oninput=()=>{packFilter=find.value;for(const r of rows.children)r.hidden=!!packFilter&&!r.dataset.words.includes(packFilter.toLocaleLowerCase().trim());};box.insertBefore(find,rows);}
  if(!subsReadable)box.append(text('p','Your shared markers could not be read here. Nothing was changed.','form-hint'));
  for(const s of list){
   const row=text('div','','shared-pack'+(s.on?'':' off')),lab=text('label',''),check=document.createElement('input'),p=loaded.scope===here()?loaded.packs.get(s.id):null,n=p?p.notes.filter(m=>atLevel(m)||!config.levels).length:0;
   check.type='checkbox';check.checked=s.on;check.onchange=()=>toggle(s,check.checked);
   const words=text('span','','shared-pack-text');words.append(text('strong',label(s)),text('small',[s.owner?'by '+s.owner:'',s.gone?'No longer shared':config?.zonesFile?(s.zone?'On '+mapTitle(s.zone):'On the zone maps'):s.zone&&s.zone!==config.id?'Only on '+mapTitle(s.zone):s.on&&p?n+' here':''].filter(Boolean).join(' · ')));
   lab.append(check,words);const x=button('×',()=>remove(s),'shared-remove');x.title='Remove';x.setAttribute('aria-label','Remove '+label(s));row.append(lab,x);row.dataset.words=(label(s)+' '+(s.owner||'')).toLocaleLowerCase();row.hidden=!!packFilter&&!row.dataset.words.includes(packFilter.toLocaleLowerCase().trim());rows.append(row);
  }
 }
 // A pack link: ?pack=<id> on any map. It waits through a sign-in in this tab.
 function takeLink(){
  try{const url=new URL(location.href),id=url.searchParams.get('pack');if(id){url.searchParams.delete('pack');history.replaceState(history.state,'',url);if(uuid.test(id))sessionStorage.setItem(pendingKey,id);}return sessionStorage.getItem(pendingKey);}catch{return null;}
 }
 const dropLink=()=>{try{sessionStorage.removeItem(pendingKey);}catch{}};
 async function openLink(id){
  if(linkShown||!adapter)return;linkShown=true;
  let info=null,failed=false;try{const {data,error}=await adapter.client.rpc('shared_pack',{p_id:id,p_maps:noteMaps().map(scopeOf)});if(error)throw error;info=data;}catch{failed=true;}
  const d=adapter.showDialog('Markers shared with you'),actions=text('div','','dialog-actions');d.onclose=()=>{linkShown=false;};
  if(failed){d.append(text('p','This link could not be opened just now. Please try again.'));actions.append(button('Close',()=>d.close()));d.append(actions);return;}
  dropLink();
  if(!info||typeof info!=='object'){d.append(text('p','This link no longer works: its owner stopped sharing these markers.'));actions.append(button('Close',()=>d.close()));d.append(actions);return;}
  const counts=Object.entries(info.counts||{}).map(([scope,n])=>[noteMaps().find(c=>scopeOf(c)===scope),Number(n)||0]).filter(([c,n])=>c&&n>0),total=counts.reduce((a,[,n])=>a+n,0);
  const card=text('div','','shared-card');card.append(text('h3',String(info.name||'Shared markers')),text('p','Shared by '+String(info.owner_name||'a traveller'),'marker-who'),
   text('p',(Array.isArray(info.categories)?info.categories.join(', '):'')+' · '+(info.zone?mapTitle(info.zone):'All zones')),
   text('p',total?total+' spot'+(total===1?'':'s')+' on '+(counts.length===1?counts[0][0].title:counts.length+' maps'):'No spots yet: new ones appear as they are added.','form-hint'));d.append(card);
  const had=(subs||[]).find(s=>s.id===info.id);
  if(info.mine){d.append(text('p','This is your own link. Paste it in your guild\'s chat to share these markers.'));actions.append(button('Close',()=>d.close()));d.append(actions);return;}
  if(had&&had.on){d.append(text('p','These markers are already on your map.'));actions.append(button('Close',()=>d.close()));d.append(actions);return;}
  d.append(text('p','They show on your map with a ring, stay apart from your own notes and follow the owner\'s updates. Turn them off or remove them under Show on map.','form-hint'));
  if(!account)d.append(text('p','Without signing in they are kept in this browser. Sign in with Discord to keep them on all your devices.','form-hint'));
  const add=button(had?'Turn them on':'Add to my map',async()=>{add.disabled=true;try{await saveSubs(list=>{const rest=list.filter(s=>s.id!==info.id);return [...rest,{id:info.id,on:true,name:String(info.name||'').slice(0,60),zone:info.zone||null,owner:String(info.owner_name||'').slice(0,80)}];});d.close();
   const away=info.zone&&info.zone!==config.id&&registry.maps.some(c=>c.id===info.zone);if(away)goToMap(info.zone);else await refresh(true);status(away?'Added. They show on '+mapTitle(info.zone)+'.':config.zonesFile?'Added. They show on the zone maps.':'Added to your map.');}
   catch(e){add.disabled=false;status(e?.message?.startsWith('You can add')?e.message:'These markers could not be added. Please try again.');}},'primary');
  actions.append(button('Not now',()=>d.close()),add);d.append(actions);
 }
 // The owner's side: pick the types (and a zone), get a link; change or stop sharing it later.
 async function shareDialog(edit=null){
  if(!account){const d=adapter.showDialog('Share your markers');d.append(text('p','Sign in with Discord to share your markers with your guild or friends.'));const a=text('div','','dialog-actions');a.append(button('Close',()=>d.close()),button('Sign in with Discord',()=>adapter.signIn(),'primary'));d.append(a);return;}
  const d=adapter.showDialog('Share your markers');d.append(text('p','Loading…','form-hint'));
  let mine=[],types=[];
  try{await adapter.flush?.();const [a,b]=await Promise.all([adapter.client.rpc('my_shared_packs'),adapter.client.rpc('my_marker_types',{p_maps:noteMaps().map(scopeOf)})]);if(a.error)throw a.error;if(b.error)throw b.error;mine=a.data||[];types=(b.data||[]).filter(r=>typeof r.category==='string'&&Object.hasOwn(categories,r.category));}
  catch{d.replaceChildren(text('h2','Share your markers'));d.append(text('p','Your markers could not be loaded. Please try again.'));const a=text('div','','dialog-actions');a.append(button('Close',()=>d.close()));d.append(a);return;}
  const scopes=new Map(noteMaps().map(c=>[scopeOf(c),c]));
  d.replaceChildren(text('h2','Share your markers'));d.querySelector('h2').id='community-title';
  d.append(text('p','Make a link for your guild or friends. Anyone who adds it sees your markers of the types you pick, read-only, including ones you add later. Your other notes stay private.'));
  if(mine.length&&!edit){
   const list=text('div','','shared-owned'),rows=text('div','','shared-owned-list');list.append(text('h3','Your links ('+mine.length+' of 20)'),rows);
   for(const p of mine){const row=text('div','','shared-owned-row'),words=text('span','');const n=Number(p.followers)||0;words.append(text('strong',p.name),text('small',p.categories.join(', ')+' · '+(p.zone?mapTitle(p.zone):'All zones')+' · '+(n?n+(n===1?' account follows it':' accounts follow it'):'No accounts yet')));
    row.append(words,button('Copy link',()=>copyPack(p),'','copy'),button('Change',()=>shareDialog(p),'','edit'),button('Stop sharing',()=>stopDialog(p),'popup-delete','delete'));rows.append(row);}
   d.append(list);
  }
  d.append(text('h3',edit?'Change “'+edit.name+'”':'New link'));
  const name=document.createElement('input');name.maxLength=60;name.value=edit?edit.name:(adapter.name()+'\'s markers').slice(0,60);adapter.field(d,'Name','pack-name',name);
  const zone=document.createElement('select'),byZone=new Map();for(const r of types){const c=scopes.get(r.map);if(!c)continue;byZone.set(c.id,(byZone.get(c.id)||0)+r.spots);}
  zone.append(new Option('All zones',''));for(const c of noteMaps().filter(c=>byZone.has(c.id)||edit?.zone===c.id).sort((a,b)=>a.title.localeCompare(b.title)))zone.append(new Option(c.title+(byZone.has(c.id)?' ('+byZone.get(c.id)+')':''),c.id));zone.value=edit?.zone||'';
  adapter.field(d,'Where','pack-zone',zone);
  const kinds=text('fieldset','','shared-types'),legend=text('legend','Types to share');kinds.append(legend);d.append(kinds);
  const picked=new Set(edit?edit.categories:[]);let first=!edit;
  function fill(){
   const counts=new Map();for(const r of types){const c=scopes.get(r.map);if(!c||zone.value&&c.id!==zone.value)continue;counts.set(r.category,(counts.get(r.category)||0)+r.spots);}
   const names=[...new Set([...counts.keys(),...picked])].sort((a,b)=>a.localeCompare(b));if(first){for(const k of counts.keys())picked.add(k);first=false;}
   kinds.replaceChildren(legend);if(!names.length){kinds.append(text('p',zone.value?'You have no markers saved to your account on this map.':'You have no markers saved to your account yet. Add some notes while signed in, then share them.','form-hint'));return;}
   for(const k of names){const row=text('label','','shared-type'),box=document.createElement('input');box.type='checkbox';box.checked=picked.has(k);box.onchange=()=>{box.checked?picked.add(k):picked.delete(k);};const sym=text('span','','symbol');try{sym.append(markerSymbol({category:k,name:''}));}catch{}row.append(box,sym,text('span',k),text('small',counts.has(k)?String(counts.get(k)):'none yet'));kinds.append(row);}
  }
  zone.onchange=fill;fill();
  d.append(text('p','Shares the notes saved to your account. Ore, herb, wood and camping spots stay out of the public map either way.','form-hint'));
  const actions=text('div','','dialog-actions'),save=button(edit?'Save':'Create link',async()=>{
   const chosen=[...picked].filter(k=>Object.hasOwn(categories,k));if(!name.value.trim()){status('Give the link a name.');name.focus();return;}if(!chosen.length){status('Choose at least one type.');return;}
   const row={name:name.value.trim().slice(0,60),categories:chosen,zone:zone.value||null},same=k=>[...k].sort().join('\n');
   // The same types on the same zone already have a link: that one is handed out again, not a second copy.
   const twin=!edit&&mine.find(p=>(p.zone||null)===row.zone&&same(p.categories)===same(chosen));if(twin){linkDialog(twin,'You already share these types '+(twin.zone?'on '+mapTitle(twin.zone):'on all zones')+' with this link.');return;}
   save.disabled=true;
   try{const q=edit?adapter.client.from('shared_packs').update(row).eq('id',edit.id).select('id,name,categories,zone'):adapter.client.from('shared_packs').insert(row).select('id,name,categories,zone');const {data,error}=await q;if(error)throw error;if(!data?.length)throw Error();
    const p=data[0];if(edit){status('Saved. People who added it see the change on their next map load.');shareDialog();return;}linkDialog(p);}
   catch(e){save.disabled=false;status(/20 packs/.test(e?.message||'')?'You can share up to 20 links. Stop sharing one first.':/cannot share/.test(e?.message||'')?'This account cannot share markers.':'The link could not be saved. Please try again.');}
  },'primary');
  actions.append(button(edit?'Back':'Close',()=>edit?shareDialog():d.close()),save);d.append(actions);
 }
 // A link opens the map where the pack has its zone, or the atlas at large.
 const packUrl=p=>{const url=p.zone&&registry?.maps.some(c=>c.id===p.zone)?mapAddress(p.zone):new URL(siteRoot.href);url.search='';url.hash='';url.searchParams.set('pack',p.id);return url.href;};
 async function copyPack(p){try{await navigator.clipboard.writeText(packUrl(p));status('Link copied. Paste it in your guild\'s chat.');}catch{linkDialog(p);}}
 function linkDialog(p,note=''){
  const d=adapter.showDialog(note?'You already have this link':'Your link is ready'),input=document.createElement('input');input.readOnly=true;input.value=packUrl(p);if(note)d.append(text('p',note));
  d.append(text('p','Paste it in your guild\'s chat. Anyone who opens it can add “'+p.name+'” to their map. Stop sharing at any time from Share in the search menu.'));adapter.field(d,'Link','pack-link',input);
  const actions=text('div','','dialog-actions'),copy=button('Copy link',async()=>{try{await navigator.clipboard.writeText(input.value);status('Link copied.');}catch{input.select();}},'primary','copy');
  actions.append(button('Done',()=>d.close()),copy);d.append(actions);input.focus();input.select();
 }
 function stopDialog(p){
  const d=adapter.showDialog('Stop sharing “'+p.name+'”?');d.append(text('p','The link stops working and these markers leave the maps of everyone who added them. Your own notes stay as they are.'));
  const actions=text('div','','dialog-actions'),go=button('Stop sharing',async()=>{go.disabled=true;try{const {data,error}=await adapter.client.from('shared_packs').delete().eq('id',p.id).select('id');if(error)throw error;if(!data?.length)throw Error();status('Stopped sharing.');shareDialog();}catch{go.disabled=false;status('Sharing could not stop. Please try again.');}},'danger');
  actions.append(button('Back',()=>shareDialog()),go);d.append(actions);
 }
 // The Share button sits with Export and Import under the notes.
 function placeButton(){
  const backup=document.querySelector('.journal-bottom .backup');if(!backup||$('share-notes'))return;
  const b=button('Share',()=>shareDialog());b.id='share-notes';b.title='Share your markers with your guild or friends';backup.append(text('span','·'),b);
 }
 function setAccount(next,hooks){
  adapter=hooks;ready=true;placeButton();const changed=(next?.id||null)!==(account?.id||null);account=next?{id:next.id}:null;
  if(changed){subs=null;subsReadable=true;loaded={scope:'',at:0,key:'',packs:new Map()};redraw();}
  if(!account){loadLocal();refresh();}else{if(changed)adoptLocal();if(config?.zonesFile){fromMirror();renderFilters();}}
  // A link waits for the atlas list (it counts the spots per map), so before the first map has loaded it opens on atlas:loaded.
  const id=takeLink();if(id&&registry?.maps?.length&&map&&!loading)openLink(id);
 }
 // Packs added before signing in move to the account (kept in the browser until that has worked).
 async function adoptLocal(){
  let local;try{local=readLocal();}catch{return;}if(!local.length)return;
  try{await saveSubs(list=>[...list,...local.filter(l=>!list.some(s=>s.id===l.id))]);localStorage.removeItem(localKey);await refresh();}catch{}
 }
 window.addEventListener('atlas:loaded',()=>{if(ready){if(!account){loadLocal();refresh();}else if(config?.zonesFile)fromMirror();const id=takeLink();if(id)openLink(id);}renderFilters();});
 return {pins,received,setAccount,renderFilters,refresh,share:shareDialog,ROW};
})();
