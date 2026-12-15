'use strict';

(() => {
  const DEFAULT_INTERVAL = 30;
  const MIN_INTERVAL = 5;
  const MAX_INTERVAL = 120;
  const STEP = 5;

  function normalizeInterval(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value)) return DEFAULT_INTERVAL;
    return Math.max(MIN_INTERVAL, Math.min(MAX_INTERVAL, Math.round(value / STEP) * STEP));
  }

  function adjustInterval(seconds, direction) {
    const delta = direction === 'faster' ? -STEP : direction === 'slower' ? STEP : 0;
    return normalizeInterval(normalizeInterval(seconds) + delta);
  }

  function secondsRemaining(deadline, now = Date.now()) {
    return Math.max(0, Math.ceil((deadline - now) / 1000));
  }

  const api = Object.freeze({ DEFAULT_INTERVAL, MIN_INTERVAL, MAX_INTERVAL, STEP, normalizeInterval, adjustInterval, secondsRemaining });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.VarakAutoPage = api;
})();
