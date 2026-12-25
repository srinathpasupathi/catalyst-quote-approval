'use strict';
const { isTimeZone } = require('./dates');

const MIN_KEY_LENGTH = 24;

function readConfig(env) {
  const config = {
    staffKey: env.STAFF_KEY || '',
    businessName: (env.BUSINESS_NAME || '').trim(),
    currency: (env.CURRENCY || '').trim().toUpperCase(),
    timeZone: (env.TIME_ZONE || '').trim(),
    problems: [],
  };
  if (config.staffKey.length < MIN_KEY_LENGTH) config.problems.push(`STAFF_KEY needs at least ${MIN_KEY_LENGTH} characters`);
  if (!config.businessName || config.businessName.length > 200) config.problems.push('BUSINESS_NAME needs 1 to 200 characters');
  if (!hasCents(config.currency)) config.problems.push('CURRENCY must be a code with two decimals, such as USD, EUR or INR');
  if (!isTimeZone(config.timeZone)) config.problems.push('TIME_ZONE must be a name such as Europe/Berlin');
  return config;
}

// All sums are in hundredths, so currencies such as JPY (none) or KWD (three decimals) are out.
function hasCents(code) {
  if (!/^[A-Z]{3}$/.test(code) || !Intl.supportedValuesOf('currency').includes(code)) return false;
  const format = new Intl.NumberFormat('en', { style: 'currency', currency: code });
  return format.resolvedOptions().maximumFractionDigits === 2;
}

module.exports = { readConfig };
