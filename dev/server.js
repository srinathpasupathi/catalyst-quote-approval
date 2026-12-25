'use strict';
// Runs the real function on this machine with a fake Catalyst. Quotes are in memory.
const http = require('node:http');
const { createFakeCatalyst, catalystHeaders } = require('./fake-catalyst');

const port = Number(process.env.PORT || 3000);
const prefix = '/server/quotes';
process.env.STAFF_KEY ||= 'local-staff-key-not-for-real-use';
process.env.BUSINESS_NAME ||= 'Example Garden Service';
process.env.CURRENCY ||= 'USD';
process.env.TIME_ZONE ||= 'America/New_York';

async function main() {
  await createFakeCatalyst({ tables: require('./schema') }).start();
  const handler = require('../functions/quotes');
  http.createServer((req, res) => {
    if (!req.url.startsWith(prefix)) {
      res.writeHead(302, { Location: `${prefix}/` });
      return res.end();
    }
    req.url = req.url.slice(prefix.length) || '/';
    Object.assign(req.headers, catalystHeaders);
    return handler(req, res);
  }).listen(port, '127.0.0.1', () => {
    console.log(`http://127.0.0.1:${port}${prefix}/`);
    console.log(`Staff key: ${process.env.STAFF_KEY}`);
  });
}
main();
