# Quote approval by private link on Catalyst by Zoho

Send a customer a quote as a private link and let them accept or decline it on their phone, built with a function and Data Store on [Catalyst by Zoho](https://catalyst.zoho.com/).

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

It is for a small business. Staff write a quote with lines, tax and an expiry date, and send the link themselves. The customer sees the quote and answers with their name. Staff see the state of each quote and export the accepted ones as CSV.

**An answer is a record of a click. It is not a qualified electronic signature.** The app saves the name that was typed, the answer and the time. It does not check who typed it.

## Status

**Run live on 25 December 2026** in the Development environment of a Catalyst project in the India data centre, with made-up data. [RESULTS.md](RESULTS.md) has the numbers.

- Accept, decline and replace sent at the same moment: 58 rounds of 20 calls, and every version ended in exactly one way.
- Staff routes without the right key, wrong and shortened links, the old link of a replaced quote, and opening a link many times.
- Expiry to the millisecond in four time zones, on days when the clocks change too. The app was given the time for this test.
- Rounding, checked against a second calculation in another language.
- The CSV export with more than 300 rows, and hostile text on the customer page and in the CSV.

**Only tested on a local copy:** the staff page behind the key, and what happens when an answer gets lost on the way. `npm test` runs 40 automated tests. They use the real function and the real `@zcatalyst` packages against a small fake of the Catalyst API (`dev/fake-catalyst.js`).

**Not tested:** real phones, a screen reader, the CSV in Excel, other data centres and the Production environment.

## What is in it

| Part | Catalyst service | Job |
|---|---|---|
| `functions/quotes` | Advanced I/O function, Node.js 24 | The staff page, the customer page and the API |
| `QuoteVersions` | Data Store | One row for each version of a quote. Never updated |
| `QuoteOutcomes` | Data Store | How a version ended: accepted, declined or replaced |

```text
staff page --> create --> QuoteVersions (hash of the link)
                              |
customer opens the link ------+--> reads only
customer presses a button ----+--> one row in QuoteOutcomes
staff write a new version ----+
```

## Try it on your machine

You need Node.js 22 or later. No Catalyst account is needed for this step.

```bash
npm run setup
npm test
npm run dev
```

Open the address that it prints and use the staff key next to it. Quotes are kept in memory and are gone when you stop it.

## Set it up on Catalyst

You also need a Catalyst project and the Catalyst CLI (`npm install -g zcatalyst-cli`, then `catalyst login`). [PROMPT.md](PROMPT.md) has the same steps for a coding agent.

### 1. Create the tables

In the console, open **Data Store** and create these two tables. Set **Is Unique** when you create the column, because [it cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

**QuoteVersions**

| Column | Type | Unique |
|---|---|---|
| `version_key` | Var Char (40) | Yes |
| `request_key` | Var Char (40) | Yes |
| `link_hash` | Var Char (64) | |
| `request_hash` | Var Char (64) | |
| `quote_id` | Var Char (20) | |
| `version_no` | BigInt | |
| `customer_name` | Var Char (255) | |
| `quote_title` | Var Char (255) | |
| `quote_lines` | Text | |
| `tax_rate` | BigInt | |
| `subtotal_cents` | BigInt | |
| `tax_cents` | BigInt | |
| `total_cents` | BigInt | |
| `currency_code` | Var Char (3) | |
| `business_name` | Var Char (255) | |
| `valid_until` | Var Char (10) | |
| `zone_name` | Var Char (64) | |
| `expires_at` | BigInt | |
| `created_at` | BigInt | |

**QuoteOutcomes**

| Column | Type | Unique |
|---|---|---|
| `version_key` | Var Char (40) | Yes |
| `outcome` | Var Char (10) | |
| `person_name` | Var Char (255) | |
| `person_note` | Text | |
| `decided_at` | BigInt | |
| `owner_token` | Var Char (32) | |

The unique columns are not optional. Without the one in `QuoteOutcomes`, a quote could be accepted and replaced at the same time.

By default, a table takes two unique Var Char columns, and `QuoteVersions` uses both. Catalyst support can raise soft limits on request: support@zohocatalyst.com. `link_hash` does not need to be unique, because each link has 32 random bytes. If two rows ever had the same hash, the app would show neither.

New tables let the `App User` role read them. Only the function needs these tables, so open **Scopes & Permissions** for each one and clear every permission of `App User`.

### 2. Add your settings

```bash
cp functions/quotes/catalyst-config.example.json functions/quotes/catalyst-config.json
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the random value in `STAFF_KEY`. Git ignores this file. The API answers 500 until all four settings are right, and the function log says which one is not.

| Variable | Meaning |
|---|---|
| `STAFF_KEY` | Staff type this on the staff page. At least 24 characters |
| `BUSINESS_NAME` | Shown to the customer |
| `CURRENCY` | A code with two decimals, such as `USD`, `EUR` or `INR` |
| `TIME_ZONE` | Where your day ends, such as `Europe/Berlin` |

A quote keeps the name, currency and time zone it was created with. New settings count for new quotes only.

### 3. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
npm run setup
npm test
catalyst deploy --only functions:quotes
```

Check afterwards that the content of `catalyst.json` is unchanged. Then open `https://YOUR_PROJECT_DOMAIN/server/quotes/`.

### 4. Check it

1. Create a quote and open its link in a private window. Reload it a few times. The state must stay **Open**.
2. Make a new version. The old link must say that it was replaced.
3. Accept the new one on a phone. The staff page must show **Accepted** and the name, and the CSV must have one row.
4. Send several accept and decline requests for one quote at the same time. One answer must say `"recorded": true`. If you get 429 or 503 answers, send those again.

## The rules

### Money

- Prices are whole cents, and quantities have up to three decimals. The code multiplies whole numbers (BigInt), never floating point numbers.
- **Each line is rounded to a whole cent, and half a cent goes up.** The subtotal is the sum of the rounded lines.
- **Tax is worked out once, on the subtotal**, and rounded the same way. There is one tax rate per quote.

Example: 1.5 x 40.00 and 3 x 9.99 give 60.00 and 29.97. The subtotal is 89.97. Tax at 8.875% is 7.984..., so 7.98. The total is 97.95.

Tax rules differ. Some places want tax on each line. Ask your accountant, and change `lib/money.js` if needed.

### A sent quote never changes

The app never updates a row in `QuoteVersions`. A change makes a new version with a new link. The old link then says that the quote was replaced, and no longer shows the old prices.

You can replace a quote that is open, declined or expired. An accepted quote stays as it is: create a new quote instead.

### One decision for each version

Accept, decline and replace all do the same thing: they insert a row in `QuoteOutcomes`, where `version_key` is unique. The first one counts. The app then reads the row back and compares a random owner token, because the SDK can send an insert again after a broken connection, and then a duplicate error may be about its own row.

A conditional UPDATE is not a lock; use an insert into a unique column.

A new version closes the old one first and is added second. If the process stops in between, the old link already says "replaced". Send the same request again, or press **New version** on the staff page, to finish.

### Expiry

A quote is valid until the end of the chosen day in your time zone, and not in the customer's. That includes days on which the clocks change. The customer page shows the date and the zone.

### The link

- The link has 32 random bytes. Only their SHA-256 hash is stored, so the app cannot show a link again. If you lose it, make a new version.
- The secret part comes after `#`. Browsers do not send that part when they open a page, so it stays out of access logs. The page then sends it in the body of a POST request.
- **Opening a link never answers a quote.** Some mail programs open links to check them. Only a POST from the buttons counts.

## The API

```bash
URL=https://YOUR_PROJECT_DOMAIN/server/quotes
KEY=your-staff-key

curl -X POST "$URL/api/quotes" -H "x-api-key: $KEY" -H "Content-Type: application/json" -d '{
  "request_id": "5b0c6a52-3c0e-4b0e-9a53-0c8a5f0f7a11",
  "customer": "Ana Example", "title": "Garden work",
  "tax_percent": "8.875", "valid_until": "2027-01-31",
  "lines": [{"description": "Hedge cutting", "quantity": "1.5", "unit_price": "40.00"}]
}'
```

The answer has `link_path`, such as `/q#...`. Put `$URL` in front of it. Numbers are text, so that no program rounds them on the way.

| Request | Who | What it does |
|---|---|---|
| `POST /api/quotes` | Staff | New quote. Use a new UUID as `request_id`, and the same one when you retry |
| `POST /api/quotes/QUOTE_ID/versions` | Staff | Same body, plus `version`: the number that you replace |
| `POST /api/preview` | Staff | Works out the total and stores nothing |
| `GET /api/quotes?page=1` | Staff | Newest first, 20 on a page |
| `GET /api/accepted.csv?from=2027-01-01&to=2027-01-31` | Staff | Quotes accepted on these days. Both dates are optional |
| `POST /api/view` | Customer | Body: `token`. Reads the quote |
| `POST /api/decide` | Customer | Body: `token`, `decision` (`accepted` or `declined`), `name`, optional `note` |

| Status | Meaning |
|---|---|
| 201, 200 | Created; or the same request was sent before, and then the link is not shown again |
| 400, 413, 415 | Something in the request is wrong. The message says what |
| 401 | Wrong staff key |
| 404 | No such quote, or the link is not valid |
| 409 | Already answered, replaced or expired. For customers, the answer has the current state |
| 422 | This `request_id` was used for a different quote |
| 429, 503 | Too busy. Wait a moment and send the same request again |
| 500 | Something failed. It is safe to send the same request again |

## Limits of this example

These are this example's own, set in `lib/validate.js`, `lib/quotes.js` and `lib/http.js`: 30 lines per quote, 200 characters for a name, title or line, 500 for the customer's message, a total up to 1,000,000,000.00, a validity of up to 366 days, 3,000 quotes in one export, and 64 KB per request.

## Things that can catch you out

- **Whoever has the link can answer.** If the customer forwards it, the other person can accept too. For more certainty, call the customer or use a signing service.
- **The app sends no messages.** Not to the customer, and not to you when an answer comes in. Look at the staff page.
- **There is one staff key for everybody.** The app does not record which colleague wrote a quote. The page keeps the key in the browser tab until you close it. To change the key, change `STAFF_KEY` and deploy again.
- **A deploy replaces the environment variables** of the function with those in `catalyst-config.json`. Change them there, and not only in the console.
- **There is no limit on tries.** The staff key and the links are too long to guess, but the app does not slow down anyone who tries.
- **These are personal data.** Names, messages and prices stay in the tables until you delete them. Catalyst also keeps access logs. Tell your customers what you keep and for how long.
- **Do not edit the tables by hand.** A quote that was sent would then change without a new version.
- **Spreadsheets run formulas.** In the CSV, text that starts with `=`, `+`, `-` or `@` gets an apostrophe in front, because customers choose their own name and message.
- **ZCQL returns up to 300 rows per SELECT by default.** The export reads page by page.
- **Export days that are over.** An answer that arrives while an export is running may be missing from it.
- **Use Node.js 22 or later on your own machine too.** On Node.js 20, `npm install @zcatalyst/auth` without a version installed 0.0.4 instead of 1.0.1, with no error. The versions here are pinned for that reason.

## When not to use this

- You need a signature with legal weight, or proof of who signed. Use an electronic signature service.
- You need discounts, several tax rates, deposits, payments or invoices.
- Customers should change the quote or pick options on it.
- Your currency does not have two decimals, such as JPY or KWD.

## Related examples

- [catalyst-appointment-booking](https://github.com/srinathpasupathi/catalyst-appointment-booking): take bookings without double booking
- [catalyst-event-tickets](https://github.com/srinathpasupathi/catalyst-event-tickets): register people for an event and check QR tickets at the door
- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail
- [catalyst-feedback-board](https://github.com/srinathpasupathi/catalyst-feedback-board): collect ideas and votes from visitors

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
