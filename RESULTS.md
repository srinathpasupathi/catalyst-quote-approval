# Test results

What happened when this app ran on a live Catalyst project.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

These are observations from one day in one project, not guarantees.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development, shared with other tests |
| Data centre | India (`.in`) |
| Function | Advanced I/O, stack `node24` |
| Settings | `USD`, `America/New_York` |
| Tables | Columns as in the README, no permissions for `App User` |
| Data | Made up |

## One decision for each version

First, a second test function with the same `lib/` folder started 20 calls together with `Promise.all`. All of them went to the live Data Store. After each round, the rows in both tables were counted.

| Calls in one round | Rounds | How the versions ended | Rounds with more or less than one outcome |
|---|---|---|---|
| 20 accept | 10 | 10 accepted | 0 |
| 10 accept, 10 decline | 10 | 7 accepted, 3 declined | 0 |
| 10 accept, 10 replace | 30 | 17 accepted, 13 replaced | 0 |

In the first two rows, all 20 calls overlapped in every round. In the third, the accept calls got a random delay in most rounds, because a replace reads more before it writes. Both sides won some rounds. No call failed because the service was busy.

Then 20 HTTP requests at a time went to the deployed function, for 8 rounds:

| Answer | Count |
|---|---|
| 200 or 201: recorded, or replaced | 8 |
| 409: already answered or replaced | 127 |
| 429 from Catalyst, before the function ran | 25 |

Exactly one request won in each of the 8 rounds. The 429 answers never reached the app, so they do not count as part of the race.

The same new quote sent 20 times at once made one quote and showed one link.

## Links

```text
$ curl -X POST "$URL/api/view" -H "Content-Type: application/json" -d '{"token":"OLD_LINK_TOKEN"}'
{"quote_id":"Q-V86NKEQF2C","version":1,"business":"Example Garden","state":"replaced"}
```

| Test | Result |
|---|---|
| Page opened with and without the token in the query, `GET /api/decide?...`, five views | Quote still open |
| Accept sent as `text/plain` or as a form | 415, quote still open |
| 14 wrong tokens: random, cut, longer, one character changed, other case, the stored hash, other types | 404 for view and for decide |
| Accept through the old link of a replaced quote | 409, `replaced` |
| Token of another customer | Shows only that customer's quote |

`QuoteVersions` holds the 64 character hash and not the token. The function log and the access log were searched for tokens, customer names and messages: none were found in the lines that were read, which included failed requests.

## Staff key

Seven addresses, each with seven wrong keys (none, empty, wrong, upper case, one character more, one less, a customer's link token): 49 times 401. A correct key sent as `Authorization: Basic` also got 401.

With `TIME_ZONE` set to a name that does not exist, every API request got 500, and the log said `TIME_ZONE must be a name such as Europe/Berlin`.

## Expiry

The test function gave the app a chosen time. One quote was accepted in the last millisecond, another was tried one millisecond later.

| Valid until | Time zone | Ends at (UTC) | Last millisecond | One later |
|---|---|---|---|---|
| 2027-03-14, 23 hours long | America/New_York | 2027-03-15 04:00 | accepted | expired |
| 2027-11-07, 25 hours long | America/New_York | 2027-11-08 05:00 | accepted | expired |
| 2027-03-28, 23 hours long | Europe/Berlin | 2027-03-28 22:00 | accepted | expired |
| 2027-01-31 | Asia/Kolkata | 2027-01-31 18:30 | accepted | expired |
| 2027-01-31 | Pacific/Pago_Pago | 2027-02-01 11:00 | accepted | expired |

## Money

`POST /api/preview` was compared with a separate Python program that uses `Decimal` and `ROUND_HALF_UP`: 120 random quotes with one to eight lines, and 15 chosen ones, most of them with a line or a tax of exactly half a cent. No difference.

## Data Store

| Test | Result |
|---|---|
| `IN (...)` with 50 keys such as `Q-...:1` | 50 found; 0 of 50 missing keys; 25 of a mix |
| Export query, 378 accepted rows among 420 | 378 rows, each once, no declined ones |
| Pages of the list: `LIMIT 1, 21`, `21, 21`, `41, 21` | 60 different quotes, newest first |
| Empty text in `person_name` and `person_note` | Comes back as empty text |
| 8,971 characters in `quote_lines` | Came back complete |
| 30 lines of 200 Chinese characters, 30 lines of 100 emoji | Came back complete |

## Pages and CSV

The customer page was checked in a desktop browser at 1280 and 375 pixels, light and dark. An open quote was accepted there with the button. A replaced quote and a wrong link showed their message. Nothing scrolled sideways.

A customer name with `<img onerror>` and `<script>` was shown as text. In the CSV, names and messages that start with `=` or `@` had an apostrophe in front, and a CSV reader found 13 columns in all 428 rows.

The staff page was checked with the local copy (`npm run dev`) at both widths: list, new version, link and totals. On the live address, only its sign-in form was looked at. Its API was tested live with a script.

## Changed because of the review

- By default, a table takes two unique Var Char columns, so `link_hash` is no longer a unique column. The app refuses a link if two rows have the same hash.
- Names made only of invisible characters are refused, and characters that reverse the reading direction are removed.
- Quotes created in the same millisecond keep one order in the list.
- If another link is opened in the same tab, a late answer for the first one is ignored.

The live tests above ran with the first three changes in place. After the last one, which only touches the customer page, the function was deployed again and the HTTP checks were repeated.
