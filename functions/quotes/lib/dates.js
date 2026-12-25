'use strict';
const QUARTER_HOUR = 15 * 60 * 1000;
const formats = new Map();

function isTimeZone(zone) {
  try {
    return Boolean(zone) && Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }));
  } catch {
    return false;
  }
}

// Date and time in the zone, as '2026-12-31 23:45'.
function localTime(ms, zone) {
  if (!formats.has(zone)) {
    formats.set(zone, new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }));
  }
  const p = Object.fromEntries(formats.get(zone).formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

const isDate = (text) => typeof text === 'string' && /^20\d\d-\d\d-\d\d$/.test(text)
  && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

// The first moment after the given date in the zone. Steps back in quarter hours from a time
// that is surely the next day, so days with 23 or 25 hours and a missing midnight are right too.
function endOfDay(date, zone) {
  let t = Date.parse(`${date}T00:00:00Z`) + 48 * 3600 * 1000;
  while (localTime(t - QUARTER_HOUR, zone).slice(0, 10) > date) t -= QUARTER_HOUR;
  return t;
}

const startOfDay = (date, zone) => {
  const before = new Date(Date.parse(`${date}T00:00:00Z`) - 24 * 3600 * 1000).toISOString().slice(0, 10);
  return endOfDay(before, zone);
};

module.exports = { isTimeZone, isDate, localTime, endOfDay, startOfDay };
