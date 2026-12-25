'use strict';
const { createHandler } = require('./lib/http');
const { readConfig } = require('./lib/config');
const { connect } = require('./lib/store');

module.exports = createHandler({ connect, config: readConfig(process.env) });
