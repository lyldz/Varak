const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const native = fs.readFileSync(
  path.join(root, 'android/app/src/main/java/io/github/lyldz/varak/MainActivity.java'),
  'utf8'
);

test('book3d no longer adds the diagnostic overlay or collects display-only timing', () => {
  assert.doesNotMatch(app, /KIVRIM GÜNLÜĞÜ|b3dbg|b3Monitor|b3Show|b3Begin|b3L\(/);
  assert.doesNotMatch(app, /b3\.stats/);
  assert.doesNotMatch(native, /isDeneme\(/);
});
