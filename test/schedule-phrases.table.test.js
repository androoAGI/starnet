/* node test/schedule-phrases.table.test.js — WHAT PEOPLE TYPE FOR A TIME, and what it means (0.17 hold, r5s-2, r5s-3, r5s-6). One line per meaning,
   the phrases behind it. The meaning is written down by hand, not taken from the reader:
     "+1 09:00"  the day after today          "+0 23:55"  today                "next 09:00"  the next time a clock shows it
     "mon 09:00" the coming Monday, not today "2027-01-15 09:00" that date     "0 9 * * 1"   repeating, as cron     "2h"  from now     "every 30m"
     "no"        refused with the sentence that shows how to write it: something in it cannot be kept, or can mean two things
   Read in New York and Berlin, on a Thursday afternoon, just before midnight, and on the evening before the clocks change. */
'use strict';
const A = require('./_assert.js');
const cron = require(process.env.CRON_UNDER_TEST || '../sidecar/cron.js');

const TABLE = {
  // ---- once: a day and an hour
  '+1 09:00': `tomorrow at 9am|tomorrow at 9|tomorrow 9am|tomorrow at 9 am|tomorrow at 9:00|tomorrow 09:00|tomorrow at 9:00am|tomorrow at 09:00|9am tomorrow|at 9am tomorrow|9:00 tomorrow|09:00 tomorrow
    |run tomorrow at 9am|remind me tomorrow at 9am|one time tomorrow at 9am|@ 9am tomorrow|tomorrow @9am|tomorrow @ 9 am|tomorrow at 9am sharp|once tomorrow at 9am|only tomorrow at 9am|just once tomorrow at 9am
    |tomorrow at 9am once|tomorrow, 9am|tomorrow - 9am|(tomorrow 9am)|Tomorrow at 9 A.M.|tomorrow at 9 a.m.|tomorrow at 9 o'clock|tomorrow at 9 o’clock|tomorrow 9 o'clock|tomorrow morning at 9|tomorrow morning at 9am|tomorrow morning
    |tomorrow at 9 in the morning|at 9 tomorrow morning|by 9am tomorrow|tomorrow around 9am|tomorrow at about 9am|tomorrow at 9am please|please run it tomorrow at 9am|tomorrow at 9am my time|tomorrow at 9am local time
    |tomorrow|tomorrow 0900|tomorrow at 0900|tomorrow at 0900 hrs|tomorrow at 0900h|tomorrow at 9h00|tomorrow 09h|tomorrow at 9h|tomorrow at 09.00|tomorrow 9.00|tomorrow at 09:00 uhr|tomorrow 9 uhr|tomorrow at nine|tomorrow at nine am
    |tomorrow at nine o'clock|do it tomorrow at 9am|check it tomorrow at 9am|start tomorrow at 9am|send me the report tomorrow at 9am|email Kim tomorrow at 9am|tomorrow at exactly 9am|tomorrow 9|9 tomorrow|first thing tomorrow|first thing tomorrow at 9am
    |tomorrow at 09:00:00|tomorrow at 9am, once|remind me to call José tomorrow at 9am|wake me tomorrow at 9am|on tomorrow at 9am|tomorrow at 9am!|tomorrow at 9ish|tomorrow at 9-ish|tomorrow at 9am or so|early tomorrow at 9am|tomorrow from 9am|tomorrow at 9am to call mom`,
  '+1 07:00': `tomorrow at 7|tomorrow 7am|tomorrow at seven|tomorrow 7 o'clock|tomorrow 7|7 tomorrow|tomorrow at 7 in the morning`,
  '+1 14:30': `tomorrow at 14:30|tomorrow at 14.30|tomorrow 14.30|14.30 tomorrow|tomorrow at 2.30pm|tomorrow at 2:30 pm|tomorrow 2:30pm|tomorrow at 14h30|tomorrow 14h30|tomorrow at 1430|tomorrow at 1430h|tomorrow 1430 hrs|tomorrow at 14.30h|tomorrow afternoon at 2:30|tomorrow at 230pm|tomorrow at 14:30 hours`,
  '+1 17:00': `tomorrow at 5pm|tomorrow 5pm|5 pm tomorrow|tomorrow at 17:00|tomorrow 17h|tomorrow at 17h|17h tomorrow|tomorrow at 17 uhr|tomorrow afternoon at 5|tomorrow at 5 in the afternoon|tomorrow at 5 p.m.|tomorrow at five pm`,
  '+1 19:30': `tomorrow evening at 7:30|tomorrow evening at 7.30|tomorrow at 7:30 in the evening|tomorrow night at 7:30|tomorrow at 19.30`,
  '+1 12:00': `tomorrow at noon|noon tomorrow|tomorrow at 12 noon|tomorrow at 12pm|tomorrow at midday|tomorrow at 12:00`,
  '+1 00:15': `tomorrow at 0:15|tomorrow at 00:15|tomorrow at 12:15am`,
  '+0 23:55': `today at 23:55|today at 11:55pm|tonight at 11:55|tonight at 11:55pm|tonight at 23.55|later today at 11:55pm|23:55 today|tonight 11:55pm|run today at 23h55|remind me tonight at 11:55|late tonight at 11:55|tonight at 11:55 in the evening`,
  'next 09:00': `at 9am|9am|9 am|run at 9am|remind me at 9am|at 9|at 9:00|9:00|09:00|at 09:00|at 9 am|once at 9am|at 9am once|at 9am please|at 0900|at 9.00|at 9 o'clock|9 o'clock|at 9 in the morning|9 in the morning|at 9am sharp|9am sharp|9:00 local time|@ 9am|@9am|at nine|at 9h|0900`,
  'next 14:30': `at 14:30|14:30|at 14.30|14.30|at 2.30pm|2:30pm|2:30 pm|at 1430|at 14h30|at 2:30 in the afternoon`,
  'next 21:00': `at 9pm|9pm|at 9pm to call mom|remind me at 9pm to call mom|at 21:00|21:00|at 9 at night|at 9 in the evening|9 at night|at 21h|at 21 uhr`,
  // ---- once: a named day of the week
  'mon 09:00': `on monday at 9am|on monday at 9|next monday at 9am|9am monday|at 9am monday|9am on monday|at 9am on monday|9:00 monday|09:00 monday|9.00 monday|9am next monday|coming monday at 9am|the coming monday at 9am|9am mon|run on monday at 9am
    |remind me on monday at 9am|on monday morning|on monday morning at 9|on monday at 0900|on monday at 09h|next monday|on monday|on mon at 9am|once on monday at 9am|this monday at 9am|one time on monday at 9am|9am this coming monday|@ 9am monday|at 9 in the morning on monday|9am, monday`,
  'wed 17:00': `5pm wednesday|on wednesday at 5pm|on wednesday at 17:00|5pm on wednesday|17:00 wednesday|17h on wednesday|on wed at 5pm|on weds at 5pm|next wednesday at 17.00|5pm next wednesday|at 5pm wednesday|on wednesday afternoon at 5`,
  'sun 17:00': `17:00 sunday|5pm sunday|on sunday at 5pm|17.00 sunday|at 17:00 on sunday|on sun at 5 pm`,
  'fri 21:00': `on friday night|on friday night at 9|on friday at 9pm|9pm friday|friday next at 9pm`,
  'nextweek mon 09:00': `next week monday at 9am|monday next week at 9am|on monday next week at 9am|9am monday next week`,
  // ---- once: a date
  '2027-01-15 09:00': `2027-01-15 09:00|2027-01-15T09:00|2027-01-15 9:00|2027-01-15 at 9:00|2027-01-15 at 09:00|2027-01-15 9am|2027-01-15 9 am|2027-01-15 at 9am|2027-01-15 9:00 AM|2027-01-15, 9:00|2027-01-15 09:00:00|2027-01-15 0900|2027-01-15 09.00|2027-01-15 09h00|2027-01-15 09:00 uhr
    |2027-01-15 friday 9am|2027-01-15 at 9 in the morning|2027-01-15 09:00 sharp`,
  '2027-01-15 14:30': `2027-01-15 14:30|2027-01-15 14.30|2027-01-15 at 2.30pm|2027-01-15 2:30 pm|2027-01-15 14h30`,
  '2028-02-29 09:00': `2028-02-29 09:00`,
  // ---- from now
  '120m': `in 2h|2h|in 2 hours|in 2 hrs|120m|in 120 minutes`, '30m': `in 30m|30m|in 30 minutes|in 30 min`, '1440m': `in 1 day|1d|in 24h`, '1020m': `17h|in 17h`,
  // ---- repeating
  'every 30m': `every 30m|every 30 minutes|every 30 min`, 'every 60m': `hourly|every hour|every 1 hour|every 60 minutes`, 'every 120m': `every 2h|every 2 hours`, 'every 1440m': `every day|every 1 day|every 24h`, 'every 2880m': `every 2 days`,
  '0 9 * * *': `every day at 9am|every day at 9|every day at 9:00|every day at 09:00|daily at 9am|daily at 0900|daily 9am|daily at 9|daily|each day at 9am|everyday at 9am|every day 9am|9am every day|9am daily|at 9am daily|9:00 every day|daily 09:00|every morning at 9|every morning at 9am|every morning
    |each morning at 9|every single day at 9am|run every day at 9am|remind me every day at 9am|every day at 9am please|every day at 0900|every day @ 9am|every day at 9 o'clock|every day at nine|every day at 09.00|every day 09.00|every day at 9h|every day 09h|every day 9:00|0900 daily|daily @9am|every day at 9 in the morning
    |every day at 9am sharp|every day at 9am local time|every 9am|every day, 9am|every day at 9 a.m.|every day 9|9 every day|please check it every day at 9am|every day at 9am my time|at 9am every single day|every day around 9am|every day from 9am|check the news every day at 9am|post to slack every day at 9am|0 9 * * *`,
  '0 7 * * *': `every day at 7am|every day at seven|every morning at 7|every day at 7 in the morning|daily 7 o'clock|every day 7`,
  '30 14 * * *': `every day at 14.30|every day at 14:30|every day at 2.30pm|every day at 2:30 pm|every day at 14h30|every day at 1430|daily at 14.30|every afternoon at 2:30|14.30 every day|daily 14:30|every day at 14:30h|every day at 14.30 uhr|every day at 1430 hrs`,
  '15 14 * * *': `every day at 2.15pm|every day at 2.15 pm|every day at 2:15pm|daily at 14.15|every day at 215pm`,
  '0 17 * * *': `every day at 17h|every day at 17:00|every day at 5pm|every day 17h|every day at 17 uhr|daily at 5 pm|every afternoon at 5|every day at 17`,
  '30 19 * * *': `every evening at 7.30|every evening at 7:30|every evening at 7:30pm|every night at 7:30`,
  '0 18 * * *': `every evening|every evening at 6|every evening at 6 in the evening|every day at 6 in the evening`,
  '0 21 * * *': `every night|every night at 9|nightly|nightly at 9|every day at 9 at night|nightly at 9pm`,
  '0 0 * * *': `every day at midnight|every night at midnight|every night at 12|daily at 12am|every day at 0:00|every day at 12 midnight|nightly at midnight`,
  '30 0 * * *': `every night at 12:30|every day at 0:30|every day at 12:30am`,
  '0 2 * * *': `every night at 2|every night at 2am|nightly at 2am|every day at 2am`,
  '0 12 * * *': `every day at noon|every day at 12|every day at 12pm|daily at noon|every day at midday|every day at 12 noon`,
  '0 9,17 * * *': `every day at 9am and 5pm|at 9am and 5pm every day|daily at 9am and 5pm|every day at 9:00 and 17:00|every morning at 9am and evening at 5pm|daily 9am, 5pm|twice a day at 9am and 5pm|twice daily at 9am and 5pm|every day at 9am,5pm`,
  '0 9 * * 1-5': `weekdays at 9am|weekdays 9am|weekdays at 9|weekdays|weekdays 0900|weekdays at 0900|every weekday at 9am|9am weekdays|9am on weekdays|on weekdays at 9am|monday to friday at 9am|monday-friday at 9am|mon-fri 9am|mon-fri at 9am|Mon - Fri at 9:00|9am mon-fri|9am monday to friday
    |monday through friday at 9am|monday–friday 9am|every day monday to friday at 9am|on monday to friday at 9am|weekday mornings at 9am|weekdays at 9 in the morning|every weekday|0 9 * * 1-5|0 9 * * MON-FRI|weekdays 9|mon-fri 9|9 mon-fri|every weekday 9`,
  '45 8 * * 1-5': `weekdays at 8.45|weekdays at 8:45am|weekdays 8:45|every weekday at 8.45am`,
  '0 10 * * 0,6': `weekends at 10am|every weekend at 10|10am on weekends|saturdays and sundays at 10am|saturday and sunday at 10am|sat and sun at 10am`,
  '0 9 * * 1': `every monday at 9am|mondays 9|every monday 9|mondays at 9am|mondays 9am|9am mondays|on mondays at 9am|every monday 9am|9am every monday|monday 9am|monday at 9am|monday at 9|every mon at 9am|every monday|mondays|each monday at 9|every monday morning|every monday morning at 9|weekly on monday at 9am|weekly on mondays at 9am
    |every week on monday at 9am|weekly|weekly at 9am|every week 9|every week at 9am|every 1 week on monday at 9am|0 9 * * MON|0 9 * * 1|mondays at 0900|every monday at 09.00|run every monday at 9am`,
  '0 17 * * 5': `every friday at 5pm|fridays at 17:00|friday at 5pm|every friday at 17h|every friday at 17.00|every friday afternoon at 5`,
  '0 20 * * 1,4': `mondays and thursdays at 8pm|every monday and thursday at 8pm|monday and thursday at 8pm|mondays & thursdays at 20:00|mon, thu at 8pm|8pm mondays and thursdays|8pm monday and thursday`,
  '0 9 * * 1,3,5': `every mon, wed and fri at 9am|monday, wednesday and friday at 9am|mondays, wednesdays and fridays at 9|9am monday, wednesday, friday|mon wed fri at 9am|mon/wed/fri at 9am`,
  '0 9 * * 1-6': `weekdays and saturday at 9am|weekdays and saturdays at 9am|monday to saturday at 9am`, '0 9 * * 1,2,3,5': `monday to wednesday and friday at 9am`,
  '0 0 * * 1': `every sunday night at 12|every sunday night at midnight|sunday nights at midnight`,
  '0 9 1 * *': `monthly|monthly at 9am|every month|the 1st of every month at 9am|1st of every month|first of the month|first day of the month at 9am|every month on the 1st at 9am|monthly on the 1st at 9|the 1st of every month 9|monthly on the 1st 9|on the 1st of each month at 9am`,
  '0 12 15 * *': `on the 15th of every month at noon|15th of the month at 12:00|every month on the 15th at noon|monthly on the 15th at 12pm`,
  '0 10 1,15 * *': `the 1st and 15th of every month at 10am|1st and 15th of each month at 10:00`,
  '30 8 * * 1': `30 8 * * MON|30 8 * * 1|every monday at 8.30|mondays at 8h30`, '0 9 * 1 *': `0 9 * JAN *|0 9 * 1 *`,
  '*/30 9-16 * * *': `every 30 minutes between 9am and 5pm|every 30 minutes from 9 to 5|every 30 min between 9:00 and 17:00|every 30 minutes from 9h00 to 17h00`,
  '0 9-17/2 * * 1-5': `every 2 hours between 9am and 5pm on weekdays|every 2 hours from 9 to 17 monday to friday|every 2 hours on weekdays between 9 and 5`,
  // ---- refused on purpose
  'no': `9am demain|9am tomorow|9am wendesday|every wendesday at 9am|every working day at 9am|every business day at 9am|every day at sunrise|every day after lunch|9am next week|9am christmas|9:00 (New York)|every day at lunch
    |tomorrow at 9am PST|tomorrow at 9am berlin time|tomorrow at 9am berlin|tomorrow at 9am in tokyo|every day at 9am london time|every day at 9am UTC|every day at 9am eastern|2027-01-15 09:00 CET|tomorrow at 9am german time
    |tomorrow at 9am if it rains|tomorrow at 9am unless I cancel|tomorrow after 9am|tomorrow before 9am|tomorrow at 9am or 10am|2 hours after 9am|day after tomorrow at 9am|2 days from now at 9am|in 2 days at 9am|a week from monday at 9am|tomorrow week at 9am
    |tomorrow at 9.5|tomorrow at 9:5|every day at 9 30|every day at half past 9|tomorrow at half past nine|every day at quarter to 9|every day at 9,30|every day at 9-10am|every day at 9 and 17|every day 9am-5pm|every day at 25:00|every day at 24.30|every day at 13am|tomorrow at seven thirty
    |15.01.2027 09:00|15.1. 09:00|15.01 09:00|on 15.01 at 9:01|monday 15.01|01/15/2027 9am|2027/01/15 09:00|2027-1-15 09:00|15 January at 9am|jan 15 9am|every january 15 at 9am|the 15th at 9am|9am on the 15th|every 15th at 9am|9am monday 4 january
    |2027-02-30 09:00|2027-02-30T09:00:00Z|2027-04-31 09:00|2027-02-29 09:00|2027-13-01 09:00|2027-01-15 25:00|2027-01-15|2027-01-15 monday 9am|2027-01-15 09:00 tomorrow|2027-01-15 morning|2027-01-15 at 9am and 5pm|2027-01-15 9am every day
    |mondays at 9am and fridays at 5pm|weekdays at 9am and weekends at 11am|every day at 9:15 and 5:40|every morning and evening at 8|every monday at 9am and at 5pm on friday|tomorrow at 9am and 5pm|next monday and wednesday at 9am|on monday and wednesday at 9am|this monday to friday at 9am
    |every other day at 9am|every other monday at 10am|every 2 weeks on monday|every 2 days at 9am|every second friday at 9am|every day except sunday at 9am|every day but sunday at 9am|every day at 9am until march|every day at 9am until friday|every day at 9am for 5 days|every day at 9am for two weeks|every day at 9am starting monday
    |every day at 9am this week|every monday this month at 9am|every day at 9am from tomorrow|every day at 9am tomorrow|once a week on monday at 9am|twice a day|twice a day at 9am|3 times a day|every day 2 times|mornings at 7|at 9am to call on the 15th|every day from 9am to lunch|every tuesday or thursday at 9am|every payday at 9am|every day at 8, 12 and 18|monday 9|monthly 9|tomorrow morning at 7 in the evening|every school day at 8am|sometime tomorrow|later today|next week sunday at 9am|this weekend at 9am|tomorrow afternoon at 9|the first monday of every month at 9am|the last friday of every month at 5pm|last day of every month
    |the 15th monthly at 9am|the 1st, 10th and 20th of every month at 9am|every month on the 15th and 30th at 9am|every quarter at 9am|every year on jan 1|every monday in march at 9am|30 8 * JANUAR *|0 9 * * MONT|@daily|@weekly|tomorrow night at midnight|on friday night at 1am|every evening at 2|every morning at 12
    |every day at 9:00 every monday in may|9|2h30|5 apples|in 2h30|every 30 minutes from 9am to midnight|every day at 9am 5 minutes earlier|tomorrow monday tuesday at 9am|sometime|soon|tomorrow at 9am, every day but friday|9am today and tomorrow`
};
const NOWS = { 'America/New_York': ['2026-12-24 17:30', '2026-12-24 23:50', '2027-03-13 23:50', '2026-10-31 23:50', '2026-11-01 00:10'], 'Europe/Berlin': ['2026-12-24 17:30', '2027-03-27 23:50', '2026-10-24 23:50', '2026-10-25 00:10'] };
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// a clock in the zone, by Intl alone, and the instant it shows a time (the first one, where the hour comes twice)
const clock = {}, wall = (ms, zone) => (clock[zone] = clock[zone] || new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })).format(ms);
const instant = (text, zone) => { const utc = Date.parse(text.replace(' ', 'T') + 'Z'); for (let h = -14; h <= 12; h++) if (wall(utc + h * 36e5, zone) === text) return utc + h * 36e5; throw new Error('no such time ' + text); };
const plus = (day, n) => new Date(Date.parse(day + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
const list = (f, lo, hi) => { const out = new Set(); for (const part of f.split(',')) { const [span, step] = part.split('/'), [a, b] = span === '*' ? [lo, hi] : span.split('-').map(Number); for (let v = a; v <= (b == null ? (step ? hi : a) : b); v += Number(step || 1)) out.add(v); } return Array.from(out).sort((x, y) => x - y).join(); };
const cronKey = e => { const f = e.split(' '); return [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]].map(([lo, hi], i) => list(f[i], lo, hi)).join(' '); };

function wanted(meaning, now, zone) {
  if (meaning === 'no') return 'refused';
  let m = meaning.match(/^(every )?(\d+)m$/); if (m) return m[1] ? 'every ' + m[2] : 'at ' + wall(now + m[2] * 6e4, zone);
  if (/^\S+ \S+ \S+ \S+ \S+$/.test(meaning)) return 'cron ' + cronKey(meaning);
  const [today, clockNow] = wall(now, zone).split(' '), dow = new Date(today + 'T00:00Z').getUTCDay(), w = meaning.split(' '), time = w.pop();
  if (/^\d{4}-/.test(w[0])) return 'at ' + meaning;
  if (w[0][0] === '+') return w[0] === '+0' && time <= clockNow ? 'refused' : 'at ' + plus(today, +w[0]) + ' ' + time;
  if (w[0] === 'next') return 'at ' + plus(today, time > clockNow ? 0 : 1) + ' ' + time;
  const d = DOW.indexOf(w[w.length - 1]);
  if (w[0] === 'nextweek') return dow === 0 ? 'refused' : 'at ' + plus(today, 7 - dow + d) + ' ' + time;   // on a Sunday nobody knows which week is next
  return 'at ' + plus(today, (d - dow + 7) % 7 || 7) + ' ' + time;
}
function got(phrase, now, zone) {
  const r = cron.parseSchedule(phrase, now, { defaultTz: zone });
  return !r ? 'refused' : r.kind === 'interval' ? 'every ' + r.minutes : r.kind === 'cron' ? 'cron ' + cronKey(r.expr) : 'at ' + wall(r.runAt, zone);
}
module.exports = { TABLE, NOWS, wanted, got, instant };
if (require.main === module) {
  let phrases = 0; const seen = new Set();
  for (const [meaning, text] of Object.entries(TABLE)) for (const phrase of text.split('|').map(x => x.trim())) {
    phrases++; A.ok(phrase && !seen.has(phrase), 'one place in the table: ' + phrase); seen.add(phrase);
    for (const zone of Object.keys(NOWS)) {
      const repeating = /^\S+ \S+ \S+ \S+ \S+$/.test(meaning) || meaning === 'no';
      const wrong = (repeating ? NOWS[zone].slice(0, 1) : NOWS[zone]).map(at => { const now = instant(at, zone), want = wanted(meaning, now, zone), read = got(phrase, now, zone); return read === want ? '' : at + ': ' + read + ', not ' + want; }).filter(Boolean);
      if (wrong.length) A.ok(false, '"' + phrase + '" in ' + zone + ' — ' + wrong[0]);
    }
  }
  A.ok(phrases > 300, phrases + ' phrases');
  // a time in the hour the clocks skip runs that much later, one in the hour that comes twice runs the first time
  A.eq(got('2027-03-14 02:30', instant('2027-03-13 12:00', 'America/New_York'), 'America/New_York'), 'at 2027-03-14 03:30', 'the skipped hour');
  A.eq(cron.parseSchedule('2026-10-25 02:30', instant('2026-10-24 12:00', 'Europe/Berlin'), { defaultTz: 'Europe/Berlin' }).runAt, Date.parse('2026-10-25T00:30Z'), 'the hour that comes twice');
  A.eq(cron.parseSchedule('2027-01-15 09:00', instant('2026-12-24 12:00', 'America/New_York'), { tz: 'Europe/Berlin', defaultTz: 'America/New_York' }).runAt, Date.parse('2027-01-15T08:00Z'), 'a date typed with a zone beside it is read in that zone');
  A.eq(['2027-01-15T09:00-05:00', '2027-01-15T14:00:00.000Z', '2027-01-15 14:00 UTC', '2027-01-15 09:00 EST'].map(s => cron.parseSchedule(s, 0, { defaultTz: 'Europe/Berlin' }).runAt), Array(4).fill(Date.parse('2027-01-15T14:00Z')), 'a date that says its own zone keeps it');
  A.report('schedule-phrases.table');
}
