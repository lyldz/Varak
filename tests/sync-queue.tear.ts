import { assert, choice, expect, host, knownBug, test, type Choice } from "@anomaly/tear/mbt";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const VarakSync = require(fileURLToPath(new URL("../sync-core.js", import.meta.url)));

type Act =
  | { op: "putAndFlush"; id: "n1" | "n2"; deleted: boolean }
  | { op: "putOnly"; id: "n1" | "n2"; deleted: boolean }
  | { op: "flush" }
  | { op: "remove"; id: "n1" | "n2" }
  | { op: "setServer"; status: 200 | 500 | 401 | 404 }
  | { op: "switchAccount"; acct: "acctA" | "acctB" };

interface Snap {
  account: string;
  serverStatus: number;
  queueSize: number;
  rawQueueLen: number;
  deletedIds: string[];
  pendingDeleted: string[];
  crossAccountWrites: string[];
  staleServerOverwrites: string[];
  serverState: Record<string, { ver: number; deleted: boolean }>;
  expectedOnline: Record<string, { ver: number; deleted: boolean }>;
}

interface Harness {
  storageMap: Map<string, string>;
  account: "acctA" | "acctB";
  serverStatus: 200 | 500 | 401 | 404;
  verSeq: number;
  queue: any;
  serverState: Map<string, { ver: number; deleted: boolean }>;
  expectedLatest: Map<string, { ver: number; deleted: boolean }>;
  crossAccountWrites: string[];
  staleServerOverwrites: string[];
  lastFlushOk: boolean;
}

const yieldTick = () => new Promise<void>((r) => Promise.resolve().then(() => Promise.resolve().then(r)));

function createHarness(): Harness {
  const storageMap = new Map<string, string>();
  const storage = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      storageMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
  };

  const h: Harness = {
    storageMap,
    account: "acctA",
    serverStatus: 200,
    verSeq: 0,
    queue: null,
    serverState: new Map(),
    expectedLatest: new Map(),
    crossAccountWrites: [],
    staleServerOverwrites: [],
    lastFlushOk: false,
  };

  // app.js:6137-6143 gibi: send aktif hesap (ks) uzerinden gonderir
  const send = async (entry: any) => {
    const targetAccountAtSendStart = h.account;
    if (entry.a !== targetAccountAtSendStart) {
      h.crossAccountWrites.push(`entry:${entry.a}->sentAs:${targetAccountAtSendStart}:${entry.id}`);
    }
    const statusAtStart = h.serverStatus;
    await yieldTick();
    if (statusAtStart !== 200) {
      return { ok: false, status: statusAtStart };
    }
    const key = `${targetAccountAtSendStart}|${entry.id}`;
    const prev = h.serverState.get(key);
    const ver = entry.payload.ver;
    if (prev && ver < prev.ver) {
      h.staleServerOverwrites.push(`${key}:prev=${prev.ver},got=${ver}`);
    }
    h.serverState.set(key, { ver, deleted: Boolean(entry.payload.deleted) });
    return { ok: true, status: 200 };
  };

  h.queue = VarakSync.createQueue({
    storage,
    send,
    account: () => h.account,
  });
  return h;
}

const queueHost = host<Harness, Act, string, Snap>({
  open: () => createHarness(),
  async act(h, a) {
    if (a.op === "putOnly" || a.op === "putAndFlush") {
      const ver = ++h.verSeq;
      const payload = a.deleted ? { id: a.id, deleted: 1, ver } : { id: a.id, note: "v" + ver, ver };
      h.queue.put("clip", "doc1", a.id, payload);
      h.expectedLatest.set(`${h.account}|${a.id}`, { ver, deleted: a.deleted });
      if (a.op === "putAndFlush") {
        await h.queue.flush(false);
        return `putFlush:${h.account}:${a.id}:v${ver}`;
      }
      return `put:${h.account}:${a.id}:v${ver}`;
    }
    if (a.op === "flush") {
      await h.queue.flush(false);
      return `flushed:${h.account}`;
    }
    if (a.op === "remove") {
      h.queue.remove("clip", "doc1", a.id);
      return `removed:${h.account}:${a.id}`;
    }
    if (a.op === "setServer") {
      h.serverStatus = a.status;
      return `srv:${a.status}`;
    }
    if (a.op === "switchAccount") {
      h.account = a.acct;
      return `acct:${a.acct}`;
    }
    return "noop";
  },
  observe(h): Snap {
    const raw = JSON.parse(h.storageMap.get(VarakSync.QUEUE_KEY) || "[]");
    const pend = h.queue.pending("clip", "doc1");
    const serverState: Record<string, { ver: number; deleted: boolean }> = {};
    for (const [k, v] of h.serverState.entries()) serverState[k] = v;
    const expectedOnline: Record<string, { ver: number; deleted: boolean }> = {};
    for (const [k, v] of h.expectedLatest.entries()) expectedOnline[k] = v;
    return {
      account: h.account,
      serverStatus: h.serverStatus,
      queueSize: h.queue.size(),
      rawQueueLen: Array.isArray(raw) ? raw.length : 0,
      deletedIds: [...h.queue.deletedIds()].sort(),
      pendingDeleted: [...pend.deleted].sort(),
      crossAccountWrites: [...h.crossAccountWrites],
      staleServerOverwrites: [...h.staleServerOverwrites],
      serverState,
      expectedOnline,
    };
  },
});

interface State {
  lastStep: number;
  roundHadFlush: boolean;
  roundHadSwitch: boolean;
  roundHadPutOnly: boolean;
  roundHadStatusChange: boolean;
}

export default test<Act, State, { q: typeof queueHost }>({
  id: "sync-queue-races",
  maxSteps: 14,
  concurrency: 2,
  hosts: { q: queueHost },
  state: () => ({
    lastStep: -1,
    roundHadFlush: false,
    roundHadSwitch: false,
    roundHadPutOnly: false,
    roundHadStatusChange: false,
  }),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: "putAndFlush", id: "n1", deleted: false }, 3),
      choice<Act>({ op: "putAndFlush", id: "n1", deleted: true }, 2),
      choice<Act>({ op: "putAndFlush", id: "n2", deleted: false }, 2),
      choice<Act>({ op: "putOnly", id: "n1", deleted: false }, 1),
      choice<Act>({ op: "flush" }, 3),
      choice<Act>({ op: "remove", id: "n1" }, 1),
      choice<Act>({ op: "setServer", status: 200 }, 2),
      choice<Act>({ op: "setServer", status: 500 }, 1),
      choice<Act>({ op: "setServer", status: 401 }, 1),
      choice<Act>({ op: "setServer", status: 404 }, 1),
      choice<Act>({ op: "switchAccount", acct: "acctA" }, 1),
      choice<Act>({ op: "switchAccount", acct: "acctB" }, 1),
    ];
  },
  act(w, a) {
    if (w.step !== w.state.lastStep) {
      w.state.lastStep = w.step;
      w.state.roundHadFlush = false;
      w.state.roundHadSwitch = false;
      w.state.roundHadPutOnly = false;
      w.state.roundHadStatusChange = false;
    }
    if (a.op === "flush" || a.op === "putAndFlush") w.state.roundHadFlush = true;
    if (a.op === "putOnly") w.state.roundHadPutOnly = true;
    if (a.op === "switchAccount") w.state.roundHadSwitch = true;
    if (a.op === "setServer") w.state.roundHadStatusChange = true;
    w.hosts.q.send(a);
  },
  reply(w) {
    // reset flags after check runs? No, reply runs per action before check!
    // We use check() only to inspect, so we reset in act() when a new step starts?
    // Wait: we track step number to avoid cross-step leakage cleanly.
    void w;
  },
  check(w) {
    const snap = w.snapshots.q;
    expect(snap.crossAccountWrites, "no-cross-account-leak").toEqual([]);
    expect(snap.staleServerOverwrites, "no-stale-server-overwrite").toEqual([]);

    // deletedIds aktif hesapla uyumlu olmalı (başka hesabın silme kuyruğu aktif hesaba sızmamalı)
    if (JSON.stringify(snap.deletedIds) !== JSON.stringify(snap.pendingDeleted)) {
      knownBug("sync-queue-deleted-ids-cross-account", { issue: "BUG-15" });
    }
    expect(snap.deletedIds, "deleted-ids-account-scoped").toEqual(snap.pendingDeleted);

    // Eğer bu adımda flush yapıldıysa, sunucu 200 idiyse ve hesap değişmediyse/putOnly eklenmediyse kuyruk boşalmalı
    if (
      w.state.roundHadFlush &&
      !w.state.roundHadSwitch &&
      !w.state.roundHadPutOnly &&
      !w.state.roundHadStatusChange &&
      snap.serverStatus === 200
    ) {
      if (snap.queueSize > 0) {
        knownBug("sync-queue-flush-busy-race", { issue: "BUG-13" });
      }
      expect(snap.queueSize, "flush-drains-online-queue").toEqual(0);
    }
  },
});
