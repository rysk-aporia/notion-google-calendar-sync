var SyncRuntime = (function () {
  function config() {
    var p = PropertiesService.getScriptProperties();
    var c = {p:p, source:p.getProperty('NOTION_DATA_SOURCE_ID'),
      token:p.getProperty('NOTION_TOKEN'), calendar:p.getProperty('GOOGLE_CALENDAR_ID'),
      namespace:'ncs1', since:p.getProperty('SYNC_START_DATE') || '', deadline:Date.now()+240000, calls:0, lastNotion:0};
    if(!c.source || !/^[0-9a-fA-F-]{32,36}$/.test(c.source))throw new Error('Set NOTION_DATA_SOURCE_ID');
    c.timeZone=p.getProperty('TIME_ZONE') || 'Etc/UTC';
    c.calendarName=p.getProperty('CALENDAR_NAME') || 'Notion Calendar Sync';
    c.fields={title:p.getProperty('NOTION_TITLE_PROPERTY') || 'Name',date:p.getProperty('NOTION_DATE_PROPERTY') || 'Date',link:p.getProperty('NOTION_EVENT_ID_PROPERTY') || 'GoogleEventID'};
    if(new Set(Object.values(c.fields)).size!==3)throw new Error('Property names must be distinct');
    c.boundary='';
    if(c.since) {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(c.since) || SyncCore.day(c.since,0)!==c.since)throw new Error('Invalid SYNC_START_DATE');
      c.boundary=Utilities.parseDate(c.since,c.timeZone,'yyyy-MM-dd').toISOString();
    }
    return c;
  }
  function budget(c) {
    if (Date.now() > c.deadline || c.calls >= 450) throw new Error('Run budget reached; rerun safely');
  }
  function sleep(c, ms) {
    if (Date.now()+ms > c.deadline) throw new Error('Retry exceeds run budget');
    Utilities.sleep(ms);
  }
  function request(c, target, path, method, body, etag) {
    var notion = target === 'n';
    if (notion && !c.token) throw new Error('Set NOTION_TOKEN in Script Properties');
    var url = (notion ? 'https://api.notion.com/v1/' : 'https://www.googleapis.com/calendar/v3/') + path;
    for (var attempt=0; attempt<5; attempt++) {
      budget(c);
      c.calls++;
      if (notion) { sleep(c, Math.max(0, 400-(Date.now()-c.lastNotion))); c.lastNotion=Date.now(); }
      var headers = {Authorization:'Bearer '+(notion ? c.token : ScriptApp.getOAuthToken())};
      if (notion) headers['Notion-Version']='2025-09-03';
      if (etag) headers['If-Match']=etag;
      var options = {method:method || 'get', headers:headers, muteHttpExceptions:true};
      if (body !== undefined) { options.contentType='application/json'; options.payload=JSON.stringify(body); }
      var r = UrlFetchApp.fetch(url, options), code=r.getResponseCode();
      if (code >= 200 && code < 300) return r.getContentText() ? JSON.parse(r.getContentText()) : {};
      // Never retry Notion page creation: outcome may be ambiguous, journal prevents duplicates.
      var unsafe = method === 'post' && ((notion && path === 'pages') || (!notion && path === 'calendars'));
      var responseHeaders = r.getAllHeaders(), retryAfter = Object.keys(responseHeaders).find(k => k.toLowerCase()==='retry-after');
      var retryable = code===429 || code>=500 || (!notion && code===403 && /rateLimitExceeded|userRateLimitExceeded/.test(r.getContentText()));
      if (!unsafe && retryable && attempt<4) {
        var delay=retryAfter ? Number(responseHeaders[retryAfter])*1000 : Math.pow(2,attempt)*1000+Math.floor(Math.random()*250);
        sleep(c, delay); continue;
      }
      // Expose machine-readable reasons only; never log response bodies or credentials.
      var reasons=[];
      if(!notion) { try {
        var detail=JSON.parse(r.getContentText()).error || {};
        (detail.errors || []).concat(detail.details || []).forEach(x=>{
          if(typeof x.reason==='string' && /^[A-Za-z0-9_]+$/.test(x.reason)) reasons.push(x.reason);
        });
      } catch(ignored) {} }
      var error = new Error(target+' HTTP '+code+(reasons.length?' ['+reasons.join(',')+']':''));
      error.code=code; error.reasons=reasons; throw error;
    }
  }
  function notion(c, path, method, body) { return request(c,'n',path,method,body); }
  function path(c) { return 'calendars/'+encodeURIComponent(c.calendar)+'/events'; }
  function google(c, suffix, method, body, etag) { return request(c,'g',path(c)+(suffix || ''),method,body,etag); }
  function pages(c) {
    var out=[], cursor;
    do {
      var q={page_size:100}; if(cursor) q.start_cursor=cursor;
      var r=notion(c,'data_sources/'+c.source+'/query','post',q);
      out=out.concat(r.results); cursor=r.has_more?r.next_cursor:null;
      if(r.has_more && !cursor) throw new Error('Missing Notion cursor');
    } while(cursor);
    return out;
  }
  function events(c) {
    var out=[], cursor;
    do {
      var r=google(c,'?maxResults=2500&showDeleted=true&singleEvents=false'+(cursor?'&pageToken='+encodeURIComponent(cursor):''));
      out=out.concat(r.items || []); cursor=r.nextPageToken;
    } while(cursor);
    return out;
  }
  function schema(c) {
    var s=notion(c,'data_sources/'+c.source).properties;
    [[c.fields.title,'title'],[c.fields.date,'date']].forEach(x=>{
      if(!s[x[0]] || s[x[0]].type!==x[1]) throw new Error('Schema mismatch: '+x[0]);
    });
    if(!s[c.fields.link] || s[c.fields.link].type!=='rich_text') throw new Error('Add GoogleEventID rich_text property first');
    return s;
  }
  function link(p,c) { return (p.properties[c && c.fields ? c.fields.link : "GoogleEventID"].rich_text || []).map(x=>x.plain_text || x.text.content).join(''); }
  function setLink(c,p,id) {
    return notion(c,'pages/'+p.id,'patch',{properties:{[c.fields.link]:{rich_text:[{text:{content:id}}]}}});
  }
  function meta(c,e) {
    var m=e.extendedProperties && e.extendedProperties.private || {};
    if(m.ncs!==c.namespace || m.source!==c.source) return null;
    return m;
  }
  function stamp(c,e,pageId,base) {
    var m=Object.assign({},e.extendedProperties && e.extendedProperties.private || {},
      {ncs:c.namespace,source:c.source,page:pageId});
    // Private values have a 1024-byte limit; store only a SHA-256 baseline.
    m.base=hash(base);
    return {private:m};
  }
  function hash(v) {
    return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(v),Utilities.Charset.UTF_8)
      .map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('');
  }
  function locked(fn, skipIfBusy) {
    var lock=LockService.getScriptLock();
    if(!lock.tryLock(1000)) {
      if(skipIfBusy) { console.log('Sync skipped: another execution is running'); return {skipped:true}; }
      throw new Error('Another sync is running');
    }
    try{return fn();}finally{lock.releaseLock();}
  }
  function validateCalendar(c) {
    if(!c.calendar || c.calendar==='primary') throw new Error('Dedicated calendar required');
    if(c.p.getProperty('DEDICATED_CALENDAR_ID')!==c.calendar) throw new Error('Calendar was not created by setupNewCalendar');
    return request(c,'g','calendars/'+encodeURIComponent(c.calendar));
  }
  return {config:config,request:request,notion:notion,google:google,pages:pages,events:events,schema:schema,
    link:link,setLink:setLink,meta:meta,stamp:stamp,hash:hash,locked:locked,validateCalendar:validateCalendar,budget:budget};
})();
