'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseDecimal, totals, decimal } = require('../functions/quotes/lib/money');
const { endOfDay, startOfDay, isDate, localTime } = require('../functions/quotes/lib/dates');
const { readConfig } = require('../functions/quotes/lib/config');
const { toCsv } = require('../functions/quotes/lib/csv');

const line = (quantity, price) => ({ quantity: parseDecimal(quantity, 6, 3), unitCents: parseDecimal(price, 7, 2) });
const sum = (lines, tax) => totals(lines, parseDecimal(tax, 2, 3));

test('money: halves go up, for each line and once for the tax', () => {
  // 0.5 x 0.01 = 0.005, which becomes 0.01 on each line.
  assert.deepEqual(sum([line('0.5', '0.01'), line('0.5', '0.01')], '0'), { lineCents: [1, 1], subtotal: 2, tax: 0, total: 2 });
  assert.equal(sum([line('0.499', '0.01')], '0').total, 0);
  // 1.005 x 1.00 is a well-known trap with floating point numbers: it must be 1.01.
  assert.equal(sum([line('1.005', '1.00')], '0').total, 101);
  // Tax on the sum: 3 x 0.05 = 0.15 at 10% is 0.015, so 0.02. Per line it would be 0.03.
  assert.equal(sum([line('1', '0.05'), line('1', '0.05'), line('1', '0.05')], '10').tax, 2);
  assert.deepEqual(sum([line('1.5', '40.00'), line('3', '9.99')], '8.875'), { lineCents: [6000, 2997], subtotal: 8997, tax: 798, total: 9795 });
});

test('money: large amounts stay exact, and too large ones are refused', () => {
  assert.equal(sum([line('99.999', '9999999.99')], '0').total, 99998999900);
  assert.throws(() => sum([line('999999', '9999999.99')], '0'), { code: 'TOO_LARGE' });
});

test('money: only plain decimals are read', () => {
  for (const text of ['', '.5', '1.', '1,5', '-1', '+1', '1e3', ' 1', '1.2345', '1234567', 1, null, undefined, '٣', '1\n']) {
    assert.equal(parseDecimal(text, 6, 3), null, String(text));
  }
  assert.equal(parseDecimal('1.5', 6, 3), 1500n);
  assert.deepEqual([decimal(5, 2), decimal(1250, 2), decimal(1500, 3, true), decimal(10000, 3, true), decimal(0, 3, true)], ['0.05', '12.50', '1.5', '10', '0']);
});

test('dates: a quote is valid until the end of the day in the time zone of the business', () => {
  const iso = (date, zone) => new Date(endOfDay(date, zone)).toISOString();
  assert.equal(iso('2027-01-31', 'UTC'), '2027-02-01T00:00:00.000Z');
  assert.equal(iso('2027-01-31', 'America/New_York'), '2027-02-01T05:00:00.000Z');
  assert.equal(iso('2027-01-31', 'Asia/Kolkata'), '2027-01-31T18:30:00.000Z');
  assert.equal(iso('2027-01-31', 'Pacific/Kiritimati'), '2027-01-31T10:00:00.000Z');
  assert.equal(iso('2027-01-31', 'Pacific/Pago_Pago'), '2027-02-01T11:00:00.000Z');
  // Clocks change on these days, so they have 23 and 25 hours.
  assert.equal(iso('2027-03-14', 'America/New_York'), '2027-03-15T04:00:00.000Z');
  assert.equal(iso('2027-11-07', 'America/New_York'), '2027-11-08T05:00:00.000Z');
  // In Cairo the clock goes from 23:59 to 01:00 when summer time starts.
  const end = endOfDay('2027-04-29', 'Africa/Cairo');
  assert.equal(localTime(end - 1, 'Africa/Cairo'), '2027-04-29 23:59');
  assert.equal(localTime(end, 'Africa/Cairo'), '2027-04-30 01:00');
  assert.equal(startOfDay('2027-02-01', 'Asia/Kolkata'), endOfDay('2027-01-31', 'Asia/Kolkata'));
});

test('dates: only real days', () => {
  assert.equal(isDate('2028-02-29'), true);
  for (const text of ['2027-02-29', '2027-13-01', '2027-1-1', '27-01-01', '2027-01-01T00:00', '', null, 20270101]) assert.equal(isDate(text), false, String(text));
});

test('settings: a half finished setup is noticed', () => {
  const good = { STAFF_KEY: 'x'.repeat(24), BUSINESS_NAME: 'A', CURRENCY: 'eur', TIME_ZONE: 'Europe/Berlin' };
  assert.deepEqual(readConfig(good).problems, []);
  for (const change of [{ STAFF_KEY: 'replace-me' }, { STAFF_KEY: undefined }, { BUSINESS_NAME: ' ' }, { CURRENCY: 'JPY' }, { CURRENCY: 'KWD' },
    { CURRENCY: 'XXQ' }, { CURRENCY: '' }, { TIME_ZONE: 'Berlin' }, { TIME_ZONE: '' }]) {
    assert.equal(readConfig({ ...good, ...change }).problems.length, 1, JSON.stringify(change));
  }
});

test('CSV: text from customers cannot become a formula', () => {
  assert.equal(toCsv([['=1+1', '+1', '-1', '@x', ' =1', '\t=1', 'a,"b"\n', 'O\'Brien', 'ok', 5]]),
    '\uFEFF"\'=1+1","\'+1","\'-1","\'@x","\' =1","\'\t=1","a,""b""\n","O\'Brien",ok,5\r\n');
});

test('the app is always passed to the service class, with a scope', () => {
  const dir = path.join(__dirname, '../functions/quotes/lib');
  const code = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.equal(code.match(/new Datastore\(/g).length, code.match(/new Datastore\(app\)/g).length);
  assert.equal(code.match(/zcAuth\.init\(/g).length, code.match(/zcAuth\.init\(req, \{ scope: 'admin' \}\)/g).length);
});

test('the tables stay within the default of two unique Var Char columns, and the README says the same', () => {
  const { createFakeCatalyst } = require('../dev/fake-catalyst');
  const tables = require('../dev/schema');
  createFakeCatalyst({ tables });
  const unique = { type: 'varchar', max: 40, unique: true };
  assert.throws(() => createFakeCatalyst({ tables: { T: { a: unique, b: unique, c: unique } } }), /two|2 unique/);
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  for (const [name, columns] of Object.entries(tables)) {
    const section = readme.split(`**${name}**`)[1].split('\n\n')[1];
    const rows = [...section.matchAll(/^\| `(\w+)` \| ([^|]+) \| (Yes)? ?\|$/gm)].map(([, column, type, yes]) => [column, type.trim(), Boolean(yes)]);
    const expected = Object.entries(columns).map(([column, c]) => [column, { varchar: `Var Char (${c.max})`, text: 'Text', bigint: 'BigInt' }[c.type], Boolean(c.unique)]);
    assert.deepEqual(rows, expected);
  }
});

test('exact 1.x versions of the SDK are locked', () => {
  const lock = require('../functions/quotes/package-lock.json').packages;
  assert.equal(lock['node_modules/@zcatalyst/auth'].version, '1.0.1');
  assert.equal(lock['node_modules/@zcatalyst/datastore'].version, '1.0.0');
});
