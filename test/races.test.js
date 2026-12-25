'use strict';
// Requests that overlap, and answers that get lost. Everything goes through the real SDK.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, quote } = require('./helpers');

const ROUNDS = 6;
const at20 = (work) => Promise.all(Array.from({ length: 20 }, (_, i) => work(i)));

test('twenty customers press accept at once: one is recorded', async (t) => {
  const app = await start(t);
  for (let round = 0; round < ROUNDS; round += 1) {
    app.fake.intercept = () => undefined;
    const token = app.tokenOf(await app.create());
    app.shuffle();
    const answers = await at20((i) => app.decide(token, 'accepted', `Person ${i}`));
    assert.equal(answers.filter((a) => a.body.recorded).length, 1);
    assert.equal(answers.filter((a) => a.status === 200).length, 1);
    // Everybody is told the same name.
    assert.equal(new Set(answers.map((a) => a.body.quote.decided.by)).size, 1);
    assert.equal(app.fake.rows.QuoteOutcomes.length, round + 1);
  }
});

test('accept against decline: one of them, and everybody sees the same one', async (t) => {
  const app = await start(t);
  const seen = new Set();
  for (let round = 0; round < ROUNDS * 3; round += 1) {
    app.fake.intercept = () => undefined;
    const token = app.tokenOf(await app.create());
    app.shuffle();
    const answers = await at20((i) => app.decide(token, i % 2 ? 'accepted' : 'declined', `Person ${i}`));
    assert.equal(answers.filter((a) => a.body.recorded).length, 1);
    const states = new Set(answers.map((a) => a.body.quote.state));
    assert.equal(states.size, 1);
    states.forEach((s) => seen.add(s));
  }
  assert.deepEqual([...seen].sort(), ['accepted', 'declined']);
});

test('accept against replace: never both', async (t) => {
  const app = await start(t);
  const seen = new Set();
  for (let round = 0; round < 40; round += 1) {
    app.fake.intercept = () => undefined;
    const made = await app.create();
    const id = made.body.quote.quote_id;
    app.shuffle();
    // Replacing reads more before it writes. A small delay for the others lets both sides win sometimes.
    const late = () => new Promise((resolve) => { setTimeout(resolve, Math.random() * 45); });
    const answers = await at20((i) => (i % 2 ? late().then(() => app.decide(app.tokenOf(made), 'accepted', `Person ${i}`)) : app.replace(id, 1, { title: `Try ${i}` })));
    const accepted = answers.filter((a) => a.body.recorded).length;
    const replaced = answers.filter((a) => a.status === 201).length;
    assert.equal(accepted + replaced, 1, `accepted ${accepted}, replaced ${replaced}`);
    const versions = app.fake.rows.QuoteVersions.filter((v) => v.quote_id === id).length;
    assert.equal(versions, 1 + replaced);
    assert.equal((await app.view(app.tokenOf(made))).body.state, accepted ? 'accepted' : 'replaced');
    seen.add(accepted ? 'accepted' : 'replaced');
  }
  assert.equal(seen.size, 2, 'both winners should happen in these rounds');
});

test('the same new quote sent twenty times makes one quote and shows one link', async (t) => {
  const app = await start(t);
  app.shuffle();
  const body = quote();
  const answers = await at20(() => app.staff('POST', '/api/quotes', body));
  assert.equal(answers.filter((a) => a.status === 201 && a.body.link_path).length, 1);
  assert.equal(answers.filter((a) => a.status === 200 && !a.body.link_path).length, 19);
  assert.equal(app.fake.rows.QuoteVersions.length, 1);
});

test('a lost answer: the insert worked, the SDK sends it again, and the result is still right', async (t) => {
  const app = await start(t);
  const dropInserts = () => {
    let dropped = 0;
    app.fake.intercept = (call) => (call.path !== '/query' && (dropped += 1) === 1 ? 'drop' : undefined);
  };
  dropInserts();
  const made = await app.create();
  assert.equal(made.status, 201);
  assert.equal(app.fake.rows.QuoteVersions.length, 1);
  assert.equal(app.fake.log.filter((c) => c.path !== '/query').length, 2, 'the SDK sent the insert twice');
  assert.equal((await app.view(app.tokenOf(made))).status, 200);

  dropInserts();
  const said = await app.decide(app.tokenOf(made), 'accepted');
  assert.deepEqual([said.status, said.body.recorded], [200, true]);
  assert.equal(app.fake.rows.QuoteOutcomes.length, 1);
});

test('every answer to an insert is lost: the row is read back', async (t) => {
  const app = await start(t);
  app.fake.intercept = (call) => (call.path !== '/query' ? 'drop' : undefined);
  const made = await app.create();
  assert.equal(made.status, 201);
  assert.equal((await app.decide(app.tokenOf(made), 'declined')).body.recorded, true);
});

test('an insert that never arrives is an error, not a success', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  app.fake.intercept = (call) => (call.path !== '/query' ? 'refuse' : undefined);
  assert.equal((await app.create()).status, 500);
  assert.equal((await app.decide(token, 'accepted')).status, 500);
  assert.equal(app.fake.rows.QuoteOutcomes.length, 0);
  assert.equal(app.fake.rows.QuoteVersions.length, 1);
});

test('replace stops half way: the old link is closed, and the same request finishes it', async (t) => {
  const app = await start(t);
  const made = await app.create();
  const id = made.body.quote.quote_id;
  const body = { ...quote(), version: 1 };
  app.fake.intercept = (call) => (call.path === '/table/QuoteVersions/row' ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  assert.equal((await app.staff('POST', `/api/quotes/${id}/versions`, body)).status, 503);
  app.fake.intercept = () => undefined;
  assert.equal((await app.view(app.tokenOf(made))).body.state, 'replaced');
  assert.equal((await app.decide(app.tokenOf(made), 'accepted')).body.recorded, false);
  const [listed] = (await app.staff('GET', '/api/quotes')).body.quotes;
  assert.deepEqual([listed.state, listed.can_replace], ['replaced', true]);
  const second = await app.staff('POST', `/api/quotes/${id}/versions`, body);
  assert.deepEqual([second.status, second.body.quote.version], [201, 2]);
  assert.deepEqual((await app.staff('GET', '/api/quotes')).body.quotes.map((q) => q.can_replace).sort(), [false, true]);
});

test('the same person pressing twice is not a conflict', async (t) => {
  const app = await start(t);
  const token = app.tokenOf(await app.create());
  await app.decide(token, 'accepted', 'Ana');
  const again = await app.decide(token, 'accepted', 'Ana');
  assert.deepEqual([again.status, again.body.recorded], [200, false]);
  assert.equal((await app.decide(token, 'declined', 'Ana')).status, 409);
});
