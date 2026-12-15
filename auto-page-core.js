(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakAutoPage = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MIN = 5, MAX = 120, STEP = 5, DEFAULT = 30;

  function create(options = {}) {
    const now = options.now || Date.now;
    const setTimer = options.setTimeout || setTimeout;
    const clearTimer = options.clearTimeout || clearTimeout;
    const onChange = options.onChange || (() => {});
    const onExpire = options.onExpire || (() => {});
    let intervalSec = DEFAULT, status = 'stopped', remainingMs = DEFAULT * 1000;
    let deadline = 0, timer = null;

    function state() {
      const ms = status === 'running' ? Math.max(0, deadline - now()) : remainingMs;
      return { intervalSec, status, remainingSec: Math.ceil(ms / 1000) };
    }

    function emit() { onChange(state()); }

    function clear() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    }

    function schedule() {
      clear();
      if (status !== 'running') return;
      timer = setTimer(() => {
        timer = null;
        if (status !== 'running') return;
        if (deadline - now() <= 0) {
          remainingMs = intervalSec * 1000;
          deadline = now() + remainingMs;
          emit();
          onExpire();
        } else emit();
        schedule();
      }, Math.min(1000, Math.max(1, deadline - now())));
    }

    function start() {
      if (status === 'running') return;
      if (status === 'stopped') remainingMs = intervalSec * 1000;
      status = 'running';
      deadline = now() + remainingMs;
      emit();
      schedule();
    }

    function pause() {
      if (status !== 'running') return;
      remainingMs = Math.max(0, deadline - now());
      status = 'paused';
      clear();
      emit();
    }

    function toggle() {
      if (status === 'running') pause();
      else start();
    }

    function stop() {
      clear();
      status = 'stopped';
      remainingMs = intervalSec * 1000;
      emit();
    }

    function setIntervalSec(value) {
      const n = Number(value);
      if (!Number.isFinite(n)) return;
      intervalSec = Math.min(MAX, Math.max(MIN, Math.round(n / STEP) * STEP));
      if (status === 'running') {
        remainingMs = intervalSec * 1000;
        deadline = now() + remainingMs;
        schedule();
      } else if (status === 'paused') remainingMs = intervalSec * 1000;
      else remainingMs = intervalSec * 1000;
      emit();
    }

    function adjust(delta) { setIntervalSec(intervalSec + delta); }

    function reset() {
      if (status === 'stopped') return;
      remainingMs = intervalSec * 1000;
      if (status === 'running') {
        deadline = now() + remainingMs;
        schedule();
      }
      emit();
    }

    return { getState: state, start, pause, toggle, stop, setIntervalSec, adjust, reset };
  }

  const shouldShowCountdown = state => !!state && state.status === 'running' && state.remainingSec <= 10;

  return { MIN, MAX, STEP, DEFAULT, create, shouldShowCountdown };
});
