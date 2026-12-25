'use strict';
// A small in-memory stand-in for the Catalyst REST calls that lib/store.js makes, so the real
// @zcatalyst packages run in the tests and in `npm run dev`. It copies the behaviour that the
// code relies on. It is not proof of how the real service behaves.
const http = require('node:http');

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const MAX_ROWS = 300;

const UNIQUE_TEXT_COLUMNS = 2; // For each table, by default

function createFakeCatalyst({ tables }) {
  for (const [name, columns] of Object.entries(tables)) {
    const unique = Object.values(columns).filter((c) => c.type === 'varchar' && c.unique).length;
    if (unique > UNIQUE_TEXT_COLUMNS) throw new Error(`${name}: by default a table takes ${UNIQUE_TEXT_COLUMNS} unique Var Char columns`);
  }
  const fake = {
    rows: Object.fromEntries(Object.keys(tables).map((name) => [name, []])),
    log: [],
    // Tests set this to break things: 'drop' does the work and loses the answer, 'refuse' loses
    // the request before any work, { status, code } answers with an error. May be async.
    intercept: () => undefined,
  };
  let nextId = 9007199254741000n; // Larger than a safe JavaScript integer, like the real ones

  function check(table, row) {
    for (const [column, value] of Object.entries(row)) {
      const spec = tables[table][column];
      if (!spec) throw fail(400, 'INVALID_COLUMN', `No column ${column} in ${table}`);
      // The real service may shorten text instead of refusing it. Refusing makes the tests notice.
      if (spec.max && String(value).length > spec.max) throw fail(400, 'INVALID_INPUT', `${column} is too long`);
      if (spec.type === 'bigint' && !/^-?\d+$/.test(String(value))) throw fail(400, 'INVALID_INPUT', `${column} must be a number`);
      // A unique column sees upper and lower case as different. `=` below does not.
      if (spec.unique && fake.rows[table].some((r) => r[column] === String(value))) {
        throw fail(409, 'DUPLICATE_VALUE', `Duplicate value for ${column}`);
      }
    }
    for (const [column, spec] of Object.entries(tables[table])) {
      if (spec.unique && !row[column]) throw fail(400, 'MANDATORY_MISSING', column);
    }
  }

  function matching(table, where) {
    const parts = where ? where.split(' AND ') : [];
    if (parts.length > 5) throw fail(400, 'ZCQL QUERY ERROR', 'More than five conditions');
    return parts.reduce((rows, part) => {
      const [, column, operator, string, number, list] = /^(\w+) (?:(=|<|>=|>) (?:'([^']*)'|(\d+))|IN \(((?:'[^']*'(?:, )?)+)\))$/.exec(part) || [];
      if (!column || !(column === 'ROWID' || tables[table][column])) throw fail(400, 'ZCQL QUERY ERROR', `The fake cannot run: ${part}`);
      const same = (a, b) => a.toLowerCase() === b.toLowerCase();
      if (list) return rows.filter((r) => list.slice(1, -1).split("', '").some((v) => same(r[column], v)));
      if (string !== undefined) return rows.filter((r) => same(r[column], string));
      const compare = { '=': (a, b) => a === b, '<': (a, b) => a < b, '>': (a, b) => a > b, '>=': (a, b) => a >= b }[operator];
      return rows.filter((r) => compare(BigInt(r[column]), BigInt(number)));
    }, [...fake.rows[table]]);
  }

  function query(zcql) {
    const [, columns, table, where, order, direction, tie, start, limit] =
      /^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (\w+) (ASC|DESC)(, ROWID DESC)?)? LIMIT (?:(\d+), )?(\d+)$/.exec(zcql) || [];
    if (!tables[table]) throw fail(400, 'ZCQL QUERY ERROR', `The fake cannot run: ${zcql}`);
    if (Number(limit) > MAX_ROWS) throw fail(400, 'ZCQL QUERY ERROR', 'ZCQL CANNOT HAVE MORE THAN 300 ROWS in LIMIT');
    const rows = matching(table, where);
    const by = (column, sign) => (a, b) => Number(BigInt(a[column]) - BigInt(b[column])) * sign;
    if (order) rows.sort((a, b) => by(order, direction === 'ASC' ? 1 : -1)(a, b) || (tie ? by('ROWID', -1)(a, b) : 0));
    const from = Math.max(Number(start || 1), 1) - 1; // The first row is number 1
    return rows.slice(from, from + Number(limit)).map((row) => (
      { [table]: Object.fromEntries(columns.split(', ').map((c) => [c, row[c] ?? null])) }));
  }

  function insert(name, body) {
    if (!fake.rows[name]) throw fail(404, 'INVALID_ID', 'No such table');
    return body.map((row) => {
      check(name, row);
      // Data Store answers with text.
      const saved = { ...Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])), ROWID: String(nextId++) };
      fake.rows[name].push(saved);
      return { ...saved };
    });
  }

  fake.handle = async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const path = new URL(req.url, 'http://local').pathname.replace(/^\/baas\/v1\/project\/\w+/, '');
    const call = { method: req.method, path, body: JSON.parse(Buffer.concat(chunks)), auth: req.headers.authorization };
    fake.log.push(call);
    const verdict = await fake.intercept(call);
    if (verdict === 'refuse') return req.socket.destroy();
    let status = 200;
    let answer;
    try {
      if (call.auth !== 'Zoho-oauthtoken admin') throw fail(401, 'NO_ACCESS', 'No permission');
      if (verdict && verdict.status) throw fail(verdict.status, verdict.code, 'Injected failure');
      const [, name] = /^\/table\/(\w+)\/row$/.exec(path) || [];
      if (call.method !== 'POST' || !(name || path === '/query')) throw fail(400, 'BAD_REQUEST', `The fake does not know ${call.method} ${path}`);
      answer = { status: 'success', data: name ? insert(name, call.body) : query(call.body.query) };
    } catch (err) {
      if (!err.status) throw err;
      status = err.status;
      answer = { status: 'failure', data: { error_code: err.code, message: err.message } };
    }
    if (verdict === 'drop') return req.socket.destroy();
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(answer));
  };

  fake.start = async () => {
    fake.server = http.createServer(fake.handle);
    await new Promise((resolve) => { fake.server.listen(0, '127.0.0.1', resolve); });
    // The SDK reads its API address from this variable.
    process.env.X_ZOHO_CATALYST_CONSOLE_URL = `http://127.0.0.1:${fake.server.address().port}`;
  };
  fake.stop = () => new Promise((resolve) => {
    fake.server.closeAllConnections();
    fake.server.close(resolve);
  });
  return fake;
}

// The headers that Catalyst adds to a request before the function sees it.
const catalystHeaders = {
  'x-zc-projectid': '1',
  'x-zc-project-key': '1',
  'x-zc-environment': 'Development',
  'x-zc-project-domain': 'example.test',
  'x-zc-user-type': 'admin',
  'x-zc-admin-cred-type': 'token',
  'x-zc-admin-cred-token': 'admin',
};

module.exports = { createFakeCatalyst, catalystHeaders };
