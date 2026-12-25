'use strict';
// The rules. A version is written once and never updated. How it ended is a row of its own.
const crypto = require('node:crypto');
const { AppError } = require('./errors');
const { sha256 } = require('./validate');
const { startOfDay, endOfDay, localTime } = require('./dates');
const { decimal } = require('./money');
const { toCsv } = require('./csv');

const PAGE_SIZE = 20;
const MAX_EXPORT = 3000;
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const newQuoteId = () => `Q-${[...crypto.randomBytes(10)].map((b) => LETTERS[b % 32]).join('')}`;
const versionKey = (quoteId, number) => `${quoteId}:${number}`;

function createQuotes({ store, now }) {
  // `newer`: there is a later version of this quote.
  function stateOf(version, outcome, newer) {
    if (outcome?.outcome === 'accepted') return 'accepted';
    if (newer || outcome?.outcome === 'replaced') return 'replaced';
    if (outcome) return outcome.outcome;
    return now >= version.expiresAt ? 'expired' : 'open';
  }

  async function load(versions) {
    const [outcomes, newer] = await Promise.all([
      store.outcomes(versions.map((v) => v.key)),
      store.existingKeys(versions.map((v) => versionKey(v.quoteId, v.number + 1))),
    ]);
    return versions.map((version) => {
      const outcome = outcomes.get(version.key) || null;
      const hasNewer = newer.has(versionKey(version.quoteId, version.number + 1));
      return { version, outcome, hasNewer, state: stateOf(version, outcome, hasNewer) };
    });
  }

  // Inserts the version and says what is really stored. The link is random, so if the stored
  // row has its hash, that row is ours, also when the answer to the insert got lost or the
  // SDK sent it twice.
  async function save(quoteId, number, content, request) {
    const token = crypto.randomBytes(32).toString('base64url');
    const linkHash = sha256(token);
    const version = {
      ...content, key: versionKey(quoteId, number), quoteId, number, linkHash, createdAt: now,
      requestKey: request.key, requestHash: request.hash,
    };
    let failure;
    try {
      await store.insertVersion(version);
    } catch (err) {
      failure = err;
    }
    const saved = await store.versionByRequest(request.key);
    if (saved) return saved.linkHash === linkHash ? { created: true, token, version: saved } : repeated(saved, request);
    if (await store.versionByKey(version.key)) throw newerVersion();
    throw failure || new Error('The new version was not found');
  }

  function repeated(saved, request) {
    if (saved.requestHash !== request.hash) throw new AppError(422, 'REQUEST_ID_REUSED', 'This request_id was used for a different quote.');
    return { created: false, version: saved };
  }
  const newerVersion = () => new AppError(409, 'NEWER_VERSION', 'There is already a newer version of this quote. Reload the list.');

  // Inserts how a version ended. Returns the row that counts, and whether it is ours.
  async function settle(key, outcome, name, note) {
    const owner = crypto.randomBytes(16).toString('hex');
    let failure;
    try {
      await store.insertOutcome({ key, outcome, name, note, at: now, owner });
    } catch (err) {
      failure = err;
    }
    const saved = (await store.outcomes([key])).get(key);
    if (!saved) throw failure || new Error('The outcome was not found');
    return { saved, ours: saved.owner === owner };
  }

  async function answer({ created, token, version }) {
    const [entry] = await load([version]);
    return { created, ...(token && { token }), quote: forStaff(entry) };
  }

  return {
    async create(content, requestId, hash) {
      const request = { key: requestId, hash };
      const before = await store.versionByRequest(requestId);
      return answer(before ? repeated(before, request) : await save(newQuoteId(), 1, content, request));
    },

    // First closes the old version, then adds the new one. The other way round, a customer could
    // accept the old one while the new one is already there. If the process stops in between,
    // the old link says "replaced", and sending the same request again adds the new version.
    async replace(quoteId, number, content, requestId, hash) {
      const request = { key: requestId, hash };
      const before = await store.versionByRequest(requestId);
      if (before) return answer(repeated(before, request));

      const old = await store.versionByKey(versionKey(quoteId, number));
      if (!old) throw new AppError(404, 'NOT_FOUND', 'There is no such quote.');
      if (await store.versionByKey(versionKey(quoteId, number + 1))) throw newerVersion();
      const outcome = (await store.outcomes([old.key])).get(old.key) || (await settle(old.key, 'replaced', '', '')).saved;
      if (outcome.outcome === 'accepted') {
        throw new AppError(409, 'ALREADY_ACCEPTED', 'The customer has accepted this version. Create a new quote instead.');
      }
      return answer(await save(quoteId, number + 1, content, request));
    },

    // Reads only. Opening a link never changes anything.
    async view(token) {
      const version = await store.versionByLink(sha256(token));
      if (!version) throw new AppError(404, 'NOT_FOUND', 'This link is not valid.');
      const [entry] = await load([version]);
      return forCustomer(entry);
    },

    async decide(token, { decision, name, note }) {
      const version = await store.versionByLink(sha256(token));
      if (!version) throw new AppError(404, 'NOT_FOUND', 'This link is not valid.');
      let recorded = false;
      let outcome = (await store.outcomes([version.key])).get(version.key);
      if (!outcome) {
        if (now >= version.expiresAt) return { status: 409, body: { recorded, quote: forCustomer((await load([version]))[0]) } };
        const result = await settle(version.key, decision, name, note);
        outcome = result.saved;
        recorded = result.ours;
      }
      const [entry] = await load([version]);
      // The same person pressing the same button twice is not a conflict.
      const same = outcome.outcome === decision && outcome.name === name;
      return { status: recorded || same ? 200 : 409, body: { recorded, quote: forCustomer(entry) } };
    },

    async list(page) {
      // One more than a page shows whether there is another one.
      const versions = await store.newestVersions((page - 1) * PAGE_SIZE, PAGE_SIZE + 1);
      return { quotes: (await load(versions.slice(0, PAGE_SIZE))).map(forStaff), more: versions.length > PAGE_SIZE };
    },

    async exportAccepted(from, to, zone) {
      const accepted = await store.acceptedBetween(from ? startOfDay(from, zone) : 0, to ? endOfDay(to, zone) : 4_102_444_800_000, MAX_EXPORT);
      if (accepted.length > MAX_EXPORT) throw new AppError(400, 'TOO_MANY', `This export holds up to ${MAX_EXPORT} quotes. Choose a shorter period.`);
      const versions = new Map((await store.versionsByKeys(accepted.map((o) => o.key))).map((v) => [v.key, v]));
      const rows = accepted.sort((a, b) => a.at - b.at).map((o) => {
        const v = versions.get(o.key);
        if (!v) throw new Error('An accepted version is missing');
        return [v.quoteId, v.number, v.customer, v.title, o.name, localTime(o.at, v.timeZone), v.timeZone, v.currency,
          decimal(v.subtotal, 2), decimal(v.taxRate, 3, true), decimal(v.tax, 2), decimal(v.total, 2), o.note];
      });
      return toCsv([['quote', 'version', 'customer', 'title', 'accepted_by', 'accepted_at', 'time_zone', 'currency',
        'subtotal', 'tax_percent', 'tax', 'total', 'customer_note'], ...rows]);
    },
  };
}

const content = (v) => ({
  quote_id: v.quoteId, version: v.number, business: v.businessName, customer: v.customer, title: v.title, currency: v.currency,
  lines: v.lines.map((l) => ({
    description: l.description, quantity: decimal(l.quantity, 3, true), unit_price: decimal(l.unit_cents, 2), amount: decimal(l.line_cents, 2),
  })),
  subtotal: decimal(v.subtotal, 2), tax_percent: decimal(v.taxRate, 3, true), tax: decimal(v.tax, 2), total: decimal(v.total, 2),
  valid_until: v.validUntil, time_zone: v.timeZone,
});
const decided = (version, outcome) => (outcome && outcome.outcome !== 'replaced'
  ? { by: outcome.name, note: outcome.note, at: localTime(outcome.at, version.timeZone), decision: outcome.outcome } : null);

// can_replace is also true if a replace stopped half way, so staff can finish it.
const forStaff = ({ version, outcome, state, hasNewer }) => ({
  ...content(version), state, can_replace: state !== 'accepted' && !hasNewer, created_at: localTime(version.createdAt, version.timeZone), decided: decided(version, outcome),
});
// Whoever has an old link sees that it was replaced, but no longer the old prices.
const forCustomer = ({ version, outcome, state }) => (state === 'replaced'
  ? { quote_id: version.quoteId, version: version.number, business: version.businessName, state }
  : { ...content(version), state, decided: decided(version, outcome) });

module.exports = { createQuotes, MAX_EXPORT };
