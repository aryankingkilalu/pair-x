'use strict';

const { randomBytes } = require('node:crypto');

function makeid(bytes = 16) {
  return randomBytes(bytes).toString('hex');
}

module.exports = { makeid };
