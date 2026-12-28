(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakReaderSession = factory();
})(globalThis, function () {
  function createScope() {
    const controller = new AbortController();
    const cleanups = new Set();
    const signal = controller.signal;
    const own = cleanup => {
      const dispose = () => {
        try { Promise.resolve(cleanup()).catch(() => {}); } catch {}
      };
      if (signal.aborted) dispose();
      else cleanups.add(dispose);
      return () => { if (cleanups.delete(dispose)) dispose(); };
    };
    return {
      signal,
      get active() { return !signal.aborted; },
      own,
      guard: fn => (...args) => { if (!signal.aborted) return fn(...args); },
      wait(schedule, cancel) {
        if (signal.aborted) return Promise.resolve(null);
        return new Promise(resolve => {
          let id, done = false, release;
          const finish = value => {
            if (done) return;
            done = true;
            release();
            resolve(value ?? true);
          };
          release = own(() => {
            if (done) return;
            done = true;
            try { cancel(id); } catch {}
            resolve(null);
          });
          id = schedule(finish);
        });
      },
      dispose() {
        controller.abort();
        for (const cleanup of cleanups) cleanup();
        cleanups.clear();
      },
    };
  }

  function create({ library, reader, device, ui, now = () => new Date() }) {
    let current = null;
    const attempt = fn => {
      try { return Promise.resolve(fn()).catch(() => {}); } catch { return Promise.resolve(); }
    };

    function close(keepHome) {
      const session = current;
      current = null;
      if (session?.ready && session.book) {
        attempt(() => { session.reading.toPct = reader.position(); });
        attempt(() => library.saveReading(session.reading));
        attempt(() => library.savePosition(session.book));
        attempt(() => library.saveStats());
        attempt(() => device.syncClosing(session));
      }
      session?.dispose();
      ui.reset(keepHome);
    }

    function open(id) {
      if (current && current.id === id) return current.opening;
      close(true);
      const session = Object.assign(createScope(), { id, book: null, view: null, reading: null, ready: false });
      current = session;
      session.opening = load(session);
      return session.opening;
    }

    async function load(session) {
      const { id } = session;
      try {
        const [book, file] = await Promise.all([library.getBook(id), library.getFile(id)]);
        if (!session.active) return;
        if (!book || !file) {
          close(true);
          ui.missing(book);
          return;
        }
        const started = now();
        const pct = Number.isFinite(book.pct) ? book.pct : 0;
        let doc = '';
        await attempt(() => { doc = device.documentId(book); });
        if (!session.active) return;
        session.reading = {
          id: library.createReadingId(), bookId: book.id, doc, title: book.title || '',
          startedAt: Math.floor(started.getTime() / 1000), sec: 0, fromPct: pct, toPct: pct,
          tz: -started.getTimezoneOffset(),
        };
        session.book = book;
        ui.mount(session);
        attempt(() => device.connect(session));
        const view = await reader.create(file, session);
        if (!view) {
          if (session.active && current === session) close(true);
          return;
        }
        session.own(() => view.destroy());
        if (!session.active) return;
        session.view = view;
        reader.prepare(session);
        await view.init(book.cfi || undefined);
        if (!session.active) return;
        let restored = true;
        if (!book.cfi && typeof book.pct === 'number' && book.pct > 0.005) {
          try { await view.goToFraction(book.pct); } catch { restored = false; }
        }
        if (!session.active) return;
        reader.positionReady(restored);
        await attempt(() => reader.restoreHighlights(session));
        if (!session.active) return;
        session.ready = true;
        ui.ready(session);
        attempt(() => device.syncOpened(session));
        return session;
      } catch (error) {
        if (!session.active) return;
        close();
        ui.failed(error);
      }
    }

    return { open, close, get current() { return current; } };
  }

  return { create };
});
