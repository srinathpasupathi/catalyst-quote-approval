'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { start, quote, KEY } = require('./helpers');

test('from quote to accepted to CSV', async (t) => {
  const app = await start(t);
  const made = await app.create();
  assert.equal(made.status, 201);
  assert.match(made.body.link_path, /^\/q#[A-Za-z0-9_-]{43}$/);
  assert.equal(made.body.quote.state, 'open');
  const token = app.tokenOf(made);

  const seen = (await app.view(token)).body;
  assert.deepEqual([seen.total, seen.tax, seen.lines[0].amount, seen.lines[0].quantity, seen.state], ['97.95', '7.98', '60.00', '1.5', 'open']);

  const said = await app.send('POST', '/api/decide', { token, decision: 'accepted', name: ' Ana\nExample ', note: '=cmd' });
  assert.equal(said.status, 200);
  assert.equal(said.body.recorded, true);
  assert.deepEqual(said.body.quote.decided, { by: 'Ana Example', note: '=cmd', at: '2026-12-25 05:00', decision: 'accepted' });

  const { quotes, more } = (await app.staff('GET', '/api/quotes')).body;
  assert.deepEqual([quotes.length, quotes[0].state, quotes[0].decided.by, more], [1, 'accepted', 'Ana Example', false]);

  const csv = await app.staff('GET', '/api/accepted.csv');
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(csv.text.split('\r\n')[1],
    `${quotes[0].quote_id},1,Ana Example,Garden work,Ana Example,2026-12-25 05:00,America/New_York,USD,89.97,8.875,7.98,97.95,"'=cmd"`);
});

test('only the hash of a link is stored, and staff cannot read the link again', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  assert.ok(!JSON.stringify(app.fake.rows).includes(token));
  assert.equal(app.fake.rows.QuoteVersions[0].link_hash, crypto.createHash('sha256').update(token).digest('hex'));
  const list = await app.staff('GET', '/api/quotes');
  assert.ok(!list.text.includes(token) && !list.text.includes('hash') && !list.text.includes('owner'));
});

test('opening a link, in any way, never answers the quote', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  for (const path of ['/q', `/q?token=${token}&decision=accepted`, `/api/decide?token=${token}&decision=accepted&name=Ana`, '/api/view']) {
    await app.send('GET', path);
  }
  for (let i = 0; i < 3; i += 1) await app.view(token);
  // A form on another website can send this type without asking.
  const form = await app.send('POST', '/api/decide', JSON.stringify({ token, decision: 'accepted', name: 'Ana' }), { 'Content-Type': 'text/plain' });
  assert.equal(form.status, 415);
  assert.equal(app.fake.rows.QuoteOutcomes.length, 0);
  assert.equal((await app.view(token)).body.state, 'open');
});

test('a change makes a new version, and the old link says so', async (t) => {
  const app = await start(t);
  const first = await app.create();
  const id = first.body.quote.quote_id;
  const stored = JSON.stringify(app.fake.rows.QuoteVersions[0]);
  const second = await app.replace(id, 1, { title: 'Garden work, smaller' });
  assert.equal(second.status, 201);
  assert.deepEqual([second.body.quote.quote_id, second.body.quote.version], [id, 2]);
  assert.equal(JSON.stringify(app.fake.rows.QuoteVersions[0]), stored);
  assert.ok(app.fake.log.every((call) => call.path !== '/query' || call.body.query.startsWith('SELECT ')));

  const old = (await app.view(app.tokenOf(first))).body;
  assert.deepEqual(old, { quote_id: id, version: 1, business: 'Example Garden', state: 'replaced' });
  const tried = await app.decide(app.tokenOf(first), 'accepted');
  assert.deepEqual([tried.status, tried.body.recorded, tried.body.quote.state], [409, false, 'replaced']);
  assert.equal((await app.decide(app.tokenOf(second), 'accepted')).body.recorded, true);
});

test('what can be replaced: declined and expired yes, accepted and old versions no', async (t) => {
  const app = await start(t);
  const declined = await app.create();
  await app.decide(app.tokenOf(declined), 'declined');
  assert.equal((await app.replace(declined.body.quote.quote_id, 1)).status, 201);
  assert.equal((await app.view(app.tokenOf(declined))).body.state, 'replaced');
  const again = await app.replace(declined.body.quote.quote_id, 1);
  assert.deepEqual([again.status, again.body.error.code], [409, 'NEWER_VERSION']);

  const accepted = await app.create();
  await app.decide(app.tokenOf(accepted), 'accepted');
  const refused = await app.replace(accepted.body.quote.quote_id, 1);
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'ALREADY_ACCEPTED']);
  assert.equal((await app.view(app.tokenOf(accepted))).body.state, 'accepted');

  assert.equal((await app.replace('Q-2222222222', 1)).status, 404);
  assert.equal((await app.replace("Q-' OR '1", 1)).status, 404);

  const late = await app.create({ valid_until: '2026-12-26' });
  app.clock.now += 3 * 86_400_000;
  assert.equal((await app.view(app.tokenOf(late))).body.state, 'expired');
  assert.equal((await app.replace(late.body.quote.quote_id, 1)).status, 201);
});

test('expiry counts to the last millisecond of the day in the zone of the business', async (t) => {
  const app = await start(t);
  const before = app.tokenOf(await app.create({ valid_until: '2026-12-31' }));
  const after = app.tokenOf(await app.create({ valid_until: '2026-12-31' }));
  app.clock.now = Date.parse('2027-01-01T04:59:59.999Z');
  assert.equal((await app.decide(before, 'accepted')).body.recorded, true);
  app.clock.now += 1;
  const late = await app.decide(after, 'accepted');
  assert.deepEqual([late.status, late.body.recorded, late.body.quote.state], [409, false, 'expired']);
  assert.equal(app.fake.rows.QuoteOutcomes.length, 1);
  assert.equal((await app.view(before)).body.state, 'accepted');
});

test('valid_until: today works, yesterday does not', async (t) => {
  const app = await start(t);
  // 03:00 UTC on the 26th is still the 25th in New York.
  app.clock.now = Date.parse('2026-12-26T03:00:00Z');
  assert.equal((await app.create({ valid_until: '2026-12-25' })).status, 201);
  assert.equal((await app.create({ valid_until: '2026-12-24' })).status, 400);
  assert.equal((await app.create({ valid_until: '2029-01-01' })).status, 400);
});

test('later settings do not change a quote that was sent', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  const before = (await app.view(token)).body;
  const { createHandler } = require('../functions/quotes/lib/http');
  const { readConfig } = require('../functions/quotes/lib/config');
  const { connect } = require('../functions/quotes/lib/store');
  const config = readConfig({ STAFF_KEY: KEY, BUSINESS_NAME: 'New name', CURRENCY: 'EUR', TIME_ZONE: 'Asia/Tokyo' });
  const { Readable } = require('node:stream');
  const { catalystHeaders } = require('../dev/fake-catalyst');
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ token }))]), {
    method: 'POST', url: '/api/view', headers: { ...catalystHeaders, 'content-type': 'application/json' },
  });
  let text;
  await createHandler({ connect, config, clock: () => app.clock.now })(req, { writeHead() {}, end: (body) => { text = body; } });
  assert.deepEqual(JSON.parse(text), before);
});

test('staff routes need the key', async (t) => {
  const app = await start(t);
  const routes = [['GET', '/api/quotes'], ['POST', '/api/quotes', quote()], ['POST', '/api/preview', quote()],
    ['POST', '/api/quotes/Q-2222222222/versions', quote()], ['GET', '/api/accepted.csv']];
  for (const [method, path, body] of routes) {
    for (const key of [undefined, '', 'wrong', KEY.toUpperCase(), `${KEY} x`]) {
      assert.equal((await app.send(method, path, body, key === undefined ? {} : { 'x-api-key': key })).status, 401, `${path} ${key}`);
    }
  }
  assert.equal(app.fake.log.length, 0);
});

test('without complete settings nothing opens', async (t) => {
  const app = await start(t, { STAFF_KEY: 'replace-me' });
  assert.equal((await app.send('GET', '/api/quotes', undefined, { 'x-api-key': 'replace-me' })).status, 500);
  assert.equal(app.fake.log.length, 0);
  assert.match(app.logs[0], /STAFF_KEY/);
});

test('bad quotes are refused before anything is stored', async (t) => {
  const app = await start(t);
  const line = { description: 'a', quantity: '1', unit_price: '1' };
  for (const changes of [
    { customer: '' }, { customer: ' \n ' }, { customer: 'x'.repeat(201) }, { customer: 5 }, { title: undefined },
    { lines: [] }, { lines: 'x' }, { lines: Array(31).fill(line) }, { lines: [null] },
    { lines: [{ ...line, quantity: '0' }] }, { lines: [{ ...line, quantity: 1 }] }, { lines: [{ ...line, quantity: '-1' }] },
    { lines: [{ ...line, unit_price: '1.234' }] }, { lines: [{ ...line, unit_price: 12.5 }] }, { lines: [{ ...line, description: '' }] },
    { lines: Array(30).fill({ ...line, description: '"'.repeat(200) }) },
    { tax_percent: '100' }, { tax_percent: 8 }, { tax_percent: '-1' }, { valid_until: '2027-02-30' }, { valid_until: null },
    { request_id: 'abc' }, { request_id: undefined },
  ]) {
    const answer = await app.create(changes);
    assert.equal(answer.status, 400, JSON.stringify(changes).slice(0, 80));
    assert.ok(answer.body.error.message);
  }
  assert.equal(app.fake.log.length, 0);
  // The largest text that is allowed fits into the columns, also with characters of two units.
  assert.equal((await app.create({ customer: '\u{1F33F}'.repeat(100), title: 'x'.repeat(200) })).status, 201);
});

test('names that only look empty, or that turn the text around, are not stored', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  for (const name of ['\u200B', '\u200B \u2060', '\u202E', '\uFEFF']) {
    assert.equal((await app.decide(token, 'accepted', name)).status, 400);
  }
  const said = await app.decide(token, 'accepted', 'Ana \u202Eelpmaxe\u2066');
  assert.equal(said.body.quote.decided.by, 'Ana elpmaxe');
});

test('two rows with the same link hash: neither is shown or answered', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  const [row] = app.fake.rows.QuoteVersions;
  app.fake.rows.QuoteVersions.push({ ...row, version_key: 'Q-2222222222:1', quote_id: 'Q-2222222222', ROWID: '1' });
  assert.equal((await app.view(token)).status, 500);
  assert.equal((await app.decide(token, 'accepted')).status, 500);
  assert.equal(app.fake.rows.QuoteOutcomes.length, 0);
});

test('quotes made in the same millisecond keep one order', async (t) => {
  const app = await start(t);
  for (let i = 0; i < 25; i += 1) await app.create({ title: `T${i}` });
  app.fake.rows.QuoteVersions.reverse();
  const one = (await app.staff('GET', '/api/quotes?page=1')).body.quotes;
  const two = (await app.staff('GET', '/api/quotes?page=2')).body.quotes;
  assert.deepEqual([...one, ...two].map((q) => q.title), Array.from({ length: 25 }, (_, i) => `T${24 - i}`));
});

test('text of 200 emoji does not get cut', async (t) => {
  const app = await start(t);
  const made = await app.create({ customer: '\u{1F33F}'.repeat(200) });
  assert.equal(made.status, 400);
  assert.equal(app.fake.rows.QuoteVersions.length, 0);
});

test('bad answers from customers are refused', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  for (const body of [{ token }, { token, decision: 'accepted' }, { token, decision: 'accepted', name: ' ' }, { token, decision: 'replaced', name: 'Ana' },
    { token, decision: 'accepted', name: 'x'.repeat(101) }, { token, decision: 'declined', name: 'Ana', note: 'x'.repeat(501) }]) {
    assert.equal((await app.send('POST', '/api/decide', body)).status, 400);
  }
  for (const wrong of ['', 'x', null, `${token}'`, token.toLowerCase(), crypto.randomBytes(32).toString('base64url')]) {
    assert.equal((await app.view(wrong)).status, 404);
    assert.equal((await app.decide(wrong, 'accepted')).status, 404);
  }
  assert.equal((await app.send('POST', '/api/view', '{')).status, 400);
  assert.equal((await app.send('POST', '/api/view', JSON.stringify({ token: 'x'.repeat(70_000) }))).status, 413);
  assert.equal(app.fake.rows.QuoteOutcomes.length, 0);
});

test('a repeated request does not make a second quote', async (t) => {
  const app = await start(t);
  const body = quote();
  const first = await app.staff('POST', '/api/quotes', body);
  const second = await app.staff('POST', '/api/quotes', { ...body, request_id: body.request_id.toUpperCase() });
  assert.deepEqual([second.status, second.body.created, second.body.link_path], [200, false, undefined]);
  assert.equal(second.body.quote.quote_id, first.body.quote.quote_id);
  const other = await app.staff('POST', '/api/quotes', { ...body, title: 'Other' });
  assert.deepEqual([other.status, other.body.error.code], [422, 'REQUEST_ID_REUSED']);
  assert.equal(app.fake.rows.QuoteVersions.length, 1);
});

test('the list has pages without a gap or a repeat', async (t) => {
  const app = await start(t);
  for (let i = 0; i < 25; i += 1) { app.clock.now += 1; await app.create({ title: `T${i}` }); }
  const one = (await app.staff('GET', '/api/quotes?page=1')).body;
  const two = (await app.staff('GET', '/api/quotes?page=2')).body;
  assert.deepEqual([one.more, two.more], [true, false]);
  assert.deepEqual([...one.quotes, ...two.quotes].map((q) => q.title), Array.from({ length: 25 }, (_, i) => `T${24 - i}`));
  assert.equal((await app.staff('GET', '/api/quotes?page=0')).status, 400);
});

test('the export reads more than 300 rows and keeps to the chosen days', async (t) => {
  const app = await start(t);
  const made = await app.create();
  await app.decide(app.tokenOf(made), 'accepted');
  const [version] = app.fake.rows.QuoteVersions;
  const [outcome] = app.fake.rows.QuoteOutcomes;
  for (let i = 0; i < 650; i += 1) {
    const key = `Q-${String(i).padStart(10, '0')}:1`;
    app.fake.rows.QuoteVersions.push({ ...version, version_key: key, quote_id: key.slice(0, -2), ROWID: String(5000 + i) });
    app.fake.rows.QuoteOutcomes.push({ ...outcome, version_key: key, ROWID: String(9000 + i) });
  }
  const declined = await app.create();
  await app.decide(app.tokenOf(declined), 'declined');
  const rows = async (query) => (await app.staff('GET', `/api/accepted.csv${query}`)).text.trim().split('\r\n').length - 1;
  assert.equal(await rows(''), 651);
  // Accepted on 25 December, 05:00 in New York.
  assert.equal(await rows('?from=2026-12-25&to=2026-12-25'), 651);
  assert.equal(await rows('?from=2026-12-26'), 0);
  assert.equal(await rows('?to=2026-12-24'), 0);
  assert.equal((await app.staff('GET', '/api/accepted.csv?from=x')).status, 400);
});

test('storage errors: busy is 503, a missing table is not "no such quote", and logs hold no secrets', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  app.fake.intercept = () => ({ status: 429, code: 'TOO_MANY_REQUESTS' });
  const busy = await app.view(token);
  assert.deepEqual([busy.status, busy.headers.get('retry-after')], [503, '2']);
  assert.equal((await app.decide(token, 'accepted')).status, 503);
  app.fake.intercept = () => ({ status: 404, code: 'INVALID_ID' });
  assert.equal((await app.view(token)).status, 500);
  assert.equal((await app.create()).status, 500);
  assert.ok(app.logs.length >= 4);
  assert.ok(!/oauthtoken|cred/i.test(app.logs.join('\n')) && !app.logs.join('\n').includes(token) && !app.logs.join('\n').includes(KEY));
});

test('the pages carry their own policy and are never stored', async (t) => {
  const app = await start(t);
  for (const path of ['/', '/q']) {
    const page = await app.send('GET', path);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'; script-src 'sha256-/);
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(page.text));
  }
  assert.equal(app.fake.log.length, 0);
});
