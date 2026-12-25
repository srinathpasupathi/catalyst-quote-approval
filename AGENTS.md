# Notes for coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

## Layout

- `functions/quotes/index.js`: entry point (Advanced I/O, `(req, res)`).
- `functions/quotes/lib/http.js`: routes, staff key, body limits, the two pages.
- `functions/quotes/lib/quotes.js`: the rules: create, replace, view, decide, list, export.
- `functions/quotes/lib/store.js`: the only file that uses the Catalyst SDK or builds ZCQL.
- `functions/quotes/lib/money.js`, `dates.js`, `validate.js`, `csv.js`, `config.js`: plain functions without Catalyst.
- `functions/quotes/public/`: the staff page and the customer page. No build step.
- `dev/fake-catalyst.js`: a fake Catalyst API for the tests and `npm run dev`. If you write a new kind of query, teach it that query.
- `dev/schema.js`: the tables. Keep it equal to the README.

## Commands

- `npm run setup` installs the function. `npm test` runs all tests. `npm run dev` starts a local copy with a fake Data Store.
- `catalyst deploy --only functions:quotes` deploys. Ask the user first.

## Catalyst rules this code relies on

- Use the `@zcatalyst/*` packages, not the older `zcatalyst-sdk-node`.
- `@zcatalyst/*` 1.x needs Node.js 22 or later. On Node.js 20, an unpinned install silently gives you 0.0.4. Keep the exact versions.
- Always pass the scope to `zcAuth.init`. Always pass the app to the service class, so calls run with the scope you chose.
- The SDK sends a request again after a broken connection, inserts included. A duplicate error may be about your own row, so read it back and compare the owner token or the link hash.
- SDK errors are plain objects with `code`, `message` and `statusCode`. Log those, never the whole error: it can contain request headers.
- `INVALID_ID` can also mean that a table does not exist. Do not turn it into "no such quote".
- By default, a table takes two unique Var Char columns (support can raise this on request). `QuoteVersions` uses both, so `link_hash` is not unique. `store.js` refuses two matches.
- Integers come back from Data Store as strings. `store.js` converts them.
- `=` in ZCQL ignores case, but a unique column does not. IDs and hashes here have one spelling each.
- By default, a SELECT returns at most 300 rows and a query has at most five WHERE conditions. The first row in `LIMIT` is number 1.
- The function gets the path after `/server/quotes`.

## Do not change

- Accept, decline and replace must stay one insert into the same unique column. Do not replace it with a check first or with `UPDATE ... WHERE`. A conditional UPDATE is not a lock.
- Never update a row in `QuoteVersions`. A change is a new version.
- When replacing, insert the outcome before the new version.
- GET must never write. Only `POST /api/decide` records an answer, and only with `Content-Type: application/json`.
- Do not store or log the link token. Do not move it from the part after `#` to the path or the query.
- Do not use floating point numbers for money. If you change the rounding rule, change the README too.
- Check text lengths in `validate.js` before you insert, and keep them below the column sizes.
- Do not call an answer a signature.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
