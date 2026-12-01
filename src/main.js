function dryRun() { return runSync_(true); }
function syncNow() {
  if(PropertiesService.getScriptProperties().getProperty('SYNC_ENABLED')!=='true') throw new Error('SYNC_ENABLED is not true');
  return runSync_(false);
}
function runSync_(dry) {
  return SyncRuntime.locked(function(){
    var R=SyncRuntime, C=SyncCore, c=R.config();
    R.schema(c); R.validateCalendar(c);
    var pages=R.pages(c), events=R.events(c), report={dryRun:dry, counts:{pages:pages.length,events:events.length}, actions:[]};
    var pm={}, em={}, claimed={}, links={}, blocked={};
    function log(action,id){ report.actions.push({action:action,id:id}); }
    pages.forEach(p=>{pm[p.id]=p; var id=R.link(p,c); if(id){(links[id] || (links[id]=[])).push(p.id);} });
    events.forEach(e=>{ em[e.id]=e; var m=R.meta(c,e); if(m && m.page) {
      if(claimed[m.page]) blocked[m.page]=true; else claimed[m.page]=e.id;
    }});
    Object.keys(links).forEach(id=>{if(links[id].length>1) links[id].forEach(pid=>{blocked[pid]=true;});});
    // No writes before the complete remote scan and structural validation above.
    pages.forEach(function(snapshot){
      R.budget(c);
      var p=snapshot, pid=p.id, id=R.link(p,c), eid=id || claimed[pid] || C.eventId(pid), e=em[eid];
      if(blocked[pid]) {log('duplicate-link',pid);return;}
      if(id && claimed[pid] && id!==claimed[pid]) {log('link-conflict',pid);return;}
      var n;
      try {n=C.notion(p,c.fields);}catch(err){log('invalid-notion',pid);return;}
      if(!n){log('inactive',pid);return;}
      if(!C.inScope(n,c.since,c.boundary)){log('outside-date-range',pid);return;}
      if(!e && (id || claimed[pid])){log('missing-event-no-recreate',pid);return;}
      if(!e){
        log('create-calendar',pid);
        if(dry)return;
        // Re-read Notion immediately before writing to avoid stale scan snapshots.
        p=R.notion(c,'pages/'+pid); if(p.last_edited_time!==snapshot.last_edited_time) {log('changed-during-run',pid);return;}
        var body=C.event(n); body.id=eid; body.extendedProperties=R.stamp(c,{},pid,n);
        try{e=R.google(c,'','post',body);}catch(err){
          if(err.code!==409)throw err;
          e=R.google(c,'/'+eid);
          var recovered=R.meta(c,e);
          if(!recovered || recovered.page!==pid || e.status==='cancelled') {log('id-collision-or-deleted',pid);return;}
        }
        // Save link even if a previous successful insert response was lost.
        R.setLink(c,p,e.id); return;
      }
      if(e.status==='cancelled'){log('deleted-event-no-recreate',pid);return;}
      if(e.recurrence || e.recurringEventId || e.eventType && e.eventType!=='default') {log('unsupported-event',e.id);return;}
      var m=R.meta(c,e);
      if(!m && id && c.p.getProperty('IMPORT_'+e.id) && C.equal(n,C.calendar(e))) {
        log('recover-import',pid);
        if(!dry) {
          R.google(c,'/'+encodeURIComponent(e.id),'patch',{extendedProperties:R.stamp(c,e,pid,n)},e.etag);
          c.p.deleteProperty('IMPORT_'+e.id);
        }
        return;
      }
      if(!m || m.page!==pid) {log('ownership-conflict',pid);return;}
      var g;
      try{g=C.calendar(e);}catch(err){log('invalid-calendar',e.id);return;}
      if(!C.inScope(g,c.since,c.boundary)){log('outside-date-range',pid);return;}
      var nh=R.hash(n), gh=R.hash(g), action;
      if(nh===gh) action='equal';
      else if(!m.base || (nh!==m.base && gh!==m.base)) action='conflict';
      else action=nh!==m.base?'toCalendar':'toNotion';
      log(action,pid);
      if(dry || action==='conflict')return;
      if(action==='equal' && m.base===nh && id){if(!dry)c.p.deleteProperty('IMPORT_'+e.id);return;}
      p=R.notion(c,'pages/'+pid);
      if(p.last_edited_time!==snapshot.last_edited_time){log('changed-during-run',pid);return;}
      var fresh=R.google(c,'/'+encodeURIComponent(e.id));
      if(fresh.etag!==e.etag){log('changed-during-run',e.id);return;}
      if(action==='toCalendar') {
        var patch=C.event(n); patch.extendedProperties=R.stamp(c,e,pid,n);
        R.google(c,'/'+encodeURIComponent(e.id),'patch',patch,e.etag);
      } else if(action==='toNotion') {
        // Notion has no conditional writes; this re-read narrows but cannot remove its race window.
        R.notion(c,'pages/'+pid,'patch',{properties:C.properties(g,p.properties[c.fields ? c.fields.date : "Date"].date,c.fields)});
        R.google(c,'/'+encodeURIComponent(e.id),'patch',{extendedProperties:R.stamp(c,e,pid,g)},e.etag);
      } else {
        R.google(c,'/'+encodeURIComponent(e.id),'patch',{extendedProperties:R.stamp(c,e,pid,n)},e.etag);
      }
      if(!id)R.setLink(c,p,e.id);
    });
    events.forEach(function(e){
      R.budget(c);
      if(e.status==='cancelled')return;
      if(R.meta(c,e) || links[e.id])return;
      if(e.extendedProperties && e.extendedProperties.private && (e.extendedProperties.private.ncs || e.extendedProperties.private.notionId)) {log('foreign-or-legacy-event',e.id);return;}
      if(e.recurrence || e.recurringEventId || e.eventType && e.eventType!=='default') {log('unsupported-event',e.id);return;}
      var g;try{g=C.calendar(e);}catch(err){log('invalid-calendar',e.id);return;}
      if(!C.inScope(g,c.since,c.boundary)){log('outside-date-range',e.id);return;}
      var key='IMPORT_'+e.id, journal=c.p.getProperty(key);
      if(journal){log('pending-import-review',e.id);return;}
      log('create-notion',e.id);if(dry)return;
      var fresh=R.google(c,'/'+encodeURIComponent(e.id));
      if(fresh.etag!==e.etag){log('changed-during-run',e.id);return;}
      // Persist before the non-idempotent create. Never blindly retry an uncertain create.
      c.p.setProperty(key,JSON.stringify({status:'pending',at:new Date().toISOString()}));
      var props=C.properties(g,undefined,c.fields); props[c.fields ? c.fields.link : "GoogleEventID"]={rich_text:[{text:{content:e.id}}]};
      var p=R.notion(c,'pages','post',{parent:{type:'data_source_id',data_source_id:c.source},properties:props});
      c.p.setProperty(key,JSON.stringify({status:'created',page:p.id}));
      R.google(c,'/'+encodeURIComponent(e.id),'patch',{extendedProperties:R.stamp(c,e,p.id,g)},e.etag);
      c.p.deleteProperty(key);
    });
    // Pending imports whose page exists can be recovered by the ordinary page loop.
    // Keep uncertain journal entries until an operator verifies them; never auto-clear.
    var totals={}; report.actions.forEach(a=>{totals[a.action]=(totals[a.action]||0)+1;});
    console.log(JSON.stringify({dryRun:dry,since:c.since || '',counts:report.counts,totals:totals,
      issues:report.actions.filter(a=>!['equal','inactive','outside-date-range','create-calendar','create-notion'].includes(a.action)).slice(0,50)}));
    if(dry) c.p.setProperty('LAST_DRY_RUN',JSON.stringify({at:Date.now(),source:c.source,calendar:c.calendar,fields:c.fields,timeZone:c.timeZone,since:c.since || '',
      issues:report.actions.filter(a=>!['equal','inactive','outside-date-range','create-calendar','create-notion'].includes(a.action)).length}));
    return report;
  }, true);
}

function setupNotionLinkProperty() {
  return SyncRuntime.locked(function(){var R=SyncRuntime,c=R.config(),s=R.notion(c,'data_sources/'+c.source).properties;
    if(s[c.fields.link]){if(s[c.fields.link].type!=='rich_text')throw new Error('GoogleEventID type mismatch');return;}
    R.notion(c,'data_sources/'+c.source,'patch',{properties:{[c.fields.link]:{rich_text:{}}}});
  });
}
function setupNewCalendar() {
  return SyncRuntime.locked(function(){
    var R=SyncRuntime,c=R.config();
    if(c.p.getProperty('DEDICATED_CALENDAR_ID'))return;
    if(c.p.getProperty('CALENDAR_CREATE_PENDING'))throw new Error('Previous calendar create uncertain; inspect Calendar before retry');
    c.p.setProperty('CALENDAR_CREATE_PENDING','true');
    var result;
    try { result=R.request(c,'g','calendars','post',{summary:c.calendarName,timeZone:c.timeZone}); }
    catch(error) {
      // Explicit rejection means no calendar was created. Keep uncertain outcomes blocked.
      if([400,401,403].includes(error.code))c.p.deleteProperty('CALENDAR_CREATE_PENDING');
      throw error;
    }
    c.p.setProperties({GOOGLE_CALENDAR_ID:result.id,DEDICATED_CALENDAR_ID:result.id});
    c.p.deleteProperty('CALENDAR_CREATE_PENDING');
  });
}
function enableSync() {
  return SyncRuntime.locked(function(){
    var c=SyncRuntime.config(), raw=c.p.getProperty('LAST_DRY_RUN'), r=raw && JSON.parse(raw);
    if(!r || r.source!==c.source || r.calendar!==c.calendar || JSON.stringify(r.fields)!==JSON.stringify(c.fields) || r.timeZone!==c.timeZone || r.since!==(c.since || '') || r.issues || Date.now()-r.at>3600000)throw new Error('Run dryRun and resolve issues within one hour');
    SyncRuntime.schema(c); SyncRuntime.validateCalendar(c);
    var existing=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncNow');
    if(!existing.length)ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(5).create();
    existing.slice(1).forEach(t=>ScriptApp.deleteTrigger(t));
    c.p.setProperty('SYNC_ENABLED','true');
  });
}
function disableSync() {
  return SyncRuntime.locked(function(){
    PropertiesService.getScriptProperties().setProperty('SYNC_ENABLED','false');
    ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncNow').forEach(t=>ScriptApp.deleteTrigger(t));
  });
}

// Read-only connectivity diagnostic: does not create or change calendars.
function diagnoseGoogleCalendar() {
  var c=SyncRuntime.config();
  SyncRuntime.request(c,'g','users/me/calendarList?maxResults=1');
  console.log('Google Calendar API: read access OK');
}
