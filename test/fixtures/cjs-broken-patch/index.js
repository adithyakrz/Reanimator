'use strict';

/**
 * @param {number} n
 * @returns {number}
 */
function inc(n) {
  return n + 1;
}

// The second export name is computed at runtime and ends in a lone surrogate (U+D800).
// ESM export names must be well-formed Unicode, so the generated ESM wrapper cannot re-export it
// and the patch step fails with that name listed as missing.
const brokenName = 'broken' + String.fromCharCode(0xd800);

module.exports.inc = inc;
module.exports[brokenName] = inc;
