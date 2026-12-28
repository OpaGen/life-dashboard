import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agendaDays} from '../public/agenda.mjs';

test('calendar includes ongoing events, Monday to Sunday and exclusive all-day ends',()=>{
  const now = new Date(2026,11,31,15);
  const events = [
    {title:'A',start:'2026-12-28',end:'2026-12-29',allDay:true},
    {title:'B',start:'2026-12-31T23:30:00',end:'2027-01-01T01:00:00'},
    {title:'C',start:'2027-01-03',end:'2027-01-05',allDay:true}
  ];
  const rows = i => agendaDays(events,i,now).flatMap(day=>day.rows);
  assert.equal(rows(0)[0].when,'23:30–24:00');
  assert.equal(rows(1)[0].when,'00:00–01:00');
  assert.deepEqual(rows(2).map(e=>e.title),['A','B','B','C']);
  assert.deepEqual(rows(3).map(e=>e.title),['A','B']);
});

test('Google embed link works without a key and secret iCal can replace it',async()=>{
  const {calendarSettings,calendarReader} = await import('../src/calendar.mjs');
  const id='example@gmail.com';
  const config=calendarSettings({id:'https://calendar.google.com/calendar/embed?src=example%40gmail.com&ctz=Europe%2FMoscow',key:''});
  assert.deepEqual(config,{id});
  const secret='https://calendar.google.com/calendar/ical/example%40gmail.com/private-abc012/basic.ics';
  const saved=calendarSettings({id,key:'',ics:secret},config);
  assert.deepEqual(calendarSettings({id,key:''},saved),saved);
  const read=calendarReader(async url=>{
    if (url.href!==secret) return new Response(null,{status:404});
    return new Response(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:1','SUMMARY:Встреча','DTSTART;VALUE=DATE:20261203','DTEND;VALUE=DATE:20261204','RRULE:FREQ=WEEKLY;COUNT=2','END:VEVENT','END:VCALENDAR'].join('\r\n'));
  });
  const date=new Date(2026,11,2);
  assert.match((await read(config,date)).error,/iCal/);
  assert.deepEqual((await read(saved,date)).events.map(e=>e.start),['2026-12-03','2026-12-10']);
});
