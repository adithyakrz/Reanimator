'use strict';

/**
 * Exits the process with code 7 when n is negative.
 * @param {number} n
 * @returns {number}
 */
function check(n) {
  if (n < 0) process.exit(7);
  return n * 2;
}

module.exports = { check };