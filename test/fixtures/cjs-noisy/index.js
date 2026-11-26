'use strict';

/**
 * Writes more than 1 MiB to stdout, then returns n.
 * @param {number} n
 * @returns {number}
 */
function shout(n) {
  process.stdout.write('x'.repeat(1024 * 1024 + 4096) + '\n');
  return n;
}

module.exports = { shout };