'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { AppError } = require('./errors');
const { createQuotes } = require('./quotes');
const { isDate } = require('./dates');
const { decimal } = require('./money');
const validate = require('./validate');

const MAX_BODY = 64 * 1024; // This example's own limit
const pages = { '/': loadPage('staff.html'), '/q': loadPage('quote.html') };

function createHandler({ connect, config, clock = Date.now, log = console }) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const route = `${req.method} ${url.pathname.replace(/\/+$/, '') || '/'}`;
      // The pages hold no data. The customer page reads the token from the part of the address
      // after #, which browsers do not send, so it stays out of access logs.
      if (route === 'GET /') return sendPage(res, pages['/']);
      if (route === 'GET /q') return sendPage(res, pages['/q']);
      if (config.problems.length) throw new Error(`Settings: ${config.problems.join('; ')}`);

      const now = clock();
      const open = async () => createQuotes({ store: await connect(req), now });

      // For customers. The link token in the body is their key.
      if (route === 'POST /api/view') {
        const token = validate.linkToken((await readJson(req)).token);
        return send(res, 200, await (await open()).view(token));
      }
      if (route === 'POST /api/decide') {
        const body = await readJson(req);
        const token = validate.linkToken(body.token);
        const decision = validate.decision(body);
        const { status, body: answer } = await (await open()).decide(token, decision);
        return send(res, status, answer);
      }

      // Everything below is for staff.
      if (!sameSecret(req.headers['x-api-key'], config.staffKey)) throw new AppError(401, 'UNAUTHORIZED', 'Wrong staff key.');
      if (route === 'GET /api/quotes') {
        const page = Number(url.searchParams.get('page') || 1);
        if (!Number.isInteger(page) || page < 1 || page > 1000) throw new AppError(400, 'BAD_INPUT', 'page must be a number from 1.');
        return send(res, 200, await (await open()).list(page));
      }
      if (route === 'POST /api/preview') {
        const c = validate.quoteContent(await readJson(req), { config, now });
        return send(res, 200, {
          amounts: c.lines.map((l) => decimal(l.line_cents, 2)), subtotal: decimal(c.subtotal, 2), tax: decimal(c.tax, 2),
          total: decimal(c.total, 2), currency: c.currency,
        });
      }
      const [, id] = /^POST \/api\/quotes\/([^/]+)\/versions$/.exec(route) || [];
      if (route === 'POST /api/quotes' || id) {
        const body = await readJson(req);
        const content = validate.quoteContent(body, { config, now });
        const requestId = validate.requestId(body.request_id);
        const target = id ? [validate.quoteId(id), validate.versionNumber(body.version)] : [];
        const hash = validate.sha256(JSON.stringify([target, content]));
        const quotes = await open();
        const { created, token, quote } = id
          ? await quotes.replace(...target, content, requestId, hash)
          : await quotes.create(content, requestId, hash);
        return send(res, created ? 201 : 200, { created, ...(token && { link_path: `/q#${token}` }), quote });
      }
      if (route === 'GET /api/accepted.csv') {
        const [from, to] = ['from', 'to'].map((name) => {
          const value = url.searchParams.get(name) || '';
          if (value && !isDate(value)) throw new AppError(400, 'BAD_INPUT', `${name} must be a date such as 2027-01-31.`);
          return value;
        });
        const csv = await (await open()).exportAccepted(from, to, config.timeZone);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="accepted-quotes.csv"', ...SAFE,
        });
        return res.end(csv);
      }
      throw new AppError(404, 'NO_ROUTE', 'There is nothing at this address.');
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: { code: err.code, message: err.message } });
      // Only these fields. The whole error can hold request headers with tokens.
      log.error('quotes failed', err?.statusCode || '', err?.code || '', err?.message || '');
      if (err?.statusCode === 429) {
        return send(res, 503, { error: { code: 'BUSY', message: 'Too busy right now. Please try again in a moment.' } }, { 'Retry-After': '2' });
      }
      return send(res, 500, { error: { code: 'INTERNAL', message: 'Something went wrong. It is safe to try again.' } });
    }
  };
}

const SAFE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...SAFE, ...headers });
  res.end(JSON.stringify(body));
}

function sameSecret(given, expected) {
  const digest = (value) => crypto.createHash('sha256').update(value).digest();
  return typeof given === 'string' && crypto.timingSafeEqual(digest(given), digest(expected));
}

async function readJson(req) {
  // A form on another website cannot send this type, so it cannot press the button for anyone.
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new AppError(415, 'NOT_JSON', 'Send Content-Type: application/json.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  if (size > MAX_BODY) throw new AppError(413, 'BODY_TOO_LARGE', 'The request is too large.');
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // Falls through to the same error.
  }
  throw new AppError(400, 'BAD_JSON', 'Send a JSON object.');
}

// The pages allow only their own inline script and style.
function loadPage(file) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
  const hash = (tag) => `'sha256-${crypto.createHash('sha256').update(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(html)[1]).digest('base64')}'`;
  return {
    html,
    csp: `default-src 'none'; script-src ${hash('script')}; style-src ${hash('style')}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  };
}

function sendPage(res, page) {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': page.csp, 'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex', ...SAFE,
  });
  res.end(page.html);
}

module.exports = { createHandler };
