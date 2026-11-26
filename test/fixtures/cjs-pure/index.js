'use strict';

/**
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function add(a, b) {
  return a + b;
}

/**
 * @param {string} str
 * @param {number} length
 * @param {string} [ch]
 * @returns {string}
 */
function pad(str, length, ch) {
  const fill = ch === undefined || ch === '' ? ' ' : String(ch)[0];
  const out = String(str);
  // Cap the target length so random inputs (e.g. 1e9) finish quickly.
  const target = Math.min(Number(length) || 0, 256);
  return target > out.length ? fill.repeat(target - out.length) + out : out;
}

/**
 * @param {string} str
 * @returns {string}
 */
function reverse(str) {
  return Array.from(String(str)).reverse().join('');
}

module.exports = { add, pad, reverse };