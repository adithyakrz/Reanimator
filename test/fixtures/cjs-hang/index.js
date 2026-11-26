'use strict';

/**
 * Loops forever when n is negative.
 * @param {number} n
 * @returns {number}
 */
function spin(n) {
  if (n < 0) {
    for (;;) {
      // busy loop
    }
  }
  return n + 1;
}

/**
 * Returns a promise that never settles when s is "never".
 * @param {"never"|"ok"} s
 * @returns {Promise<string>}
 */
function wait(s) {
  if (s === 'never') return new Promise(() => {});
  return Promise.resolve(s);
}

module.exports = { spin, wait };