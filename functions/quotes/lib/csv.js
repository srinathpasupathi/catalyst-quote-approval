'use strict';

// A cell that starts with one of these can run as a formula in a spreadsheet, and customers
// choose their own name and note. The apostrophe makes it plain text.
function cell(value) {
  let text = String(value);
  if (/^\s*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n']/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// The first character tells Excel that the file is UTF-8.
const toCsv = (rows) => `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;

module.exports = { toCsv };
