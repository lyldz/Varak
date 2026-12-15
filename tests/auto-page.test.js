const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../auto-page-core.js');

test('default interval and stored values are normalized to five-second steps', () => {
  assert.equal(A.normalizeInterval(NaN), 30);
  assert.equal(A.normalizeInterval(32), 30);
  assert.equal(A.normalizeInterval(33), 35);
});

test('rabbit and turtle adjust the interval by one step', () => {
  assert.equal(A.adjustInterval(30, 'faster'), 25);
  assert.equal(A.adjustInterval(30, 'slower'), 35);
});

test('interval adjustments stay within the supported bounds', () => {
  assert.equal(A.adjustInterval(A.MIN_INTERVAL, 'faster'), A.MIN_INTERVAL);
  assert.equal(A.adjustInterval(A.MAX_INTERVAL, 'slower'), A.MAX_INTERVAL);
});

test('countdown rounds up and never goes below zero', () => {
  assert.equal(A.secondsRemaining(10_001, 1_000), 10);
  assert.equal(A.secondsRemaining(10_001, 10_000), 1);
  assert.equal(A.secondsRemaining(10_000, 10_001), 0);
});

test('auto-page core is included in the PWA, Android bundle, and CI paths', () => {
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /auto-page-core\.js/);
  assert.match(fs.readFileSync(path.join(root, 'scripts/build-www.js'), 'utf8'), /'auto-page-core\.js'/);
  assert.match(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), /'auto-page-core\.js'/);
  assert.match(fs.readFileSync(path.join(root, '.github/workflows/android.yml'), 'utf8'), /'auto-page-core\.js'/);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /<section id="mAa"[\s\S]*id="autoPageBar"/);
  assert.match(html, /id="autoPageCountdown"[^>]*hidden/);
  assert.doesNotMatch(html.slice(html.indexOf('<footer id="foot">'), html.indexOf('</footer>')), /autoPageBar/);
});
