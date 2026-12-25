# The prompt

Open this folder in Claude Code, Codex or Cursor and paste this:

```text
Set up this repo in my own Catalyst project. Read README.md and AGENTS.md first.

1. Check that Node.js is 22 or later, the Catalyst CLI is installed and I'm logged in. If not, tell me what to run and wait.
2. Run `npm run setup` and `npm test`. Stop if a test fails.
3. Show me my Catalyst projects and ask which one to use. Don't pick one for me.
4. Run `catalyst init` for that project. Keep the existing catalyst.json and functions folder.
5. Create the QuoteVersions and QuoteOutcomes tables from the README, with the exact column names, types and unique columns.
   By default a table takes two unique Var Char columns, so don't make link_hash unique.
   Clear every App User permission on both. If you can't do this, give me the steps for the console and wait.
6. Copy functions/quotes/catalyst-config.example.json to catalyst-config.json in the same folder. Ask me for my business name,
   currency and time zone. Put a new random value in STAFF_KEY. Tell me where it is, but don't print it and don't commit it.
7. Show me what will be deployed and ask me. Then run `catalyst deploy --only functions:quotes`.
8. Do the checks in step 4 of the README with made-up customers. For the last one, send 20 requests at the same time,
   half accept and half decline, and check that one of them says "recorded": true. Show me the results.

Don't change how QuoteOutcomes is used.
```
