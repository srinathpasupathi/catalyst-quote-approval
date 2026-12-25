'use strict';
const crypto = require('node:crypto');
const { AppError } = require('./errors');
const { isDate, endOfDay } = require('./dates');
const { parseDecimal, totals } = require('./money');

// These are limits of this example, not of Catalyst. The columns are larger, see README.md.
const LIMITS = { lines: 30, text: 200, note: 500, name: 100, daysAhead: 366, linesJson: 9000 };

const bad = (message) => new AppError(400, 'BAD_INPUT', message);

// One line of text. Longer text is refused here and never sent, so nothing can be cut off.
function text(value, name, max, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string') throw bad(`${name} must be text.`);
  // Control characters and line breaks become spaces. Characters that turn the reading direction
  // around are removed, because they can make a name or a price look like another one.
  const clean = value.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
  // Something must be visible: a name made of zero-width characters is empty.
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(clean) && !optional) throw bad(`${name} is empty.`);
  // Counts an emoji as two or more, so the text surely fits its column.
  if (clean.length > max) throw bad(`${name} can have up to ${max} characters.`);
  return clean;
}

function quoteContent(body, { config, now }) {
  const customer = text(body.customer, 'customer', LIMITS.text);
  const title = text(body.title, 'title', LIMITS.text);
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > LIMITS.lines) {
    throw bad(`A quote needs 1 to ${LIMITS.lines} lines.`);
  }
  const parsed = body.lines.map((line, i) => {
    const at = `Line ${i + 1}`;
    if (!line || typeof line !== 'object') throw bad(`${at} must be an object.`);
    const quantity = parseDecimal(line.quantity, 6, 3);
    const unitCents = parseDecimal(line.unit_price, 7, 2);
    if (!quantity) throw bad(`${at}: quantity must be text such as "2" or "1.5", above 0, with up to 3 decimals.`);
    if (unitCents === null) throw bad(`${at}: unit_price must be text such as "12.50", with up to 2 decimals.`);
    return { description: text(line.description, `${at}: description`, LIMITS.text), quantity, unitCents };
  });
  const taxRate = parseDecimal(body.tax_percent, 2, 3);
  if (taxRate === null) throw bad('tax_percent must be text such as "0" or "8.875", below 100, with up to 3 decimals.');

  if (!isDate(body.valid_until)) throw bad('valid_until must be a date such as 2027-01-31.');
  const expiresAt = endOfDay(body.valid_until, config.timeZone);
  if (expiresAt <= now) throw bad('valid_until is in the past.');
  if (expiresAt > now + LIMITS.daysAhead * 86_400_000) throw bad(`valid_until can be up to ${LIMITS.daysAhead} days ahead.`);

  const sums = totals(parsed, taxRate);
  const lines = parsed.map((l, i) => ({
    description: l.description, quantity: Number(l.quantity), unit_cents: Number(l.unitCents), line_cents: sums.lineCents[i],
  }));
  if (JSON.stringify(lines).length > LIMITS.linesJson) throw bad('The lines have too much text in total.');
  return {
    customer, title, lines, taxRate: Number(taxRate), subtotal: sums.subtotal, tax: sums.tax, total: sums.total,
    currency: config.currency, businessName: config.businessName,
    validUntil: body.valid_until, timeZone: config.timeZone, expiresAt,
  };
}

function requestId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw bad('request_id must be a new UUID for each quote.');
  return value.toLowerCase();
}

function quoteId(value) {
  if (!/^Q-[0-9A-Z]{10}$/.test(value)) throw new AppError(404, 'NOT_FOUND', 'There is no such quote.');
  return value;
}

function versionNumber(value) {
  if (!Number.isInteger(value) || value < 1 || value > 1000) throw bad('version must be the number of the version you are replacing.');
  return value;
}

function linkToken(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new AppError(404, 'NOT_FOUND', 'This link is not valid.');
  return value;
}

function decision(body) {
  if (body.decision !== 'accepted' && body.decision !== 'declined') throw bad('decision must be "accepted" or "declined".');
  return {
    decision: body.decision,
    name: text(body.name, 'name', LIMITS.name),
    note: text(body.note, 'note', LIMITS.note, { optional: true }),
  };
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

module.exports = { quoteContent, requestId, quoteId, versionNumber, linkToken, decision, sha256, LIMITS };
