import { assert, choice, expect, host, knownBug, test, type Choice } from "@anomaly/tear/mbt";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const VarakReaderSession = require(fileURLToPath(new URL("../reader-session.js", import.meta.url)));

type Act =
  | { op: "open"; bookId: "A" | "B"; mode: "ok" | "nullView" | "initFail"; delay: number }
  | { op: "close"; keepHome: boolean }
  | { op: "readStep" };

interface Snap {
  currentId: string | null;
  currentHasView: boolean;
  currentActive: boolean;
  liveViews: string[];
  duplicateDestroys: number;
  staleEvents: string[];
  prematureSaves: string[];
  readySessions: number[];
}

interface Harness {
  mgr: any;
  seq: number;
  nowMs: number;
  liveViews: Map<number, string>;
  destroyedIds: Set<number>;
  duplicateDestroys: number;
  staleEvents: string[];
  prematureSaves: string[];
  readySet: Set<number>;
  sessionTag: WeakMap<object, number>;
  nextMode: Map<string, { mode: "ok" | "nullView" | "initFail"; delay: number }>;
  disposedSet: WeakSet<object>;
}

const tick = (n: number) =>
  new Promise<void>((resolve) => {
    let rem = Math.max(0, n);
    const step = () => {
      if (rem <= 0) resolve();
      else {
        rem--;
        Promise.resolve().then(step);
      }
    };
    step();
  });

function createHarness(): Harness {
  const h: Harness = {
    mgr: null,
    seq: 0,
    nowMs: 1_700_000_000_000,
    liveViews: new Map(),
    destroyedIds: new Set(),
    duplicateDestroys: 0,
    staleEvents: [],
    prematureSaves: [],
    readySet: new Set(),
    sessionTag: new WeakMap(),
    nextMode: new Map(),
    disposedSet: new WeakSet(),
  };

  const tagOf = (session: any) => {
    let id = h.sessionTag.get(session);
    if (!id) {
      id = ++h.seq;
      h.sessionTag.set(session, id);
    }
    return id;
  };

  const cfgFor = (bookId: string) => h.nextMode.get(bookId) || { mode: "ok", delay: 1 };

  const library = {
    getBook: async (id: string) => {
      await tick(cfgFor(id).delay);
      return { id, title: "Kitap " + id, cfi: id === "A" ? "epubcfi(/6/4)" : "", pct: 0.25 };
    },
    getFile: async (id: string) => {
      await tick(cfgFor(id).delay);
      return { id };
    },
    createReadingId: () => "r-" + ++h.seq,
    saveReading: (reading: any) => {
      // reading.id belongs to a session; check if that session ever reached ui.ready
      const sid = reading?._sid;
      if (sid && !h.readySet.has(sid)) {
        h.prematureSaves.push(`saveReading:${reading.bookId}:${sid}`);
      }
    },
    savePosition: (book: any) => {
      const sid = book?._sid;
      if (sid && !h.readySet.has(sid)) {
        h.prematureSaves.push(`savePosition:${book.id}:${sid}`);
      }
    },
    saveStats: () => {},
  };

  const reader = {
    create: async (_file: any, session: any) => {
      const sid = tagOf(session);
      const cfg = cfgFor(session.id);
      if (session.book) session.book._sid = sid;
      if (session.reading) session.reading._sid = sid;
      await tick(cfg.delay);
      if (cfg.mode === "nullView") return null;
      const viewId = ++h.seq;
      h.liveViews.set(viewId, session.id);
      return {
        init: async (_cfi?: string) => {
          if (!session.active) h.staleEvents.push(`init-inactive:${session.id}`);
          await tick(1);
          if (cfg.mode === "initFail") throw new Error("corrupt-epub");
        },
        goToFraction: async (_pct: number) => {
          if (!session.active) h.staleEvents.push(`goToFraction-inactive:${session.id}`);
          await tick(1);
        },
        destroy: () => {
          if (h.destroyedIds.has(viewId)) h.duplicateDestroys++;
          h.destroyedIds.add(viewId);
          h.liveViews.delete(viewId);
        },
      };
    },
    prepare: (session: any) => {
      if (!session.active) h.staleEvents.push(`prepare-inactive:${session.id}`);
    },
    positionReady: () => {},
    restoreHighlights: async (session: any) => {
      if (!session.active) h.staleEvents.push(`highlights-inactive:${session.id}`);
      await tick(1);
    },
    position: () => 0.42,
  };

  const device = {
    documentId: (book: any) => "doc-" + book.id,
    connect: () => {},
    syncClosing: (session: any) => {
      const sid = h.sessionTag.get(session);
      if (sid && !h.readySet.has(sid)) {
        h.prematureSaves.push(`syncClosing:${session.id}:${sid}`);
      }
    },
    syncOpened: () => {},
  };

  const ui = {
    mount: (session: any) => {
      const sid = tagOf(session);
      if (session.book) session.book._sid = sid;
      if (session.reading) session.reading._sid = sid;
      if (!session.active) h.staleEvents.push(`mount-inactive:${session.id}`);
    },
    reset: () => {},
    missing: () => {},
    ready: (session: any) => {
      const sid = tagOf(session);
      if (!session.active) h.staleEvents.push(`ready-inactive:${session.id}`);
      h.readySet.add(sid);
    },
    failed: () => {},
  };

  h.mgr = VarakReaderSession.create({
    library,
    reader,
    device,
    ui,
    now: () => new Date((h.nowMs += 1000)),
  });
  return h;
}

const sessionHost = host<Harness, Act, string, Snap>({
  open: () => createHarness(),
  async act(h, a) {
    if (a.op === "open") {
      h.nextMode.set(a.bookId, { mode: a.mode, delay: a.delay });
      const res = await h.mgr.open(a.bookId);
      return res ? `opened:${res.id}` : `aborted:${a.bookId}`;
    }
    if (a.op === "close") {
      h.mgr.close(a.keepHome);
      return "closed";
    }
    if (a.op === "readStep") {
      const cur = h.mgr.current;
      if (cur?.book) cur.book.pct = Math.min(1, Number((cur.book.pct + 0.1).toFixed(2)));
      return cur ? `step:${cur.id}` : "step:none";
    }
    return "noop";
  },
  observe(h): Snap {
    const cur = h.mgr.current;
    return {
      currentId: cur ? cur.id : null,
      currentHasView: Boolean(cur && cur.view),
      currentActive: Boolean(cur && cur.active),
      liveViews: [...h.liveViews.values()],
      duplicateDestroys: h.duplicateDestroys,
      staleEvents: [...h.staleEvents],
      prematureSaves: [...h.prematureSaves],
      readySessions: [...h.readySet],
    };
  },
  close(h) {
    h.mgr.close(true);
  },
});

export default test<Act, Record<string, never>, { app: typeof sessionHost }>({
  id: "reader-session-races",
  maxSteps: 14,
  concurrency: 2,
  hosts: { app: sessionHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: "open", bookId: "A", mode: "ok", delay: 2 }, 3),
      choice<Act>({ op: "open", bookId: "B", mode: "ok", delay: 1 }, 3),
      choice<Act>({ op: "open", bookId: "A", mode: "nullView", delay: 1 }, 1),
      choice<Act>({ op: "open", bookId: "B", mode: "initFail", delay: 1 }, 1),
      choice<Act>({ op: "close", keepHome: true }, 2),
      choice<Act>({ op: "close", keepHome: false }, 1),
      choice<Act>({ op: "readStep" }, 1),
    ];
  },
  act(w, a) {
    w.hosts.app.send(a);
  },
  check(w) {
    const snap = w.snapshots.app;
    expect(snap.duplicateDestroys, "no-duplicate-destroy").toEqual(0);
    expect(snap.staleEvents, "no-stale-callbacks").toEqual([]);
    assert(snap.liveViews.length <= 1, "single-live-view", `leaked live views: ${JSON.stringify(snap.liveViews)}`);
    if (snap.currentId === null) {
      expect(snap.liveViews.length, "no-view-when-closed").toEqual(0);
    } else {
      assert(snap.currentActive, "current-session-active", `current session ${snap.currentId} is inactive`);
      if (!snap.currentHasView) {
        knownBug("reader-session-zombie-null-view", { issue: "BUG-12" });
      }
      assert(
        snap.currentHasView,
        "no-zombie-current-without-view",
        `settled session ${snap.currentId} has null view`,
      );
      expect(snap.liveViews, "live-view-matches-current").toEqual([snap.currentId]);
    }
    if (snap.prematureSaves.length > 0) {
      knownBug("reader-session-premature-save-on-close", { issue: "BUG-14" });
    }
    expect(snap.prematureSaves, "no-premature-save-before-ready").toEqual([]);
  },
});
