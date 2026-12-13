// The pick hook's spec (plan Decision 7, T1.3: every Accept, Resolve, Choose and Act line, sign-in then continue, and
// edge cases E1–E4, E11, E13–E15, E23, E24; the extension-fill plan, T2.1: Design Decisions 3, 4 and 10, the
// must-handle list's rows 4–13, 26, 28, 29, 31–33, 35, 36, 38 and 39). Run by upstream's jest inside build.sh's
// container, never on the host:
//   bash apps/kount-extension/build/build.sh --test
// Every address is a reserved example domain; no person, practice or login is named.
import { readFileSync } from "fs";
import { join } from "path";

import { BehaviorSubject, of, Subject } from "rxjs";

import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherType } from "@bitwarden/common/vault/enums";

import { LaunchRecord } from "./launch-fill";
import { LAUNCH_RECORDS_KEY, LaunchRecords, SessionMemory, siteRule } from "./launch-records";
import {
  LaunchRecordWriter,
  PickDeps,
  PickSignal,
  ProtectPickBackground,
  RedirectDetails,
  accountTag,
  chooseLogin,
  depsFrom,
  readPickSignal,
  resolveLaunch,
  resolvePick,
} from "./protect-pick.background";

const PROTECT = "https://protect.kount.com.au";
const ACCOUNT = "aaaaaaaa-0001-4000-8000-000000000001";
const TILE = "11111111-2222-4333-8444-555555555555";
const launch = (query: string) => `${PROTECT}/tiles/${TILE}/launch?${query}`;
const redirect = (over: Partial<RedirectDetails> = {}): RedirectDetails => ({
  url: launch(`t=tok&a=${ACCOUNT}`),
  redirectUrl: "https://vendor.example/login",
  statusCode: 303,
  type: "main_frame",
  ...over,
});

describe("readPickSignal — Accept", () => {
  it("accepts an off-origin 303 from the launch route with one uuid a", () => {
    expect(readPickSignal(redirect(), PROTECT)).toEqual({ accountUuid: ACCOUNT, target: "https://vendor.example/login" });
  });
  it.each([
    ["a sign-in bounce to Protect's own /auth/login (E14)", { redirectUrl: `${PROTECT}/auth/login` }],
    [
      "a sign-in bounce carrying the launch's query (signInHref, E14)",
      { redirectUrl: `${PROTECT}/auth/login?tile=${TILE}&t=tok&a=${ACCOUNT}&d=1` },
    ],
    ["a refused launch (400, E14)", { statusCode: 400 }],
    ["a tile that is gone (404)", { statusCode: 404 }],
    ["a status other than 303", { statusCode: 302 }],
    ["a 301", { statusCode: 301 }],
    ["a sub-frame", { type: "sub_frame" }],
    ["another origin's launch path", { url: `https://protect.kount.com.au.evil.example/tiles/${TILE}/launch?a=${ACCOUNT}` }],
    ["Protect on another port", { url: `https://protect.kount.com.au:8443/tiles/${TILE}/launch?a=${ACCOUNT}` }],
    ["a path that is not a launch", { url: `${PROTECT}/tiles/${TILE}?a=${ACCOUNT}` }],
    ["two a values (row 8)", { url: launch(`a=${ACCOUNT}&a=${ACCOUNT}`) }],
    ["two a values, one empty (row 8)", { url: launch(`a=${ACCOUNT}&a=`) }],
    ["an a that is not a uuid (row 8)", { url: launch("a=kp:acct:aaaaaaaa-0001") }],
    ["an empty a (row 8)", { url: launch("t=tok&a=") }],
    ["a bounce with no a (row 8)", { url: launch("t=tok"), redirectUrl: `${PROTECT}/auth/login?t=tok` }],
    ["a target that is not http(s)", { redirectUrl: "javascript:alert(1)" }],
    ["a target that does not parse", { redirectUrl: "::" }],
    ["the sign-in callback's 303 on to the launch", { url: `${PROTECT}/auth/callback?code=c&state=s`, redirectUrl: launch(`t=new&a=${ACCOUNT}`) }],
    ["http Protect when the build says https", { url: `http://protect.kount.com.au/tiles/${TILE}/launch?a=${ACCOUNT}` }],
  ])("refuses %s", (_name, over) => {
    expect(readPickSignal(redirect(over as Partial<RedirectDetails>), PROTECT)).toBeNull();
  });
  it("accepts a launch with an app position d (E5) and reads a in any case, lower-cased", () => {
    const upper = ACCOUNT.toUpperCase();
    expect(readPickSignal(redirect({ url: launch(`t=tok&a=${upper}&d=2`) }), PROTECT)).toEqual({
      accountUuid: ACCOUNT,
      target: "https://vendor.example/login",
    });
  });
  it("row 4 (Decision 3, point 3; was E4): accepts a launch with no a at all as no shared login", () => {
    expect(readPickSignal(redirect({ url: launch("t=tok") }), PROTECT)).toEqual({
      accountUuid: null,
      target: "https://vendor.example/login",
    });
    expect(readPickSignal(redirect({ url: launch("t=tok&d=3") }), PROTECT)?.accountUuid).toBeNull();
  });
  it("row 9 (Decision 3, point 5): reads a and nothing else — an unknown parameter is ignored", () => {
    const plain = readPickSignal(redirect({ url: launch(`t=tok&a=${ACCOUNT}`) }), PROTECT);
    expect(readPickSignal(redirect({ url: launch(`t=tok&a=${ACCOUNT}&own=x1&z=`) }), PROTECT)).toEqual(plain);
    expect(readPickSignal(redirect({ url: launch("t=tok&own=x1") }), PROTECT)).toEqual(
      readPickSignal(redirect({ url: launch("t=tok") }), PROTECT),
    );
  });
});

describe("accountTag", () => {
  it("is kp:acct: plus the first 13 characters, lower case", () => {
    expect(accountTag("AAAAAAAA-0001-4000-8000-000000000001")).toBe("kp:acct:aaaaaaaa-0001");
  });
});

describe("chooseLogin — Choose", () => {
  it("takes the only candidate", () => expect(chooseLogin(["b"], null, {})).toBe("b"));
  it("takes nothing from nothing", () => expect(chooseLogin([], null, {})).toBeNull());
  it("keeps the URL matches when any (E2)", () => expect(chooseLogin(["a", "b"], ["b"], { a: 9 })).toBe("b"));
  it("ignores a match list that keeps none", () => expect(chooseLogin(["a", "b"], ["z"], { b: 5 })).toBe("b"));
  it("then the most recently used", () => expect(chooseLogin(["a", "b", "c"], null, { a: 1, c: 3 })).toBe("c"));
  it("then the lowest id", () => expect(chooseLogin(["c", "b"], null, {})).toBe("b"));
});

const USER = "user-1" as UserId;
const noRecords: LaunchRecordWriter = {
  heard: async () => null,
  resolved: async () => {},
  clear: async () => {},
  accountChanged: (): void => undefined,
};
function deps(over: Partial<PickDeps> = {}, marks: string[] = []): PickDeps {
  return {
    activeUserId: async () => USER,
    status: async () => AuthenticationStatus.Unlocked,
    collections: async () => [
      { id: "col-a", externalId: accountTag(ACCOUNT) },
      { id: "col-x", externalId: "kp:acct:bbbbbbbb-0002" },
    ],
    ciphers: async () => ({
      i1: { id: "i1", type: 1, collectionIds: ["col-a"] },
      i2: { id: "i2", type: 1, collectionIds: ["col-x"] },
      o1: { id: "o1", type: 1, collectionIds: [] },
    }),
    matchingIds: async () => ["i1", "i2", "o1"],
    ownMatchingIds: async () => ["o1"],
    isKount: async () => true,
    lastUsed: async () => ({}),
    mark: async (id) => {
      marks.push(id);
    },
    records: noRecords,
    ...over,
  };
}
const signal = { accountUuid: ACCOUNT, target: "https://vendor.example/login" };
/** A scheduler that never runs: these cases end long before two minutes; the window's own cases use harness()'s. */
const inert = (): void => undefined;

describe("resolvePick — Resolve and Act", () => {
  it("marks the one login of the tagged collection", async () => {
    const marks: string[] = [];
    expect(await resolvePick(signal, deps({}, marks))).toBe("i1");
    expect(marks).toEqual(["i1"]);
  });
  it("still marks a one-login collection while locked (E1)", async () => {
    const marks: string[] = [];
    const matchingIds = jest.fn();
    await resolvePick(signal, deps({ status: async () => AuthenticationStatus.Locked, matchingIds }, marks));
    expect(marks).toEqual(["i1"]);
    expect(matchingIds).not.toHaveBeenCalled();
  });
  it("does nothing signed out (E1)", async () => {
    const marks: string[] = [];
    await resolvePick(signal, deps({ status: async () => AuthenticationStatus.LoggedOut }, marks));
    expect(marks).toEqual([]);
  });
  it("does nothing with no active account", async () => {
    expect(await resolvePick(signal, deps({ activeUserId: async () => null }))).toBeNull();
  });
  it("does nothing when the collection is not in the vault (E3, E15)", async () => {
    expect(await resolvePick({ ...signal, accountUuid: "cccccccc-0003-4000-8000-000000000003" }, deps())).toBeNull();
  });
  it("does nothing when two collections carry the tag", async () => {
    const collections = async () => [
      { id: "col-a", externalId: accountTag(ACCOUNT) },
      { id: "col-b", externalId: accountTag(ACCOUNT) },
    ];
    expect(await resolvePick(signal, deps({ collections }))).toBeNull();
  });
  it("skips deleted items and other types", async () => {
    const ciphers = async () => ({
      d: { id: "d", type: 1, collectionIds: ["col-a"], deletedDate: "2026-11-01" },
      n: { id: "n", type: 2, collectionIds: ["col-a"] },
    });
    expect(await resolvePick(signal, deps({ ciphers }))).toBeNull();
  });
  it("prefers the URL match among several, unlocked (E2)", async () => {
    const ciphers = async () => ({
      p: { id: "p", type: 1, collectionIds: ["col-a"] },
      q: { id: "q", type: 1, collectionIds: ["col-a"] },
    });
    expect(await resolvePick(signal, deps({ ciphers, matchingIds: async () => ["q"] }))).toBe("q");
  });
  it("marks a picked item that will not fill on page load like any other: upstream's rule still decides (E11)", async () => {
    // A master-password re-prompt or "do not autofill on page load" is upstream's to honour at fill time; the hook
    // reads neither and changes neither — it only marks.
    const marks: string[] = [];
    const ciphers = async () => ({ r: { id: "r", type: 1, collectionIds: ["col-a"], reprompt: 1 } });
    expect(await resolvePick(signal, deps({ ciphers }, marks))).toBe("r");
    expect(marks).toEqual(["r"]);
  });
  it("among several, locked, takes the most recently used without asking for URL matches (E1, E2)", async () => {
    const matchingIds = jest.fn();
    const ciphers = async () => ({
      p: { id: "p", type: 1, collectionIds: ["col-a"] },
      q: { id: "q", type: 1, collectionIds: ["col-a"] },
    });
    const status = async () => AuthenticationStatus.Locked;
    expect(await resolvePick(signal, deps({ ciphers, status, matchingIds, lastUsed: async () => ({ p: 5 }) }))).toBe("p");
    expect(matchingIds).not.toHaveBeenCalled();
  });
  it("does nothing for a collection that holds no login (E2)", async () => {
    const ciphers = async () => ({ x: { id: "x", type: 1, collectionIds: ["col-x"] } });
    expect(await resolvePick(signal, deps({ ciphers }))).toBeNull();
  });
  it("acts for no one when the active account changes mid-resolve (E13)", async () => {
    const marks: string[] = [];
    let calls = 0;
    const activeUserId = async () => (calls++ === 0 ? USER : ("user-2" as UserId));
    expect(await resolvePick(signal, deps({ activeUserId }, marks))).toBeNull();
    expect(marks).toEqual([]);
  });
});

describe("ProtectPickBackground — the listener", () => {
  function fakeWebRequest() {
    const listeners: ((d: RedirectDetails) => void)[] = [];
    const filters: unknown[] = [];
    return {
      listeners,
      filters,
      onBeforeRedirect: {
        addListener: (cb: (d: RedirectDetails) => void, filter: unknown) => {
          listeners.push(cb);
          filters.push(filter);
        },
      },
    };
  }
  it("registers on Protect's host, main frame only", () => {
    const wr = fakeWebRequest();
    ProtectPickBackground.listen(wr, PROTECT, Date.now, inert);
    expect(wr.filters).toEqual([{ urls: ["https://protect.kount.com.au/tiles/*"], types: ["main_frame"] }]);
  });
  it("holds a launch heard before attach, then acts on it (E9)", async () => {
    const wr = fakeWebRequest();
    const hook = ProtectPickBackground.listen(wr, PROTECT, Date.now, inert);
    wr.listeners[0](redirect());
    const marks: string[] = [];
    hook.attach(deps({}, marks));
    await hook.idle();
    expect(marks).toEqual(["i1"]);
  });
  it("drops a held launch older than 30 seconds", async () => {
    const wr = fakeWebRequest();
    let t = 0;
    const hook = ProtectPickBackground.listen(wr, PROTECT, () => t, inert);
    wr.listeners[0](redirect());
    t = 30001;
    const marks: string[] = [];
    hook.attach(deps({}, marks));
    await hook.idle();
    expect(marks).toEqual([]);
  });
  it("holds at most 20 launches before attach, the newest", async () => {
    const wr = fakeWebRequest();
    const hook = ProtectPickBackground.listen(wr, PROTECT, Date.now, inert);
    for (let i = 0; i < 25; i++) wr.listeners[0](redirect());
    const marks: string[] = [];
    hook.attach(deps({}, marks));
    await hook.idle();
    expect(marks).toHaveLength(20);
  });
  it("marks two picks in the order heard (E24: the later pick is the later write)", async () => {
    const wr = fakeWebRequest();
    const hook = ProtectPickBackground.listen(wr, PROTECT, Date.now, inert);
    const marks: string[] = [];
    hook.attach(deps({}, marks));
    wr.listeners[0](redirect());
    wr.listeners[0](redirect({ url: launch("a=bbbbbbbb-0002-4000-8000-000000000002") }));
    await hook.idle();
    expect(marks).toEqual(["i1", "i2"]);
  });
  it("ignores a refused launch and a sign-in bounce (E14)", async () => {
    const wr = fakeWebRequest();
    const hook = ProtectPickBackground.listen(wr, PROTECT, Date.now, inert);
    const marks: string[] = [];
    hook.attach(deps({}, marks));
    wr.listeners[0](redirect({ redirectUrl: `${PROTECT}/auth/login` }));
    wr.listeners[0](redirect({ statusCode: 400 }));
    wr.listeners[0](redirect({ statusCode: 404 }));
    await hook.idle();
    expect(marks).toEqual([]);
  });
  it("sign in, then continue: the bounce changes nothing, the launch after the sign-in marks once (E7)", async () => {
    const wr = fakeWebRequest();
    const hook = ProtectPickBackground.listen(wr, PROTECT, Date.now, inert);
    const marks: string[] = [];
    hook.attach(deps({}, marks));
    // The idle click: Protect's own sign-in start, carrying the launch's query.
    wr.listeners[0](redirect({ redirectUrl: `${PROTECT}/auth/login?tile=${TILE}&t=tok&a=${ACCOUNT}` }));
    await hook.idle();
    expect(marks).toEqual([]);
    // Kount ID's callback sends the browser on to the NEW session's launch link (no signal), which answers the vendor.
    wr.listeners[0](redirect({ url: `${PROTECT}/auth/callback?code=c`, redirectUrl: launch(`t=new&a=${ACCOUNT}`) }));
    wr.listeners[0](redirect({ url: launch(`t=new&a=${ACCOUNT}`) }));
    await hook.idle();
    expect(marks).toEqual(["i1"]);
  });
  it("a mark that throws is dropped quietly and the next launch still marks", async () => {
    const wr = fakeWebRequest();
    const hook = ProtectPickBackground.listen(wr, PROTECT, Date.now, inert);
    const marks: string[] = [];
    let first = true;
    const mark = async (id: string) => {
      if (first) {
        first = false;
        throw new Error("storage busy");
      }
      marks.push(id);
    };
    hook.attach(deps({ mark }));
    wr.listeners[0](redirect());
    wr.listeners[0](redirect());
    await hook.idle();
    expect(marks).toEqual(["i1"]);
  });
  it("registers nothing when the browser has no webRequest or the origin does not parse", () => {
    expect(() => ProtectPickBackground.listen(undefined, PROTECT)).not.toThrow();
    const wr = fakeWebRequest();
    ProtectPickBackground.listen(wr, "not an origin");
    expect(wr.filters).toEqual([]);
  });
});

// Critical Constraint 7 (T1.3) and the extension-fill plan's Critical Constraint 4, held on the source: the hook imports
// only what reads, opens no connection, keeps nothing on disk (its launch records go to the session store of
// launch-records.ts, held by the cases above), logs nothing, and its one mutating service call is updateLastLaunchedDate.
describe("the hook's source", () => {
  // The RAW source is scanned (no comment stripping, which could hide code after a "//" inside a string): the file's own
  // comments are written so that none of the patterns below occurs in them.
  const code = readFileSync(join(__dirname, "protect-pick.background.ts"), "utf8");
  it("imports rxjs, three read-only common modules and the three Kount files beside it, nothing else, in any form", () => {
    const modules = [...code.matchAll(/\bfrom\s*"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(modules).toEqual([
      "./kount-environment",
      "./launch-fill",
      "./launch-records",
      "@bitwarden/common/auth/enums/authentication-status",
      "@bitwarden/common/types/guid",
      "@bitwarden/common/vault/enums",
      "rxjs",
    ]);
    // Every import or export statement names its module with `from`: no bare `import "x"`, no `export * from`.
    expect(code.match(/^\s*(import|export)\b[^\n]*"[^"]+"/gm)?.every((l) => /\bfrom\s*"/.test(l)) ?? true).toBe(true);
    expect(code).not.toMatch(/\bimport\s*\(|\brequire\s*\(|^\s*export\s*\*/m);
  });
  it.each([
    ["a connection", /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|connectNative|sendNativeMessage)\b/],
    ["a message to another context", /\b(sendMessage|postMessage|runtime\.connect)\b/],
    ["a logger or the console", /\b(console|logService|LogService)\b|\.(log|info|warn|error|debug)\(/],
    ["state of its own", /\b(localStorage|sessionStorage|indexedDB|storage\.|setItem|stateProvider)\b/],
    ["a fill", /\b(doAutoFill|autofillService|fillCipher|collectPageDetails)\b/],
    ["a browser API of its own (the caller hands it webRequest)", /\b(chrome|browser|BrowserApi)\s*\./],
  ])("holds no %s", (_what, pattern) => {
    expect(code).not.toMatch(pattern);
  });
  it("calls two service methods, and the one that writes is updateLastLaunchedDate", () => {
    // Any `<x>Service.<method>(` call; the observables (`activeAccount$`, `authStatusFor$(…)`, `authStatuses$`,
    // `encryptedCollections$(…)`, `ciphers$(…)`, `localData$(…)`, `getEnvironment$(…)`) are reads and end in `$`,
    // which `\w` does not match. The matcher is asked twice: for every login, and for the individual vault's.
    const calls = [...code.matchAll(/Service\.(\w+)\(/g)].map((m) => m[1]).sort();
    expect(calls).toEqual(["getAllDecryptedForUrl", "getAllDecryptedForUrl", "updateLastLaunchedDate"]);
    const observed = [...code.matchAll(/Service\.(\w+\$)/g)].map((m) => m[1]).sort();
    expect(observed).toEqual([
      "activeAccount$",
      "authStatusFor$",
      "authStatuses$",
      "ciphers$",
      "encryptedCollections$",
      "getEnvironment$",
      "localData$",
    ]);
  });
  it("hands the session store and the equivalent domains to the launch records, and uses neither itself", () => {
    expect([...code.matchAll(/\bmemoryStorageService\b/g)]).toHaveLength(2);
    expect(code).toContain("launchRecords.bind(s.memoryStorageService, siteRule(s.domainSettingsService));");
    expect(code).not.toMatch(/memoryStorageService\.|domainSettingsService\./);
  });
});

/** A session memory that keeps JSON copies and records every write and removal. */
function memory() {
  const slots = new Map<string, string>();
  const saves: unknown[] = [];
  const removes: string[] = [];
  const m: SessionMemory = {
    get: async <T>(key: string) => (slots.has(key) ? JSON.parse(slots.get(key)!) : undefined) as T,
    save: async <T>(key: string, value: T) => {
      saves.push(JSON.parse(JSON.stringify(value)));
      slots.set(key, JSON.stringify(value));
    },
    remove: async (key: string) => {
      removes.push(key);
      slots.delete(key);
    },
  };
  return { m, saves, removes, slots };
}

/**
 * The hook and the launch records together, on one injected clock: `click` is a tile launch heard now, `select` asks the
 * store what a page-load fill on `page` would take now (patch 0012's call), and `status` drives the account statuses.
 */
function harness(over: Partial<PickDeps> = {}) {
  const clock = { t: 1_700_000_000_000 };
  const start = clock.t;
  const mem = memory();
  const store = new LaunchRecords();
  store.bind(mem.m, siteRule({ getUrlEquivalentDomains: () => of(new Set<string>()) }));
  // One status stream per background: a restart ends the old background's, as the old worker's end would.
  let statuses = new Subject<Record<string, AuthenticationStatus>>();
  const state: { active: UserId | null; status: Record<string, AuthenticationStatus> } = {
    active: USER,
    status: { [USER]: AuthenticationStatus.Unlocked },
  };
  // The active account as upstream's account service gives it: one stream, kept across a restart.
  const actives = new BehaviorSubject<UserId | null>(state.active);
  const marks: string[] = [];
  const listeners: ((d: RedirectDetails) => void)[] = [];
  const wr = { onBeforeRedirect: { addListener: (cb: (d: RedirectDetails) => void) => listeners.push(cb) } };
  const depsNow = () =>
    deps(
      {
        activeUserId: async () => state.active,
        status: async (u) => state.status[u] ?? AuthenticationStatus.LoggedOut,
        records: store,
        statuses,
        active: actives,
        ...over,
      },
      marks,
    );
  // The hook's scheduler on the same clock: what it asks for runs when `at` moves the clock to or past its time. Each
  // entry keeps exactly what the hook handed over: a number, the delay and the handler.
  const timers: { due: number; id: number; run: (id: number) => void }[] = [];
  const later = (id: number, ms: number, run: (id: number) => void): void => {
    timers.push({ due: clock.t + ms, id, run });
  };
  let hook = ProtectPickBackground.listen(wr, PROTECT, () => clock.t, later);
  const h = {
    clock,
    mem,
    store,
    marks,
    state,
    /** Seconds since the harness started; runs every scheduled task now due, in the order due. */
    at: (seconds: number) => {
      clock.t = start + seconds * 1000;
      for (const timer of [...timers].sort((x, y) => x.due - y.due)) {
        if (timer.due > clock.t) break;
        timers.splice(timers.indexOf(timer), 1);
        timer.run(timer.id);
      }
      return clock.t;
    },
    /** What the hook has scheduled and not yet run. */
    timers,
    /** How many launches the current background holds in memory with their full addresses. */
    held: () => hook.held(),
    /** The person switches the active account (upstream's account switcher). */
    switchTo: (userId: UserId) => {
      state.active = userId;
      actives.next(userId);
    },
    attach: () => {
      hook.attach(depsNow());
      statuses.next({ ...state.status });
    },
    click: (query: string, target = "https://app.example.com/sign-in") =>
      listeners[listeners.length - 1](redirect({ url: launch(query), redirectUrl: target })),
    status: (userId: UserId, s: AuthenticationStatus) => {
      state.status[userId] = s;
      statuses.next({ ...state.status });
    },
    /** A new background: the hook starts again on the same session memory; what waited in memory is gone. */
    restart: () => {
      statuses.complete();
      statuses = new Subject<Record<string, AuthenticationStatus>>();
      hook = ProtectPickBackground.listen(wr, PROTECT, () => clock.t, later);
    },
    idle: async () => {
      await hook.idle();
      await store.read();
    },
    select: async (page = "https://app.example.com/", logins = ["i1", "o1", "o2"]) =>
      (
        await store.select(
          page,
          state.active ?? "",
          clock.t,
          logins.map((id) => ({ id, type: CipherType.Login, login: {} })),
          true,
        )
      )?.id ?? null,
    records: async (): Promise<LaunchRecord[]> => store.read(),
  };
  return h;
}
const SHARED = `t=tok&a=${ACCOUNT}`;
const OWN = "t=tok";
const USER2 = "user-2" as UserId;

describe("resolveLaunch — an own login (Decision 4)", () => {
  const own: PickSignal = { accountUuid: null, target: "https://app.example.com/sign-in" };
  it("row 4: one own login: it is marked", async () => {
    const marks: string[] = [];
    expect(await resolveLaunch(own, deps({}, marks))).toEqual({ userId: USER, loginId: "o1" });
    expect(marks).toEqual(["o1"]);
  });
  it("row 5: two own logins: the most recently used", async () => {
    const marks: string[] = [];
    const d = deps({ ownMatchingIds: async () => ["o1", "o2"], lastUsed: async () => ({ o1: 1, o2: 9 }) }, marks);
    expect(await resolveLaunch(own, d)).toEqual({ userId: USER, loginId: "o2" });
    expect(marks).toEqual(["o2"]);
  });
  it("row 6: no own login, a shared login for the site held: nothing marked, resolved to no login", async () => {
    const marks: string[] = [];
    expect(await resolveLaunch(own, deps({ ownMatchingIds: async () => [] }, marks))).toEqual({ userId: USER, loginId: null });
    expect(marks).toEqual([]);
  });
  it("row 7 (Decision 3, point 2): a uuid a the vault cannot resolve never falls back to an own login", async () => {
    const marks: string[] = [];
    const ownMatchingIds = jest.fn(async () => ["o1"]);
    const unknown = { accountUuid: "cccccccc-0003-4000-8000-000000000003", target: own.target };
    expect(await resolveLaunch(unknown, deps({ ownMatchingIds }, marks))).toEqual({ userId: USER, loginId: null });
    expect(ownMatchingIds).not.toHaveBeenCalled();
    expect(marks).toEqual([]);
  });
  it("row 7: a uuid a whose collection holds no login never falls back to an own login", async () => {
    const ownMatchingIds = jest.fn(async () => ["o1"]);
    const ciphers = async () => ({ o1: { id: "o1", type: 1, collectionIds: [] as string[] } });
    expect(await resolveLaunch({ accountUuid: ACCOUNT, target: own.target }, deps({ ownMatchingIds, ciphers }))).toEqual({
      userId: USER,
      loginId: null,
    });
    expect(ownMatchingIds).not.toHaveBeenCalled();
  });
  it("row 11: the vault locked: the launch waits for this account's unlock, nothing matched or marked", async () => {
    const ownMatchingIds = jest.fn(async () => ["o1"]);
    const d = deps({ status: async () => AuthenticationStatus.Locked, ownMatchingIds });
    expect(await resolveLaunch(own, d)).toEqual({ waitFor: USER });
    expect(ownMatchingIds).not.toHaveBeenCalled();
  });
  it("row 13: signed out, or no active account: nothing", async () => {
    expect(await resolveLaunch(own, deps({ status: async () => AuthenticationStatus.LoggedOut }))).toBeNull();
    expect(await resolveLaunch(own, deps({ activeUserId: async () => null }))).toBeNull();
  });
  it("row 13: the account switched before the mark: nothing marked", async () => {
    const marks: string[] = [];
    let calls = 0;
    const activeUserId = async () => (calls++ === 0 ? USER : USER2);
    expect(await resolveLaunch(own, deps({ activeUserId }, marks))).toBeNull();
    expect(marks).toEqual([]);
  });
  it("row 31: an account on another server never supplies an own login", async () => {
    const marks: string[] = [];
    const ownMatchingIds = jest.fn(async () => ["o1"]);
    expect(await resolveLaunch(own, deps({ isKount: async () => false, ownMatchingIds }, marks))).toEqual({
      userId: USER,
      loginId: null,
    });
    expect(ownMatchingIds).not.toHaveBeenCalled();
    expect(marks).toEqual([]);
  });
  it("own logins come from the individual vault only: the bootstrap's matcher drops organisation logins", async () => {
    const asked: string[] = [];
    const services = {
      accountService: { activeAccount$: of({ id: USER }) },
      authService: { authStatusFor$: () => of(AuthenticationStatus.Unlocked), authStatuses$: of({}) },
      collectionService: { encryptedCollections$: () => of([]) },
      cipherService: {
        ciphers$: () => of({}),
        localData$: () => of({}),
        getAllDecryptedForUrl: async (url: string) => {
          asked.push(url);
          return [{ id: "org", organizationId: "org-1" }, { id: "mine", organizationId: null }, { id: "mine2" }];
        },
        updateLastLaunchedDate: async () => {},
      },
      environmentService: { getEnvironment$: () => of({} as any) },
      memoryStorageService: memory().m,
      domainSettingsService: { getUrlEquivalentDomains: () => of(new Set<string>()) },
    };
    const d = depsFrom(services as any);
    expect(await d.ownMatchingIds("https://app.example.com/a?b#c", USER)).toEqual(["mine", "mine2"]);
    expect(await d.matchingIds("https://app.example.com/a?b#c", USER)).toEqual(["org", "mine", "mine2"]);
    expect(asked).toEqual(["https://app.example.com/a?b#c", "https://app.example.com/a?b#c"]);
  });
});

describe("the hook and its launch records (Decision 10)", () => {
  it("row 4: an own-login launch fills its login on the opened site", async () => {
    const h = harness();
    h.attach();
    h.click(OWN);
    await h.idle();
    expect(h.marks).toEqual(["o1"]);
    expect(await h.select()).toBe("o1");
  });
  it("row 2: a shared pick fills the picked login", async () => {
    const h = harness();
    h.attach();
    h.click(SHARED);
    await h.idle();
    expect(await h.select()).toBe("i1");
  });
  it("row 6: no own login, a shared login held for the site: nothing filled", async () => {
    const h = harness({ ownMatchingIds: async () => [] });
    h.attach();
    h.click(OWN);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.records()).toEqual([{ heard: h.clock.t, host: "app.example.com", userId: USER, loginId: null }]);
    expect(await h.select()).toBeNull();
  });
  it("row 10: an own-login launch then a shared pick for the same site: the shared pick fills", async () => {
    const h = harness();
    h.attach();
    h.click(OWN);
    h.at(5);
    h.click(SHARED, "https://login.example.com/");
    await h.idle();
    expect(h.marks).toEqual(["o1", "i1"]);
    expect(await h.select()).toBe("i1");
  });
  it("row 10: a shared pick then an own-login launch for the same site: the own login fills", async () => {
    const h = harness();
    h.attach();
    h.click(SHARED);
    h.at(5);
    h.click(OWN);
    await h.idle();
    expect(await h.select()).toBe("o1");
  });
  it("row 11: locked, unlocked inside two minutes: resolved at the unlock, and fills", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.select()).toBeNull();
    h.at(60);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual(["o1"]);
    expect(await h.select()).toBe("o1");
  });
  it("row 12: unlocked after two minutes: the waiting launch is dropped, nothing marked or filled", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN);
    await h.idle();
    h.at(120);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.select()).toBeNull();
  });
  it("row 12: the background restarted while it waited: the record stays unresolved and fills nothing", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN);
    await h.idle();
    h.restart();
    h.attach();
    h.at(30);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.records()).toEqual([{ heard: h.clock.t - 30000, host: "app.example.com" }]);
    expect(await h.select()).toBeNull();
  });
  it("row 12 (PR-MED-1202): locked throughout, the waiting launch lets go of its address at two minutes, unprompted", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN, "https://app.example.com/clients/c-4471/sign-in?sig=s1gn3d");
    await h.idle();
    expect(h.held()).toBe(1);
    h.at(119.999);
    expect(h.held()).toBe(1);
    h.at(120);
    expect(h.held()).toBe(0);
    expect(h.marks).toEqual([]);
    expect(await h.select()).toBeNull();
  });
  it("row 12 (PR-MED-1202): unlocked just inside two minutes, the waiting launch still resolves with its whole address", async () => {
    const target = "https://app.example.com/clients/c-4471/sign-in?sig=s1gn3d";
    const asked: string[] = [];
    const h = harness({
      ownMatchingIds: async (url) => {
        asked.push(url);
        return ["o1"];
      },
    });
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN, target);
    await h.idle();
    expect(asked).toEqual([]);
    h.at(119.9);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(asked).toEqual([target]);
    expect(h.marks).toEqual(["o1"]);
    expect(h.held()).toBe(0);
    expect(await h.select()).toBe("o1");
  });
  it("row 38 (PR-MED-1202): a launch held with no background attached lets go of its address at two minutes", async () => {
    const h = harness();
    h.click(OWN);
    expect(h.held()).toBe(1);
    h.at(120);
    expect(h.held()).toBe(0);
    h.attach();
    await h.idle();
    expect(await h.records()).toEqual([]);
  });
  it("PR-REG-1302: what the hook schedules is a number and its one handler — no launch, no address", async () => {
    const target = "https://app.example.com/clients/c-4471/sign-in?sig=s1gn3d";
    const h = harness();
    h.attach();
    h.click(OWN, target);
    h.click(SHARED, target);
    h.status(USER, AuthenticationStatus.Locked);
    h.click(OWN, target);
    await h.idle();
    expect(h.timers.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(new Set(h.timers.map((t) => t.run)).size).toBe(1);
    expect(h.timers.every((t) => t.due === h.clock.t + 120000)).toBe(true);
    expect(JSON.stringify(h.timers.map(({ due, id }) => ({ due, id })))).not.toContain("s1gn3d");
  });
  it("PR-REG-1302: a launch resolved at once is let go at once, before its deadline runs", async () => {
    const h = harness();
    h.attach();
    h.click(OWN, "https://app.example.com/clients/c-4471/sign-in?sig=s1gn3d");
    await h.idle();
    expect(h.marks).toEqual(["o1"]);
    expect(h.timers).toHaveLength(1);
    expect(h.held()).toBe(0);
  });
  it("PR-REG-1302: the bound holds — 25 locked launches keep 20 addresses, and a logout lets every one go", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.state.status[USER2] = AuthenticationStatus.Unlocked;
    h.attach();
    for (let i = 0; i < 25; i++) {
      h.at(i);
      h.click(OWN, `https://app.example.com/clients/c-${i}/sign-in`);
    }
    await h.idle();
    expect(h.held()).toBe(20);
    h.status(USER2, AuthenticationStatus.LoggedOut);
    await h.idle();
    expect(h.held()).toBe(0);
    h.at(200);
    expect(h.held()).toBe(0);
    expect(h.marks).toEqual([]);
  });
  it("row 13: signed out: nothing marked; the record stays unresolved and fills nothing", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.LoggedOut;
    h.attach();
    h.click(SHARED);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.select()).toBeNull();
  });
  it("row 26: a shared pick, then a launch for the site that resolves to no login: nothing filled", async () => {
    const h = harness({ ownMatchingIds: async () => [] });
    h.attach();
    h.click(SHARED);
    h.at(5);
    h.click(OWN);
    await h.idle();
    expect(await h.select()).toBeNull();
  });
  it("row 26: a shared pick, then an unresolvable pick for the site: nothing filled", async () => {
    const h = harness();
    h.attach();
    h.click(SHARED);
    h.at(5);
    h.click("t=tok&a=cccccccc-0003-4000-8000-000000000003");
    await h.idle();
    expect(h.marks).toEqual(["i1"]);
    expect(await h.select()).toBeNull();
  });
  it("row 26: a shared pick, then an own-login launch still waiting for the unlock: nothing filled", async () => {
    const h = harness();
    h.attach();
    h.click(SHARED);
    await h.idle();
    h.status(USER, AuthenticationStatus.Locked);
    h.at(5);
    h.click(OWN);
    await h.idle();
    expect(await h.select()).toBeNull();
  });
  it("row 28: resolved at an unlock 110 seconds after the click: fills at 119 seconds, not at 120", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN);
    await h.idle();
    h.at(110);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    h.at(119);
    expect(await h.select()).toBe("o1");
    h.at(120);
    expect(await h.select()).toBeNull();
  });
  it("row 29: the background restarted between the launch and the page: the record survives and fills", async () => {
    const h = harness();
    h.attach();
    h.click(OWN);
    await h.idle();
    h.restart();
    h.attach();
    h.at(90);
    expect(await h.select()).toBe("o1");
  });
  it("row 31: an account switch while a launch waits: no own login marked or filled", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.state.status[USER2] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN);
    await h.idle();
    h.switchTo(USER2);
    h.at(10);
    h.status(USER2, AuthenticationStatus.Unlocked);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.select()).toBeNull();
    h.switchTo(USER);
    expect(await h.select()).toBeNull();
  });
  it("row 31 (PR-MED-1303): switched away and back before the unlock, then unlocked: nothing marked or filled", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.state.status[USER2] = AuthenticationStatus.Unlocked;
    h.attach();
    h.click(OWN);
    const heard = h.clock.t;
    await h.idle();
    expect(h.held()).toBe(1);
    h.switchTo(USER2);
    expect(h.held()).toBe(0);
    h.at(10);
    h.switchTo(USER);
    h.at(20);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual([]);
    // Unresolved, so it still stands in front of any earlier pick for its site (Decision 10, point 3).
    expect(await h.records()).toEqual([{ heard, host: "app.example.com" }]);
    expect(await h.select()).toBeNull();
  });
  it("row 31 (PR-MED-1303): a switch while the launch is being resolved: it does not wait, and fills nothing", async () => {
    let switchNow = true;
    const h = harness({
      status: async (u) => {
        if (switchNow) {
          switchNow = false;
          h.switchTo(USER2);
        }
        return u === USER ? AuthenticationStatus.Locked : AuthenticationStatus.Unlocked;
      },
    });
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN);
    await h.idle();
    expect(h.held()).toBe(0);
    h.switchTo(USER);
    h.at(10);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.select()).toBeNull();
  });
  it("row 31's control (PR-MED-1303): a resolved launch survives a switch away and back, and fills", async () => {
    const h = harness();
    h.state.status[USER2] = AuthenticationStatus.Unlocked;
    h.attach();
    h.click(OWN);
    await h.idle();
    h.switchTo(USER2);
    h.at(10);
    h.switchTo(USER);
    expect(h.marks).toEqual(["o1"]);
    expect(await h.select()).toBe("o1");
  });
  it("PR-REG-1401: each change of active account moves the store's revision, which patch 0012's last check reads", async () => {
    const h = harness();
    h.state.status[USER2] = AuthenticationStatus.Unlocked;
    h.attach();
    const before = h.store.revision;
    h.switchTo(USER);
    expect(h.store.revision).toBe(before);
    h.switchTo(USER2);
    expect(h.store.revision).toBe(before + 1);
    h.switchTo(USER);
    expect(h.store.revision).toBe(before + 2);
  });
  it("row 32: the record keeps only the host and the ids; the matcher is given the whole address; nothing else is written", async () => {
    const target = "https://app.example.com/clients/c-4471/sign-in?client=c-4471&sig=s1gn3d#step-2";
    const asked: string[] = [];
    const h = harness({
      ownMatchingIds: async (url) => {
        asked.push(url);
        return ["o1"];
      },
    });
    h.attach();
    h.click(OWN, target);
    await h.idle();
    expect(asked).toEqual([target]);
    expect(h.mem.saves).toEqual([
      [{ heard: h.clock.t, host: "app.example.com" }],
      [{ heard: h.clock.t, host: "app.example.com", userId: USER, loginId: "o1" }],
    ]);
    expect([...h.mem.slots.keys()]).toEqual([LAUNCH_RECORDS_KEY]);
    const kept = JSON.stringify(h.mem.saves);
    for (const part of ["clients", "c-4471", "sign-in", "client=", "s1gn3d", "step-2", "tok", TILE, ACCOUNT]) {
      expect(kept).not.toContain(part);
    }
  });
  it("row 32: the number kept is bounded", async () => {
    const h = harness();
    h.attach();
    for (let i = 0; i < 70; i++) {
      h.at(i / 10);
      h.click(SHARED);
    }
    await h.idle();
    expect((await h.records()).length).toBeLessThanOrEqual(50);
    expect(await h.select()).toBe("i1");
  });
  it("row 33: a pick under one account, a switch, a plain visit under another holding the same login: nothing filled", async () => {
    const h = harness();
    h.state.status[USER2] = AuthenticationStatus.Unlocked;
    h.attach();
    h.click(SHARED);
    await h.idle();
    h.state.active = USER2;
    expect(await h.select()).toBeNull();
  });
  it("row 35: a pick, the vault locked, an own-login launch, a restart before the unlock: nothing filled", async () => {
    const h = harness();
    h.attach();
    h.click(SHARED);
    await h.idle();
    h.status(USER, AuthenticationStatus.Locked);
    h.at(5);
    h.click(OWN);
    await h.idle();
    h.restart();
    h.attach();
    h.at(20);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(await h.select()).toBeNull();
  });
  it("row 36: a launch resolved at an unlock after a newer pick for the site: the newer pick fills", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.attach();
    h.click(OWN);
    h.at(10);
    // A one-login shared collection is marked while locked (E1).
    h.click(SHARED);
    await h.idle();
    h.at(20);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual(["i1", "o1"]);
    expect(await h.select()).toBe("i1");
  });
  it("row 38: a launch heard before the background started gets its record at the attach, with its heard time", async () => {
    const h = harness();
    h.click(OWN);
    const heard = h.clock.t;
    h.at(4);
    h.attach();
    await h.idle();
    expect(await h.records()).toEqual([{ heard, host: "app.example.com", userId: USER, loginId: "o1" }]);
  });
  it("row 38: held longer than 30 seconds before the attach: its record is written, unresolved, and fills nothing", async () => {
    const h = harness();
    h.click(SHARED);
    const heard = h.clock.t;
    h.at(31);
    h.attach();
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.records()).toEqual([{ heard, host: "app.example.com" }]);
    expect(await h.select()).toBeNull();
  });
  it("row 39: any logout clears every record and waiting launch; a fresh tile click fills", async () => {
    const h = harness();
    h.state.status[USER2] = AuthenticationStatus.Unlocked;
    h.attach();
    h.click(SHARED);
    await h.idle();
    h.state.active = USER2;
    h.at(5);
    h.click(OWN);
    await h.idle();
    h.state.active = USER;
    h.status(USER2, AuthenticationStatus.LoggedOut);
    await h.idle();
    expect(h.mem.removes).toEqual([LAUNCH_RECORDS_KEY]);
    expect(await h.select()).toBeNull();
    h.at(10);
    h.click(SHARED);
    await h.idle();
    expect(await h.select()).toBe("i1");
  });
  it("row 39: a launch waiting for an unlock is dropped at any logout", async () => {
    const h = harness();
    h.state.status[USER] = AuthenticationStatus.Locked;
    h.state.status[USER2] = AuthenticationStatus.Unlocked;
    h.attach();
    h.click(OWN);
    await h.idle();
    h.status(USER2, AuthenticationStatus.LoggedOut);
    h.at(10);
    h.status(USER, AuthenticationStatus.Unlocked);
    await h.idle();
    expect(h.marks).toEqual([]);
    expect(await h.select()).toBeNull();
  });
  it("a record write that fails is dropped quietly and the launch is still resolved", async () => {
    const records: LaunchRecordWriter = {
      heard: async () => {
        throw new Error("session store busy");
      },
      resolved: jest.fn(async () => {}),
      clear: async () => {},
      accountChanged: (): void => undefined,
    };
    const marks: string[] = [];
    const hook = ProtectPickBackground.listen(undefined, PROTECT, Date.now, inert);
    hook.attach(deps({ records }, marks));
    hook.heard(redirect());
    await hook.idle();
    expect(marks).toEqual(["i1"]);
    expect(records.resolved).not.toHaveBeenCalled();
  });
});

// E23 and E17, held on upstream's own method: patch 0008 makes a launch clear the per-URL sorted login list, so a pick made
// within its 3-second cache is the one the next fill reads. A rebase that moves or rewrites the method fails here.
describe("0008 — a launch clears the sorted-login cache (E23)", () => {
  const service = readFileSync(join(__dirname, "../../../../libs/common/src/vault/services/cipher.service.ts"), "utf8");
  const start = service.indexOf("async updateLastLaunchedDate(");
  const body = start < 0 ? "" : service.slice(start, service.indexOf("\n  }\n", start));
  it("writes both stamps, then clears the sorted ciphers", () => {
    expect(start).toBeGreaterThan(0);
    const write = body.indexOf("{ lastLaunched: currentTime, lastUsedDate: currentTime }");
    const clear = body.indexOf("this.clearSortedCiphers();");
    expect(write).toBeGreaterThan(0);
    expect(clear).toBeGreaterThan(write);
  });
});
