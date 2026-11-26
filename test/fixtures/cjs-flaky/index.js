'use strict';

/**
 * Returns a different value on every call.
 * @returns {number}
 */
function roll() {
  return Math.random();
}

module.exports = { roll };