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
  let out = String(str);
  while (out.length < length) out = fill + out;
  return out;
}

/**
 * @param {string} str
 * @returns {string}
 */
function reverse(str) {
  return Array.from(String(str)).reverse().join('');
}

module.exports = { add, pad, reverse };