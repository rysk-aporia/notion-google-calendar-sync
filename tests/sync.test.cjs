const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const C=require('../src/core.js');
const val=(title='Task')=>({title,allDay:true,start:'2026-11-30',end:'2026-12-01'});
const page=(id='12345678-1234-1234-1234-123456789abc',v=val(),eventId='')=>({id,last_edited_time:'t1',properties:{'Name':{title:[{plain_text:v.title}]},'Date':{date:{start:v.start,end:null}},GoogleEventID:{rich_text:eventId?[{plain_text:eventId}]:[]}}});
const event=(id='abc',v=val())=>({id,etag:'e1',status:'confirmed',...C.event(v)});
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function harness(pages=[],events=[]){
 const store={SYNC_ENABLED:'true'},writes=[],logs=[];
 const p={getProperty:k=>store[k]||null,setProperty:(k,v)=>store[k]=v,deleteProperty:k=>delete store[k],setProperties:o=>Object.assign(store,o)};
 const c={p,source:'source',namespace:'ncs1',calendar:'calendar',fields:{title:'Name',date:'Date',link:'GoogleEventID'},timeZone:'Etc/UTC',calendarName:'Notion Calendar Sync',since:''};
 const R={config:()=>c,locked:fn=>fn(),budget:()=>{},schema:()=>{},validateCalendar:()=>{},pages:()=>pages,events:()=>events,
  hash,link:p=>(p.properties.GoogleEventID.rich_text||[]).map(x=>x.plain_text).join(''),
  meta:(c,e)=>{const m=e.extendedProperties?.private;return m?.ncs==='ncs1'&&m.source==='source'?m:null;},
  stamp:(c,e,pid,v)=>({private:{ncs:'ncs1',source:'source',page:pid,base:hash(v)}}),
  setLink:(c,p,id)=>{writes.push(['link',p.id,id]);p.properties.GoogleEventID.rich_text=[{plain_text:id}];},
  notion:(c,path,method,body)=>{
   if(method){writes.push(['notion',path,method,body]);if(path==='pages')return page('created',val(),body.properties.GoogleEventID.rich_text[0].text.content);return {};}
   return pages.find(p=>'pages/'+p.id===path);
  },
  google:(c,path='',method,body,etag)=>{
   if(method){writes.push(['google',path,method,body,etag]);if(method==='post')return {...body,etag:'e2'};return {};}
   return events.find(e=>'/'+e.id===path);
  }
 };
 const ctx={SyncCore:C,SyncRuntime:R,PropertiesService:{getScriptProperties:()=>p},console:{log:s=>logs.push(s)}};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync(require.resolve('../src/main.js'),'utf8'),ctx);
 return {ctx,R,c,store,writes,logs};
}
function linked(n=val(),g=n,base=n){const p=page(undefined,n,'abc'),e=event('abc',g);e.extendedProperties={private:{ncs:'ncs1',source:'source',page:p.id,base:hash(base)}};return {p,e};}

test('all-day Notion inclusive end converts to exclusive Calendar end',()=>{const p=page();p.properties['Date'].date.end='2026-12-03';assert.equal(C.notion(p).end,'2026-12-04');assert.equal(C.properties(C.notion(p))['Date'].date.end,'2026-12-03');});
test('single-day roundtrip preserves null end',()=>assert.equal(C.properties(C.notion(page()))['Date'].date.end,null));
test('timed offsets normalize to UTC',()=>{const p=page();p.properties['Date'].date={start:'2026-11-30T09:00:00+09:00',end:'2026-11-30T11:00:00+09:00'};assert.equal(C.notion(p).start,'2026-11-30T00:00:00.000Z');assert.equal(C.notion(p).end,'2026-11-30T02:00:00.000Z');});
test('missing timed end uses one hour and preserves on title edit',()=>{const p=page();p.properties['Date'].date={start:'2026-11-30T09:00:00+09:00',end:null};const v=C.notion(p);v.title='Edit';assert.equal(C.properties(v,p.properties['Date'].date)['Date'].date.end,null);});
test('ambiguous floating time fails closed',()=>{const p=page();p.properties['Date'].date.start='2026-11-30T09:00:00';assert.throws(()=>C.notion(p));});
test('invalid date and reverse duration rejected',()=>{assert.throws(()=>C.event({...val(),start:'2026-02-30'}));assert.throws(()=>C.event({...val(),end:'2026-11-29'}));});
test('archived or undated pages inactive',()=>{const p=page();p.archived=true;assert.equal(C.notion(p),null);delete p.archived;p.properties['Date'].date=null;assert.equal(C.notion(p),null);});
test('ID deterministic and Google base32hex safe',()=>assert.match(C.eventId(page().id),/^[0-9a-v]{33}$/));
for(const [name,n,g,b,want] of [
 ['equal',val(),val(),null,'equal'],['no baseline',val('n'),val('g'),null,'conflict'],
 ['Notion changed',val('n'),val(),val(),'toCalendar'],['Calendar changed',val(),val('g'),val(),'toNotion'],
 ['both changed',val('n'),val('g'),val(),'conflict']])test(name,()=>assert.equal(C.decide(n,g,b),want));
test('dry run performs no remote writes',()=>{const h=harness([page()],[event()]);const r=h.ctx.dryRun();assert.equal(h.writes.length,0);assert.equal(r.actions.length,2);});
test('Notion creation uses deterministic id and then link',()=>{const h=harness([page()]);h.ctx.syncNow();assert.equal(h.writes[0][3].id,C.eventId(page().id));assert.equal(h.writes[1][0],'link');});
test('equal pair has no writes, status/Notes unrelated',()=>{const {p,e}=linked();p.properties.Notes={rich_text:[{plain_text:'keep'}]};p.properties['Status']={status:{name:'Done'}};const h=harness([p],[e]);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('both edited conflict has no writes',()=>{const {p,e}=linked(val('n'),val('g'),val());const h=harness([p],[e]);assert.equal(h.ctx.syncNow().actions[0].action,'conflict');assert.equal(h.writes.length,0);});
test('Calendar update is conditional and partial',()=>{const {p,e}=linked(val('n'),val(),val());const h=harness([p],[e]);h.ctx.syncNow();assert.equal(h.writes[0][4],'e1');assert.equal(h.writes[0][3].summary,'n');assert.equal(h.writes[0][3].description,undefined);});
test('Notion update touches title/date only',()=>{const {p,e}=linked(val(),val('g'),val());const h=harness([p],[e]);h.ctx.syncNow();assert.deepEqual(Object.keys(h.writes[0][3].properties).sort(),['Date','Name']);});
test('deleted calendar event not recreated',()=>{const {p,e}=linked();e.status='cancelled';const h=harness([p],[e]);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('missing linked event not recreated',()=>{const {p}=linked();const h=harness([p]);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('archived linked page does not reimport',()=>{const {p,e}=linked();p.archived=true;const h=harness([p],[e]);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('duplicate links block writes',()=>{const {p,e}=linked();const p2=page('other',val(),'abc');const h=harness([p,p2],[e]);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('ownership mismatch blocks adoption',()=>{const {p,e}=linked();e.extendedProperties.private.page='someone';const h=harness([p],[e]);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('recurrence is held for explicit modeling',()=>{const e=event();e.recurrence=['RRULE:FREQ=DAILY'];const h=harness([],[e]);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('Notion create failure journals and never blindly repeats',()=>{const h=harness([],[event()]);h.R.notion=()=>{throw new Error('timeout');};assert.throws(()=>h.ctx.syncNow());assert.ok(h.store.IMPORT_abc);h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('recover uncertain import from unique GoogleEventID',()=>{const p=page(undefined,val(),'abc');const h=harness([p],[event()]);h.store.IMPORT_abc='{"status":"pending"}';assert.equal(h.ctx.dryRun().actions[0].action,'recover-import');assert.equal(h.writes.length,0);h.ctx.syncNow();assert.equal(h.writes.length,1);assert.equal(h.store.IMPORT_abc,undefined);});
test('changed Notion snapshot blocks overwrite',()=>{const {p,e}=linked(val('n'),val(),val());const h=harness([p],[e]);h.R.notion=()=>({...p,last_edited_time:'t2'});h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('changed Calendar etag blocks overwrite',()=>{const {p,e}=linked(val('n'),val(),val());const h=harness([p],[e]);h.R.google=()=>({...e,etag:'e2'});h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('disabled sync cannot write',()=>{const h=harness([page()]);h.store.SYNC_ENABLED='false';assert.throws(()=>h.ctx.syncNow());assert.equal(h.writes.length,0);});
test('trigger cannot enable without recent successful dry run',()=>{const h=harness();assert.throws(()=>h.ctx.enableSync());});
test('300 synthetic tasks dry-run without truncation or writes',()=>{const pages=Array.from({length:300},(_,i)=>page(i.toString(16).padStart(32,'0')));const h=harness(pages);assert.equal(h.ctx.dryRun().actions.filter(x=>x.action==='create-calendar').length,300);assert.equal(h.writes.length,0);});
test('incomplete remote scan aborts before any writes',()=>{const h=harness([page()]);h.R.events=()=>{throw Error('page 2 failed');};assert.throws(()=>h.ctx.syncNow());assert.equal(h.writes.length,0);});
test('409 deterministic insert recovers only owned event',()=>{const p=page();const h=harness([p]);const id=C.eventId(p.id);h.R.google=(c,path,method,body)=>{if(method){const err=Error('exists');err.code=409;throw err;}return {id,status:'confirmed',extendedProperties:h.R.stamp(c,{},p.id,val())};};h.ctx.syncNow();assert.equal(h.writes.length,1);assert.equal(h.writes[0][0],'link');});
test('non-409 insert failure never treated as duplicate success',()=>{const h=harness([page()]);h.R.google=()=>{const err=Error('forbidden');err.code=403;throw err;};assert.throws(()=>h.ctx.syncNow());assert.equal(h.writes.length,0);});
test('Notion create marks id in new page and preserves unrelated fields',()=>{const h=harness([],[event()]);h.ctx.syncNow();const props=h.writes[0][3].properties;assert.deepEqual(Object.keys(props).sort(),['Date','GoogleEventID','Name']);assert.equal(h.store.IMPORT_abc,undefined);});
test('explicit rejected calendar creation clears pending while timeout retains it',()=>{for(const code of [403,503]){const h=harness();h.R.request=()=>{const e=Error('failed');e.code=code;throw e;};assert.throws(()=>h.ctx.setupNewCalendar());assert.equal(!!h.store.CALENDAR_CREATE_PENDING,code===503);}});
test('zero-duration deadline displays as one minute and retains original end on title edits',()=>{const p=page();p.properties['Date'].date={start:'2026-05-15T14:45:00+09:00',end:'2026-05-15T14:45:00+09:00'};const v=C.notion(p);assert.equal(Date.parse(v.end)-Date.parse(v.start),60000);v.title='edited';assert.equal(C.properties(v,p.properties['Date'].date)['Date'].date.end,'2026-05-15T14:45:00+09:00');});
test('scope starts November 1 in Japan for date-only and offset timestamps',()=>{assert.equal(C.inScope({...val(),start:'2026-10-31'},'2026-11-01'),false);assert.equal(C.inScope({...val(),start:'2026-11-01'},'2026-11-01'),true);assert.equal(C.inScope({allDay:false,start:'2026-10-31T14:59:59Z'},'2026-11-01','2026-10-31T15:00:00Z'),false);assert.equal(C.inScope({allDay:false,start:'2026-10-31T15:00:00Z'},'2026-11-01','2026-10-31T15:00:00Z'),true);assert.equal(C.inScope({...val(),start:'2027-01-01'}),true);});
test('older Notion and Calendar tasks stay unchanged and do not import',()=>{const old={title:'old',allDay:true,start:'2026-10-20',end:'2026-10-21'};const h=harness([page(undefined,old)],[event('old',old)]);h.c.since='2026-11-01';const r=h.ctx.syncNow();assert.equal(h.writes.length,0);assert.equal(r.actions.filter(a=>a.action==='outside-date-range').length,2);});
test('linked event moved before scope is held without overwriting either side',()=>{const old={title:'old',allDay:true,start:'2026-10-20',end:'2026-10-21'};const {p,e}=linked(val(),old,val());const h=harness([p],[e]);h.c.since='2026-11-01';h.ctx.syncNow();assert.equal(h.writes.length,0);});
test('Calendar converts a single all-day Notion task to timed without parsing old date as timestamp',()=>{const v={title:'Timed',allDay:false,start:'2026-11-30T01:00:00.000Z',end:'2026-11-30T02:00:00.000Z'};const props=C.properties(v,{start:'2026-11-30',end:null});assert.equal(props['Date'].date.start,v.start);assert.equal(props['Date'].date.end,v.end);});
test('Calendar converts an all-day date range to timed',()=>{const v={title:'Timed range',allDay:false,start:'2026-11-30T01:00:00.000Z',end:'2026-12-01T02:00:00.000Z'};assert.equal(C.properties(v,{start:'2026-11-30',end:'2026-12-01'})['Date'].date.end,v.end);});
test('full reconciliation propagates all-day to timed Calendar edits',()=>{const v={title:'Timed',allDay:false,start:'2026-11-30T01:00:00.000Z',end:'2026-11-30T02:00:00.000Z'};const {p,e}=linked(val(),v,val());const h=harness([p],[e]);h.ctx.syncNow();assert.equal(h.writes[0][0],'notion');assert.equal(h.writes[0][3].properties['Date'].date.start,v.start);});
test('custom Notion names roundtrip without writing default properties',()=>{const fields={title:'Task',date:'Scheduled',link:'CalendarKey'};const p={properties:{Task:{title:[{plain_text:'Example'}]},Scheduled:{date:{start:'2027-02-01',end:null}}}};const v=C.notion(p,fields);const props=C.properties(v,undefined,fields);assert.deepEqual(Object.keys(props).sort(),['Scheduled','Task']);assert.equal(props.Task.title[0].text.content,'Example');});
test('no start-date filter is applied by default',()=>assert.equal(C.inScope({allDay:true,start:'2001-01-01'}),true));
