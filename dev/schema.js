'use strict';
// The tables from README.md. The fake checks lengths and unique columns with this.
const short = (max, unique = false) => ({ type: 'varchar', max, unique });
const number = { type: 'bigint' };
module.exports = {
  QuoteVersions: {
    version_key: short(40, true), request_key: short(40, true), link_hash: short(64), request_hash: short(64),
    quote_id: short(20), version_no: number, customer_name: short(255), quote_title: short(255), quote_lines: { type: 'text', max: 10000 },
    tax_rate: number, subtotal_cents: number, tax_cents: number, total_cents: number, currency_code: short(3),
    business_name: short(255), valid_until: short(10), zone_name: short(64), expires_at: number, created_at: number,
  },
  QuoteOutcomes: {
    version_key: short(40, true), outcome: short(10), person_name: short(255), person_note: { type: 'text', max: 10000 },
    decided_at: number, owner_token: short(32),
  },
};
