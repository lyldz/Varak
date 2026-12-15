const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AutoPage = require('../auto-page-core.js');
const ROOT = path.join(__dirname, '..');

function fakeClock() {
  let time = 0, nextId = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimeout(fn, delay) {
      const id = ++nextId;
      timers.set(id, { at: time + delay, fn });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const end = time + ms;
      while (true) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        timers.delete(next[0]);
        time = next[1].at;
        next[1].fn();
      }
      time = end;
    },
  };
}

function create(clock, onExpire = () => {}) {
  return AutoPage.create({ ...clock, onExpire });
}

test('defaults to stopped at 30 seconds; each speed tap changes five seconds within bounds', () => {
  const timer = create(fakeClock());
  assert.deepEqual(timer.getState(), { intervalSec: 30, status: 'stopped', remainingSec: 30 });

  timer.adjust(-AutoPage.STEP);
  assert.equal(timer.getState().intervalSec, 25);
  timer.setIntervalSec(-100);
  assert.equal(timer.getState().intervalSec, AutoPage.MIN);
  timer.adjust(-AutoPage.STEP);
  assert.equal(timer.getState().intervalSec, AutoPage.MIN);
  timer.setIntervalSec(1000);
  assert.equal(timer.getState().intervalSec, AutoPage.MAX);
  timer.adjust(AutoPage.STEP);
  assert.equal(timer.getState().intervalSec, AutoPage.MAX);
});

test('play, pause, resume, and stop preserve the expected timer state', () => {
  const clock = fakeClock();
  let turns = 0;
  const timer = create(clock, () => turns++);
  timer.start();
  clock.advance(10_000);
  timer.pause();
  assert.equal(timer.getState().status, 'paused');
  assert.equal(timer.getState().remainingSec, 20);
  clock.advance(30_000);
  assert.equal(turns, 0);

  timer.toggle();
  clock.advance(19_000);
  assert.equal(turns, 0);
  clock.advance(1_000);
  assert.equal(turns, 1);
  assert.equal(timer.getState().status, 'running');
  assert.equal(timer.getState().remainingSec, 30);

  timer.stop();
  assert.equal(timer.getState().status, 'stopped');
  assert.equal(timer.getState().remainingSec, 30);
  clock.advance(30_000);
  assert.equal(turns, 1);
});

test('expiry repeats and resetting after a manual turn starts a fresh interval', () => {
  const clock = fakeClock();
  let turns = 0;
  const timer = create(clock, () => turns++);
  timer.start();
  clock.advance(25_000);
  timer.reset();
  clock.advance(29_999);
  assert.equal(turns, 0);
  clock.advance(1);
  assert.equal(turns, 1);
  clock.advance(30_000);
  assert.equal(turns, 2);
});

test('changing speed while running starts a full interval at the selected speed', () => {
  const clock = fakeClock();
  const timer = create(clock);
  timer.start();
  clock.advance(10_000);
  timer.adjust(AutoPage.STEP);
  assert.deepEqual(timer.getState(), { intervalSec: 35, status: 'running', remainingSec: 35 });
  clock.advance(34_999);
  assert.equal(timer.getState().remainingSec, 1);
});

test('countdown is visible only while running in the final ten seconds', () => {
  assert.equal(AutoPage.shouldShowCountdown({ status: 'running', remainingSec: 10 }), true);
  assert.equal(AutoPage.shouldShowCountdown({ status: 'running', remainingSec: 11 }), false);
  assert.equal(AutoPage.shouldShowCountdown({ status: 'paused', remainingSec: 5 }), false);
  assert.equal(AutoPage.shouldShowCountdown({ status: 'stopped', remainingSec: 5 }), false);
});

test('auto-page core is registered for web, service-worker, and Android builds', () => {
  for (const file of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml', 'index.html']) {
    assert.match(fs.readFileSync(path.join(ROOT, file), 'utf8'), /auto-page-core\.js/, file);
  }
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.indexOf('auto-page-core.js') < html.indexOf('app.js'), 'core must load before app.js');
});
