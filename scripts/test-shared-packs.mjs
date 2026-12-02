// Shared markers (shared-packs.js) against a stub database: requests stay low, only the '#shared-packs' row is ever
// written, unreadable rows are never overwritten, and shared pins stay read-only markers of their own.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {Node,settle} from './community-harness.mjs';

const source=await readFile(new URL('../shared-packs.js',import.meta.url),'utf8');
const A='aaaaaaaa-1111-4111-8111-111111111111',B='bbbbbbbb-2222-4222-8222-222222222222',C='cccccccc-3333-4333-8333-333333333333';
const note=(id,category='Ore',extra={})=>({id:'personal-'+id,name:id,note:'',category,x:5,y:6,level:'lower',...extra});
let failed=0;const plain=x=>JSON.parse(JSON.stringify(x));
async function test(name,fn){try{await fn();console.log('PASS '+name);}catch(e){failed++;console.log('FAIL '+name+' — '+(e.stack||e.message));}}

function setup({row,packs={},href='https://atlas.example/test-map/',user={id:'member'},local}={}){
 const calls=[],dialogs=[],statuses=[],body=new Node('body'),backup=new Node('div','','backup'),categoriesBox=new Node('div');categoriesBox.id='categories';
 const bottom=new Node('div','','journal-bottom');bottom.append(backup);body.append(categoriesBox,bottom);
 let stored=row===undefined?null:{notes:structuredClone(row),updated_at:'2026-12-01T00:00:00.000Z'},redraws=0;const session=new Map(),store=new Map(local===undefined?[]:[['mnmaps-shared-packs',typeof local==='string'?local:JSON.stringify(local)]]);
 const find=(n,id)=>{if(n.id===id)return n;for(const c of n.children||[]){const f=find(c,id);if(f)return f;}return null;};
 const client={
  rpc:async(name,args)=>{calls.push({rpc:name,args:structuredClone(args)});
   if(name==='shared_pack_notes')return {data:args.p_ids.filter(id=>packs[id]).map(id=>({id,name:packs[id].name,owner_name:'Kael',zone:packs[id].zone??null,notes:structuredClone(packs[id].notes)}))};
   if(name==='shared_pack')return {data:packs[args.p_id]?{id:args.p_id,name:packs[args.p_id].name,owner_name:'Kael',categories:['Ore'],zone:packs[args.p_id].zone??null,mine:false,counts:{'test-map-v1':2}}:null};
   return {data:null};},
  from(table){const q={table,op:'select',filters:{}};const chain={select(){return chain;},eq(k,v){q.filters[k]=v;return chain;},order(){return chain;},
   update(p){q.op='update';q.payload=structuredClone(p);return chain;},insert(p){q.op='insert';q.payload=structuredClone(p);return chain;},delete(){q.op='delete';return chain;},
   maybeSingle(){return chain;},then(done,fail){calls.push(q);let out;
    if(table!=='user_notes'||q.filters.map!=='#shared-packs'&&q.payload?.map!=='#shared-packs')out={error:Error('unexpected '+table)};
    else if(q.op==='select')out={data:stored?structuredClone(stored):null};
    else if(q.op==='update'){if(!stored||q.filters.updated_at!==stored.updated_at)out={data:[]};else{stored={notes:q.payload.notes,updated_at:q.payload.updated_at};out={data:[{updated_at:stored.updated_at}]};}}
    else if(q.op==='insert'){if(stored)out={error:{code:'23505'}};else{stored={notes:q.payload.notes,updated_at:q.payload.updated_at};out={data:[{updated_at:stored.updated_at}]};}}
    return Promise.resolve(out).then(done,fail);}};return chain;}};
 const listeners=new Map();
 const context={
  console,URL,Date,Math,JSON,Promise,Error,Set,Map,Number,String,Array,Object,structuredClone,
  text:(t,v,c)=>new Node(t,v,c),button:(label,action,cls)=>{const b=new Node('button',label,cls);b.onclick=action;return b;},
  $:id=>find(body,id),status:m=>statuses.push(m),
  document:{querySelector:s=>s==='.journal-bottom .backup'?backup:null,createElement:t=>new Node(t)},
  window:{addEventListener:(k,f)=>{if(!listeners.has(k))listeners.set(k,[]);listeners.get(k).push(f);}},
  location:{href,origin:'https://atlas.example'},history:{state:null,replaceState:(s,t,u)=>{context.location.href=String(u);}},
  sessionStorage:{getItem:k=>session.get(k)??null,setItem:(k,v)=>session.set(k,String(v)),removeItem:k=>session.delete(k)},
  localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)},
  config:{id:'test-map',tileRevision:'v1',title:'Test map',levels:[{id:'lower'}],levelId:'lower'},
  registry:{maps:[{id:'world',title:'World',tileRevision:'v6',zonesFile:'z.json',entry:true},{id:'test-map',title:'Test map',tileRevision:'v1'},{id:'map-b',title:'Map B',tileRevision:'v2'}]},
  categories:{Ore:[],Herbs:[],Personal:[]},map:{},loading:false,alignmentMode:false,siteRoot:new URL('https://atlas.example/'),
  atLevel:m=>!m.level||m.level==='lower',
  valid:m=>typeof m.id==='string'&&/^personal-/.test(m.id)&&typeof m.name==='string'&&Object.hasOwn(context.categories,m.category),
  mapAddress:id=>new URL(id+'/','https://atlas.example/'),goToMap:id=>{context.went=id;},markerSymbol:()=>new Node('svg'),
  setupCategoryControls(){},buildPlaceIndex(){},drawMarkers(){redraws++;},
 };
 context.window.atlasPacks=undefined;vm.createContext(context);vm.runInContext(source,context);const packsApi=context.window.atlasPacks;
 const hooks={client,showDialog:title=>{const d=new Node('dialog');d.append(new Node('h2',title));d.close=()=>{d.open=false;d.onclose?.();};d.open=true;dialogs.push(d);return d;},field:(d,label,id,el)=>{el.id=id;d.append(el);return el;},signIn:()=>{context.signedIn=true;},name:()=>'Jonesy',flush:async()=>{}};
 return {store,packs:packsApi,context,calls,dialogs,statuses,body,hooks,get stored(){return stored;},set stored(v){stored=v;},get redraws(){return redraws;},emit:k=>{for(const f of listeners.get(k)||[])f({type:k});},
  signIn(u=user){packsApi.setAccount(u,hooks);},rpcs:()=>calls.filter(c=>c.rpc),writes:()=>calls.filter(c=>c.op&&c.op!=='select')};
}
const buttons=(n,out=[])=>{if(n.tagName==='button')out.push(n);for(const c of n.children||[])buttons(c,out);return out;};
const press=(d,label)=>{const b=buttons(d).find(b=>b.textContent===label);assert(b,'button '+label);return b.onclick();};
const sub=(id,on=true,extra={})=>({id,on,name:'Pack '+id.slice(0,1),zone:null,...extra});

await test('no added packs: no request and no pins',async()=>{
 const t=setup();t.signIn();await t.packs.received(null);await settle();
 assert.equal(t.calls.length,0);assert.deepEqual(plain(t.packs.pins()),[]);assert.equal(t.body.children.find(n=>n.id==='shared-packs')?.hidden??true,true);
});
await test('one request per map load for added packs; pins are read-only copies with a pack',async()=>{
 const t=setup({packs:{[A]:{name:'Kael ores',notes:[note('o1'),note('o2'),note('lbl','Personal',{noteType:'label'}),{id:'bad',name:'x',category:'Ore'}]}}});t.signIn();
 await t.packs.received({notes:[sub(A)]});await settle();
 assert.equal(t.rpcs().length,1);assert.deepEqual(plain(t.rpcs()[0].args),{p_ids:[A],p_map:'test-map',p_scope:'test-map-v1'});
 const pins=t.packs.pins();assert.deepEqual(plain(pins.map(p=>p.id)),['shared-aaaaaaaa-o1','shared-aaaaaaaa-o2']);assert.equal(pins[0].shared.name,'Kael ores');assert.equal(pins[0].shared.owner,'Kael');
 await t.packs.received({notes:[sub(A)]});await settle();assert.equal(t.rpcs().length,1,'cached for two minutes on the same map');
 t.context.alignmentMode=true;assert.deepEqual(plain(t.packs.pins()),[],'hidden while editing');t.context.alignmentMode=false;
 t.context.config={...t.context.config,id:'map-b',tileRevision:'v2'};assert.deepEqual(plain(t.packs.pins()),[],'other map shows none until loaded');
 await t.packs.received({notes:[sub(A)]});await settle();assert.equal(t.rpcs().length,2);assert.equal(t.rpcs()[1].args.p_scope,'map-b-v2');
 assert.equal(t.writes().length,0);
});
await test('packs off or for another zone ask nothing; world map asks nothing',async()=>{
 const t=setup({packs:{[A]:{name:'A',notes:[note('o1')]}}});t.signIn();
 await t.packs.received({notes:[sub(A,false),sub(B,true,{zone:'map-b'})]});await settle();assert.equal(t.rpcs().length,0);
 t.context.config={id:'world',tileRevision:'v6',zonesFile:'z.json'};await t.packs.received({notes:[sub(A)]});await settle();assert.equal(t.rpcs().length,0);
});
await test('a pack its owner stopped sharing is marked, not removed',async()=>{
 const t=setup({packs:{}});t.signIn();await t.packs.received({notes:[sub(C)]});await settle();
 const box=t.body.children.find(n=>n.id==='shared-packs')||null;const all=JSON.stringify(box,(k,v)=>k==='parentElement'?undefined:v);assert.match(all,/No longer shared/);assert.equal(t.writes().length,0);
});
await test('an unreadable row is never overwritten',async()=>{
 const t=setup({row:[{id:'nope'}],packs:{[A]:{name:'A',notes:[]}}});t.signIn();await t.packs.received({notes:[{id:'nope'}]});await settle();
 assert.equal(t.rpcs().length,0);const box=t.body.children.find(n=>n.id==='shared-packs');assert.equal(box.hidden,false);
 t.context.location.href='https://atlas.example/test-map/?pack='+A;t.signIn();await settle();
 const d=t.dialogs.at(-1);await press(d,'Add to my map');await settle();assert.equal(t.writes().length,0);assert.deepEqual(plain(t.stored.notes),[{id:'nope'}]);
});
await test('toggle and remove write only the #shared-packs row, with its version',async()=>{
 const t=setup({row:[sub(A),sub(B)],packs:{[A]:{name:'A',notes:[note('o1')]},[B]:{name:'B',notes:[note('h1','Herbs')]}}});t.signIn();
 await t.packs.received(t.stored);await settle();assert.equal(t.packs.pins().length,2);
 const box=t.body.children.find(n=>n.id==='shared-packs'),checks=[];(function walk(n){if(n.tagName==='input')checks.push(n);for(const c of n.children||[])walk(c);})(box);
 checks[0].checked=false;await checks[0].onchange();await settle();
 const w=t.writes();assert.equal(w.length,1);assert.equal(w[0].op,'update');assert.equal(w[0].filters.map,'#shared-packs');assert.equal(w[0].filters.updated_at,'2026-12-01T00:00:00.000Z');
 assert.deepEqual(plain(t.stored.notes.map(s=>s.on)),[false,true]);assert.deepEqual(plain(t.packs.pins().map(p=>p.shared.id)),[B]);
 const x=buttons(box).find(b=>b.className==='shared-remove');x.onclick();await press(t.dialogs.at(-1),'Remove');await settle();
 assert.deepEqual(plain(t.stored.notes.map(s=>s.id)),[B]);assert(t.writes().every(r=>r.table==='user_notes'&&(r.filters.map||r.payload.map)==='#shared-packs'));
});
await test('signed out, a link adds the pack to this browser with no account writes; signing in moves it to the account',async()=>{
 const t=setup({href:'https://atlas.example/test-map/?pack='+A+'&x=1',packs:{[A]:{name:'Kael ores',notes:[note('o1')]}}});
 t.signIn(null);await settle();assert.equal(t.context.location.href,'https://atlas.example/test-map/?x=1','the link leaves the address');
 const d=t.dialogs.at(-1);assert.equal(t.rpcs()[0].rpc,'shared_pack');assert.deepEqual(plain(t.rpcs()[0].args.p_maps),['test-map-v1','map-b-v2']);
 assert.match(JSON.stringify(d,(k,v)=>k==='parentElement'?undefined:v),/kept in this browser/);
 await press(d,'Add to my map');await settle();
 assert.equal(t.writes().length,0);assert.deepEqual(JSON.parse(t.store.get('mnmaps-shared-packs')),[{id:A,on:true,name:'Kael ores',zone:null,owner:'Kael'}]);
 assert.equal(t.rpcs().at(-1).rpc,'shared_pack_notes');assert.equal(t.packs.pins().length,1);
 const box=t.body.children.find(n=>n.id==='shared-packs'),checks=[];(function walk(n){if(n.tagName==='input')checks.push(n);for(const c of n.children||[])walk(c);})(box);
 checks[0].checked=false;await checks[0].onchange();await settle();assert.equal(JSON.parse(t.store.get('mnmaps-shared-packs'))[0].on,false);assert.equal(t.packs.pins().length,0);assert.equal(t.writes().length,0);
 checks[0].checked=true;await checks[0].onchange();await settle();
 t.signIn({id:'member'});await settle();
 assert.equal(t.writes().length,1);assert.equal(t.writes()[0].op,'insert');assert.deepEqual(plain(t.stored.notes),[{id:A,on:true,name:'Kael ores',zone:null,owner:'Kael'}]);assert.equal(t.store.has('mnmaps-shared-packs'),false);
});
await test('signed out, a reload keeps the added packs; unreadable browser storage is left alone',async()=>{
 const t=setup({local:[sub(A)],packs:{[A]:{name:'A',notes:[note('o1')]}}});t.signIn(null);await settle();
 assert.equal(t.packs.pins().length,1);assert.equal(t.rpcs().length,1);
 const bad=setup({local:'{not json',packs:{[A]:{name:'A',notes:[]}}});bad.signIn(null);await settle();assert.equal(bad.rpcs().length,0);
 bad.signIn({id:'member'});await settle();assert.equal(bad.writes().length,0);assert.equal(bad.store.get('mnmaps-shared-packs'),'{not json');
});
await test('a link opened before the atlas list has loaded waits for it, so its spots are counted',async()=>{
 const t=setup({href:'https://atlas.example/test-map/?pack='+A,packs:{[A]:{name:'A',notes:[note('o1')]}}});const maps=t.context.registry;t.context.registry=undefined;t.context.map=null;
 t.signIn(null);await settle();assert.equal(t.rpcs().length,0);
 t.context.registry=maps;t.context.map={};t.emit('atlas:loaded');await settle();
 assert.equal(t.rpcs()[0].rpc,'shared_pack');assert.deepEqual(plain(t.rpcs()[0].args.p_maps),['test-map-v1','map-b-v2']);assert.match(JSON.stringify(t.dialogs.at(-1),(k,v)=>k==='parentElement'?undefined:v),/2 spots on Test map/);
});
await test('the world map lists added packs: from this browser signed out, from the last notes read signed in',async()=>{
 const t=setup({local:[sub(A)],packs:{[A]:{name:'A',notes:[note('o1')]}}});t.context.config={id:'world',tileRevision:'v6',zonesFile:'z.json'};t.signIn(null);await settle();
 let box=t.body.children.find(n=>n.id==='shared-packs');assert.equal(box.hidden,false);assert.match(JSON.stringify(box,(k,v)=>k==='parentElement'?undefined:v),/On the zone maps/);assert.equal(t.rpcs().length,0);
 const u=setup({row:[sub(B)],packs:{[B]:{name:'B',notes:[note('o1')]}}});u.signIn();await u.packs.received({notes:[sub(B)]});await settle();
 u.context.config={id:'world',tileRevision:'v6',zonesFile:'z.json'};u.signIn(null);u.signIn({id:'member'});await settle();
 box=u.body.children.find(n=>n.id==='shared-packs');assert.equal(box.hidden,false);assert.match(JSON.stringify(box,(k,v)=>k==='parentElement'?undefined:v),/Pack b/);assert.equal(u.calls.filter(c=>c.table).length,0);
});
await test('a zone link added elsewhere opens its map',async()=>{
 const t=setup({href:'https://atlas.example/?pack='+A,packs:{[A]:{name:'B ores',zone:'map-b',notes:[note('o1')]}}});
 t.context.config={id:'world',tileRevision:'v6',zonesFile:'z.json'};t.signIn();await settle();await press(t.dialogs.at(-1),'Add to my map');await settle();
 assert.equal(t.context.went,'map-b');assert.equal(t.stored.notes[0].zone,'map-b');
});
await test('the Share button sits with Export and Import, and asks to sign in when signed out',async()=>{
 const t=setup();t.signIn(null);const b=t.context.document.querySelector('.journal-bottom .backup').children.find(n=>n.id==='share-notes');assert(b);await b.onclick();assert.match(t.dialogs.at(-1).children.map(c=>c.textContent).join(' '),/Sign in with Discord/);
});
console.log(failed?failed+' FAILED':'Shared markers checks passed: requests, read-only pins, safe writes, links and sharing.');
process.exit(failed?1:0);
