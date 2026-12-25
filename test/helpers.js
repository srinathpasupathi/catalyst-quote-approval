'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { createFakeCatalyst, catalystHeaders } = require('../dev/fake-catalyst');
const { connect } = require('../functions/quotes/lib/store');
const { createHandler } = require('../functions/quotes/lib/http');
const { readConfig } = require('../functions/quotes/lib/config');

const KEY = 'test-staff-key-0123456789';
const NOW = Date.parse('2026-12-25T10:00:00Z');

// The real function and the real SDK packages, against the fake.
async function start(t, env = {}) {
  const clock = { now: NOW };
  const fake = createFakeCatalyst({ tables: require('../dev/schema') });
  await fake.start();
  const logs = [];
  const config = readConfig({ STAFF_KEY: KEY, BUSINESS_NAME: 'Example Garden', CURRENCY: 'USD', TIME_ZONE: 'America/New_York', ...env });
  const handler = createHandler({ connect, config, clock: () => clock.now, log: { error: (...parts) => logs.push(parts.join(' ')) } });
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders);
    handler(req, res);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fake.stop();
  });
  const url = `http://127.0.0.1:${server.address().port}`;

  async function send(method, path, body, headers = {}) {
    const res = await fetch(url + path, {
      method, headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: /json/.test(res.headers.get('content-type')) ? JSON.parse(text) : null };
  }
  const staff = (method, path, body) => send(method, path, body, { 'x-api-key': KEY });
  const tokenOf = (answer) => answer.body.link_path && answer.body.link_path.replace('/q#', '');

  return {
    fake, clock, logs, url, send, staff, tokenOf,
    create: (changes) => staff('POST', '/api/quotes', quote(changes)),
    replace: (id, version, changes) => staff('POST', `/api/quotes/${id}/versions`, { ...quote(changes), version }),
    view: (token) => send('POST', '/api/view', { token }),
    decide: (token, decision, name = 'Ana') => send('POST', '/api/decide', { token, decision, name }),
    // Every storage call waits a random moment, so requests really overlap.
    shuffle(verdict = () => undefined) {
      fake.intercept = async (call) => {
        await new Promise((resolve) => { setTimeout(resolve, Math.random() * 12); });
        return verdict(call);
      };
    },
  };
}

const quote = (changes = {}) => ({
  request_id: crypto.randomUUID(),
  customer: 'Ana Example', title: 'Garden work', tax_percent: '8.875', valid_until: '2027-01-31',
  lines: [{ description: 'Hedge cutting', quantity: '1.5', unit_price: '40.00' }, { description: 'Plants', quantity: '3', unit_price: '9.99' }],
  ...changes,
});

module.exports = { start, quote, KEY, NOW };
