/**
 * Tests for yt-search module loading
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');

describe('yt-search module', () => {
  it('should load the bundled distribution', () => {
    const yts = require('yt-search/dist/yt-search.min.js');
    assert.ok(yts);
    assert.strictEqual(typeof yts, 'function');
  });

  it('should export search property', () => {
    const yts = require('yt-search/dist/yt-search.min.js');
    assert.ok(yts.search);
    assert.strictEqual(typeof yts.search, 'function');
  });

  it('should export opts as function or object', () => {
    const yts = require('yt-search/dist/yt-search.min.js');
    assert.ok(yts.opts);
    // opts can be either a function or an object depending on the module version
    assert.ok(typeof yts.opts === 'function' || typeof yts.opts === 'object');
  });
});
