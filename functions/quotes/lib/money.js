'use strict';
// Money is whole cents, quantities are thousandths, and tax rates are thousandths of a percent.
// Everything is BigInt while it is multiplied, so nothing is ever a rounded floating point number.
//
// Rounding rule: each line is rounded to a whole cent, halves up. The subtotal is the sum of the
// rounded lines. Tax is worked out once, on the subtotal, and rounded the same way.
const { AppError } = require('./errors');

const MAX_TOTAL = 100_000_000_000n; // 1,000,000,000.00

// '12.5' with 2 decimals gives 1250n. Null if the text is anything else.
function parseDecimal(text, wholeDigits, decimals) {
  const match = typeof text === 'string' && new RegExp(`^(\\d{1,${wholeDigits}})(?:\\.(\\d{1,${decimals}}))?$`).exec(text);
  return match ? BigInt(match[1] + (match[2] || '').padEnd(decimals, '0')) : null;
}

const divideHalfUp = (value, by) => (value + by / 2n) / by;

// lines: [{ quantity, unitCents }] and taxRate, all BigInt.
function totals(lines, taxRate) {
  const lineCents = lines.map((l) => divideHalfUp(l.quantity * l.unitCents, 1000n));
  const subtotal = lineCents.reduce((sum, cents) => sum + cents, 0n);
  const tax = divideHalfUp(subtotal * taxRate, 100_000n);
  const total = subtotal + tax;
  if (total > MAX_TOTAL) throw new AppError(400, 'TOO_LARGE', 'The total is too large.');
  return { lineCents: lineCents.map(Number), subtotal: Number(subtotal), tax: Number(tax), total: Number(total) };
}

// 1250 with 2 decimals gives '12.50'. `trim` leaves out zeros at the end: '1.5' and not '1.500'.
function decimal(value, decimals, trim = false) {
  const digits = String(value).padStart(decimals + 1, '0');
  const text = `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
  return trim ? text.replace(/\.?0+$/, '') : text;
}

module.exports = { parseDecimal, totals, decimal };
