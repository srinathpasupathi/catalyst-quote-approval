'use strict';
// The only file that talks to Catalyst. Every ZCQL string in the project is built here.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const VERSIONS = 'QuoteVersions';
const OUTCOMES = 'QuoteOutcomes';
const VERSION_COLUMNS = 'version_key, request_key, request_hash, link_hash, quote_id, version_no, customer_name, quote_title, '
  + 'quote_lines, tax_rate, subtotal_cents, tax_cents, total_cents, currency_code, business_name, valid_until, zone_name, expires_at, created_at';
const OUTCOME_COLUMNS = 'ROWID, version_key, outcome, person_name, person_note, decided_at, owner_token';
const PAGE = 300; // Rows in one SELECT, by default
const KEYS = 50; // Keys in one IN list. This example's own choice

// Admin scope: customers have no Catalyst account and staff use the key of this app. The staff
// key and the link token are checked in http.js and quotes.js.
async function connect(req) {
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  const query = async (table, zcql) => ((await datastore.executeZCQLQuery(zcql)) || []).map((row) => row[table]);

  async function byKeys(table, columns, keys) {
    const rows = [];
    for (let i = 0; i < keys.length; i += KEYS) {
      const list = keys.slice(i, i + KEYS).map(text).join(', ');
      rows.push(...await query(table, `SELECT ${columns} FROM ${table} WHERE version_key IN (${list}) LIMIT ${PAGE}`));
    }
    return rows;
  }
  const oneVersion = async (column, value) => {
    const rows = await query(VERSIONS, `SELECT ${VERSION_COLUMNS} FROM ${VERSIONS} WHERE ${column} = ${text(value)} LIMIT 2`);
    // link_hash is not a unique column. Two rows with one hash can only come from editing the table by hand: show neither.
    if (rows.length > 1) throw new Error(`Two versions have the same ${column}`);
    return rows.length ? toVersion(rows[0]) : null;
  };

  return {
    // Two columns are unique. version_key: a quote has one version 2. request_key: one request
    // makes one version. link_hash does not need it: it comes from 32 random bytes.
    insertVersion: (v) => datastore.table(VERSIONS).insertRow({
      version_key: v.key, request_key: v.requestKey, request_hash: v.requestHash, link_hash: v.linkHash,
      quote_id: v.quoteId, version_no: v.number, customer_name: v.customer, quote_title: v.title,
      quote_lines: JSON.stringify(v.lines), tax_rate: v.taxRate, subtotal_cents: v.subtotal, tax_cents: v.tax,
      total_cents: v.total, currency_code: v.currency, business_name: v.businessName, valid_until: v.validUntil,
      zone_name: v.timeZone, expires_at: v.expiresAt, created_at: v.createdAt,
    }),
    versionByLink: (hash) => oneVersion('link_hash', hash),
    versionByRequest: (key) => oneVersion('request_key', key),
    versionByKey: (key) => oneVersion('version_key', key),
    existingKeys: async (keys) => new Set((await byKeys(VERSIONS, 'version_key', keys)).map((r) => r.version_key)),
    versionsByKeys: async (keys) => (await byKeys(VERSIONS, VERSION_COLUMNS, keys)).map(toVersion),
    // The first row is number 1 in ZCQL.
    newestVersions: async (skip, count) => (await query(VERSIONS,
      `SELECT ${VERSION_COLUMNS} FROM ${VERSIONS} ORDER BY created_at DESC, ROWID DESC LIMIT ${int(skip + 1)}, ${int(count)}`)).map(toVersion),

    // version_key is unique here too. Accept, decline and replace all insert into this table,
    // so exactly one of them can happen to a version.
    insertOutcome: (o) => datastore.table(OUTCOMES).insertRow({
      version_key: o.key, outcome: o.outcome, person_name: o.name, person_note: o.note, decided_at: o.at, owner_token: o.owner,
    }),
    outcomes: async (keys) => new Map((await byKeys(OUTCOMES, OUTCOME_COLUMNS, keys)).map((r) => [r.version_key, toOutcome(r)])),

    // Accepted between two moments. Stops above `max` rows.
    async acceptedBetween(from, to, max) {
      const found = [];
      let last = '0';
      for (;;) {
        const rows = await query(OUTCOMES, `SELECT ${OUTCOME_COLUMNS} FROM ${OUTCOMES} WHERE outcome = 'accepted' `
          + `AND decided_at >= ${int(from)} AND decided_at < ${int(to)} AND ROWID > ${rowId(last)} ORDER BY ROWID ASC LIMIT ${PAGE}`);
        found.push(...rows.map(toOutcome));
        if (rows.length < PAGE || found.length > max) return found;
        last = String(rows[rows.length - 1].ROWID);
      }
    },
  };
}

// ZCQL has no bound parameters. Only IDs and hashes made by this app go into a query,
// so refuse anything else instead of trying to escape it.
function text(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9:-]{1,64}$/.test(value)) throw new Error('Unsafe text for a ZCQL query');
  return `'${value}'`;
}
function int(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe number for a ZCQL query');
  return String(value);
}
// ROWIDs can be larger than Number.MAX_SAFE_INTEGER, so they stay text.
function rowId(value) {
  if (!/^\d{1,20}$/.test(value)) throw new Error('Unsafe ROWID for a ZCQL query');
  return value;
}

// Data Store returns numbers as text, so they are converted here and nowhere else.
const toVersion = (r) => ({
  key: r.version_key, requestKey: r.request_key, requestHash: r.request_hash, linkHash: r.link_hash,
  quoteId: r.quote_id, number: Number(r.version_no), customer: r.customer_name, title: r.quote_title,
  lines: JSON.parse(r.quote_lines), taxRate: Number(r.tax_rate), subtotal: Number(r.subtotal_cents), tax: Number(r.tax_cents),
  total: Number(r.total_cents), currency: r.currency_code, businessName: r.business_name, validUntil: r.valid_until,
  timeZone: r.zone_name, expiresAt: Number(r.expires_at), createdAt: Number(r.created_at),
});
const toOutcome = (r) => ({
  key: r.version_key, outcome: r.outcome, name: r.person_name || '', note: r.person_note || '', at: Number(r.decided_at), owner: r.owner_token,
});

module.exports = { connect };
