/* Pure transformations: only title and execution date are synchronized. */
var SyncCore = (function () {
  function day(s, delta) {
    return new Date(Date.parse(s + 'T00:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
  }
  function instant(s) {
    if (!/(Z|[+-]\d\d:\d\d)$/.test(s)) throw new Error('Datetime requires explicit offset');
    return new Date(s).toISOString();
  }
  function validate(v) {
    if (!v || typeof v.title !== 'string' || !v.start || !v.end) throw new Error('Invalid event');
    if (v.allDay) {
      if (![v.start, v.end].every(s => /^\d{4}-\d{2}-\d{2}$/.test(s) && day(s, 0) === s)) throw new Error('Invalid day');
    } else { instant(v.start); instant(v.end); }
    if (v.end <= v.start) throw new Error('End must follow start');
    if (v.title.length > 2000) throw new Error('Title exceeds safe Notion limit');
    return v;
  }
  function notion(p, fields) {
    fields=fields || {title:"Name",date:"Date"};
    var d = p.properties[fields.date].date;
    if (!d || p.archived || p.in_trash) return null;
    var title = p.properties[fields.title].title.map(x => x.plain_text === undefined ? x.text.content : x.plain_text).join('');
    var allDay = /^\d{4}-\d{2}-\d{2}$/.test(d.start);
    return validate({title: title, allDay: allDay,
      start: allDay ? d.start : instant(d.start),
      end: allDay ? day(d.end || d.start, 1) : (d.end ?
        (instant(d.end)===instant(d.start) ? new Date(Date.parse(instant(d.start))+60000).toISOString() : instant(d.end)) :
        new Date(Date.parse(instant(d.start)) + 3600000).toISOString())});
  }
  function calendar(e) {
    if (e.status === 'cancelled') return null;
    var allDay = !!e.start.date;
    return validate({title: e.summary || '', allDay: allDay,
      start: allDay ? e.start.date : instant(e.start.dateTime),
      end: allDay ? e.end.date : instant(e.end.dateTime)});
  }
  function properties(v, originalDate, fields) {
    fields=fields || {title:"Name",date:"Date"};
    validate(v);
    var end = v.allDay ? day(v.end, -1) : v.end;
    // Preserve a missing end when a Calendar title-only edit occurs.
    if (v.allDay && end === v.start) end = null;
    var originalTimed = originalDate && typeof originalDate.start==='string' && originalDate.start.includes('T');
    if (originalTimed && !originalDate.end && !v.allDay &&
        instant(originalDate.start) === v.start && Date.parse(v.end) - Date.parse(v.start) === 3600000) end = null;
    if (originalTimed && originalDate.end && originalDate.end.includes('T') && !v.allDay && instant(originalDate.start)===instant(originalDate.end) &&
        instant(originalDate.start)===v.start && Date.parse(v.end)-Date.parse(v.start)===60000) end=originalDate.end;
    return {[fields.title]: {title: v.title ? [{text: {content: v.title}}] : []},
      [fields.date]: {date: {start: v.start, end: end}}};
  }
  function event(v) {
    validate(v);
    return {summary: v.title,
      start: v.allDay ? {date: v.start} : {dateTime: v.start},
      end: v.allDay ? {date: v.end} : {dateTime: v.end}};
  }
  function equal(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function decide(n, g, base) {
    if (!n || !g) return 'inactive';
    if (equal(n, g)) return 'equal';
    if (!base) return 'conflict';
    var nc = !equal(n, base), gc = !equal(g, base);
    return nc && gc ? 'conflict' : nc ? 'toCalendar' : gc ? 'toNotion' : 'equal';
  }
  function eventId(pageId) { return 'a' + pageId.replace(/-/g, '').toLowerCase(); }
  function inScope(v, since, boundary) {
    if(!since)return !!v;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(since) || day(since,0)!==since)throw new Error('Invalid SYNC_START_DATE');
    return !!v && (v.allDay ? v.start>=since : Date.parse(v.start)>=Date.parse(boundary || since+'T00:00:00Z'));
  }
  return {day:day, notion:notion, calendar:calendar, properties:properties,
    event:event, equal:equal, decide:decide, eventId:eventId,inScope:inScope};
})();
if (typeof module !== 'undefined') module.exports = SyncCore;
