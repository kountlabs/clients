// The launch-only fill's spec (the extension-fill plan, T2.2 and T2.3; Design Decisions 1, 5 and 10; the must-handle
// list's rows 1, 3, 15–21, 25–28, 33, 34, 36, 37 and 40). The pure rules with an injected clock, the session store, and
// upstream's own orchestrator run with patch 0012 applied. Run by upstream's jest inside build.sh's container, never on
// the host:
//   bash apps/kount-extension/build/build.sh --test
// Every address is a reserved example domain or Kount ID's own origin; no person, practice or login is named.
import { readFileSync } from "fs";
import { join } from "path";

import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, defer, filter, map, of, Subject } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AutofillSettingsServiceAbstraction } from "@bitwarden/common/autofill/services/autofill-settings.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherRepromptType } from "@bitwarden/common/vault/enums/cipher-reprompt-type";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { AutofillOutcome } from "../autofill/enums/autofill-outcome.enum";
import { DefaultAutofillOrchestrator } from "../autofill/orchestration/default-orchestrator";
import {
  AutomatedLoginStepReady,
  AutofillLifecycleService,
  PageTransitionResolved,
} from "../autofill/services/abstractions/autofill-lifecycle.service";
import { AutofillService, PageDetail } from "../autofill/services/abstractions/autofill.service";
import { CipherUse, FillCipherPolicy } from "../autofill/services/abstractions/fill-cipher-policy";
import { DefaultFillCipherPolicy } from "../autofill/services/default-fill-cipher-policy";
import {
  createAutofillFieldMock,
  createAutofillPageDetailsMock,
  createChromeTabMock,
  createPageDetailMock,
} from "../autofill/spec/autofill-mocks";
import { flushPromises } from "../autofill/spec/testing-utils";
import { BrowserApi } from "../platform/browser/browser-api";

import { KOUNT_ID_ORIGIN } from "./build-constants";
import {
  asRecord,
  GuardPage,
  hostOf,
  isLive,
  kountIdWithholds,
  LAUNCH_FILL_WINDOW_MS,
  LAUNCH_RECORDS_MAX,
  LaunchFill,
  LaunchRecord,
  PageLogin,
  PageSite,
  selectLaunchFill,
  withHeard,
  withResolved,
} from "./launch-fill";
import { LAUNCH_RECORDS_KEY, LaunchRecords, launchRecords, SessionMemory, siteRule } from "./launch-records";

const A = "user-a";
const B = "user-b";
const T0 = 1_700_000_000_000;

/** A page on example.com (its equivalent domains given), as the rule reads it, by a last-two-labels base domain. */
function site(...equivalents: string[]): PageSite {
  return {
    domains: new Set(["example.com", ...equivalents]),
    domainOf: (host) => host.split(".").slice(-2).join("."),
  };
}
const rec = (heard: number, host: string, userId?: string, loginId?: string | null): LaunchRecord =>
  userId === undefined ? { heard, host } : { heard, host, userId, loginId };
const login = (id: string, fillsOnPageLoad = true): PageLogin => ({ id, fillsOnPageLoad });
const pick = (records: LaunchRecord[], now: number, logins: PageLogin[], page = site(), activeUserId = A) =>
  selectLaunchFill({ records, now, activeUserId, page, logins });

describe("hostOf and isLive — what a record keeps, and for how long", () => {
  it("keeps the host of an http(s) address only, lower case, with no port, path, query or fragment", () => {
    expect(hostOf("https://App.Example.com:8443/c/9?client=c-1&sig=s#step")).toBe("app.example.com");
    expect(hostOf("http://example.net/")).toBe("example.net");
    expect(hostOf("ftp://example.com/")).toBeNull();
    expect(hostOf("::")).toBeNull();
  });
  it("is live up to, and not at, two minutes from the heard time (row 28's edge)", () => {
    expect(LAUNCH_FILL_WINDOW_MS).toBe(120000);
    expect(isLive(rec(T0, "app.example.com"), T0 + 119_999)).toBe(true);
    expect(isLive(rec(T0, "app.example.com"), T0 + 120_000)).toBe(false);
  });
});

describe("asRecord — anything else read back is dropped", () => {
  it.each([
    ["an unresolved record", { heard: 1, host: "app.example.com" }, { heard: 1, host: "app.example.com" }],
    ["a resolved record", { heard: 1, host: "h", userId: A, loginId: "l" }, { heard: 1, host: "h", userId: A, loginId: "l" }],
    ["a record resolved to no login", { heard: 1, host: "h", userId: A, loginId: null }, { heard: 1, host: "h", userId: A, loginId: null }],
  ])("keeps %s", (_n, value, out) => expect(asRecord(value)).toEqual(out));
  it.each([
    ["a fifth field (a path)", { heard: 1, host: "h", path: "/c/9" }],
    ["a login with no account", { heard: 1, host: "h", loginId: "l" }],
    ["an account with no login answer", { heard: 1, host: "h", userId: A }],
    ["a heard time that is not a number", { heard: "1", host: "h" }],
    ["an empty host", { heard: 1, host: "" }],
    ["a string", "record"],
    ["null", null],
  ])("drops %s", (_n, value) => expect(asRecord(value)).toBeNull());
});

describe("withHeard and withResolved — written when heard, resolved once, never edited otherwise", () => {
  it("adds an unresolved record with its heard time and drops records past their two minutes", () => {
    const out = withHeard([rec(T0 - 200_000, "old.example.org"), rec(T0 - 1000, "app.example.com")], T0, "example.net", T0);
    expect(out.heard).toBe(T0);
    expect(out.records).toEqual([rec(T0 - 1000, "app.example.com"), rec(T0, "example.net")]);
  });
  it("makes a heard time that would tie the newest one unique, after it", () => {
    const out = withHeard([rec(T0, "app.example.com")], T0, "app.example.com", T0);
    expect(out.heard).toBe(T0 + 1);
  });
  it(`keeps at most ${LAUNCH_RECORDS_MAX} records, dropping only the oldest`, () => {
    let records: LaunchRecord[] = [];
    for (let i = 0; i < LAUNCH_RECORDS_MAX + 10; i++) {
      records = withHeard(records, T0 + i, "app.example.com", T0 + i).records;
    }
    expect(records).toHaveLength(LAUNCH_RECORDS_MAX);
    expect(records[0].heard).toBe(T0 + 10);
  });
  it("resolves only the unresolved record with that heard time, once", () => {
    const records = [rec(T0, "app.example.com"), rec(T0 + 1, "example.net")];
    const once = withResolved(records, T0, A, "l1");
    expect(once).toEqual([rec(T0, "app.example.com", A, "l1"), rec(T0 + 1, "example.net")]);
    expect(withResolved(once!, T0, B, "l2")).toBeNull();
    expect(withResolved(records, T0 + 5, A, "l1")).toBeNull();
  });
});

describe("selectLaunchFill — the newest record that counts decides (Decision 10, point 3)", () => {
  it("row 1: no record arms nothing", () => expect(pick([], T0, [login("l1")])).toBeNull());
  it("row 2: a resolved pick for the page's site arms its login", () => {
    expect(pick([rec(T0, "app.example.com", A, "l1")], T0 + 1000, [login("l1")])).toBe("l1");
  });
  it("row 3: a pick older than two minutes arms nothing, and nothing older stands in", () => {
    expect(pick([rec(T0, "app.example.com", A, "l1")], T0 + LAUNCH_FILL_WINDOW_MS, [login("l1")])).toBeNull();
  });
  it("row 28: a launch resolved late still runs out two minutes from its heard time", () => {
    const r = [rec(T0, "app.example.com", A, "l1")];
    expect(pick(r, T0 + 119_000, [login("l1")])).toBe("l1");
    expect(pick(r, T0 + 120_000, [login("l1")])).toBeNull();
  });
  it("row 26: a newer launch for the site that found no login fills nothing — not the earlier pick", () => {
    const r = [rec(T0, "app.example.com", A, "l1"), rec(T0 + 10, "app.example.com", A, null)];
    expect(pick(r, T0 + 20, [login("l1")])).toBeNull();
  });
  it("row 26: a newer launch for the site not yet resolved fills nothing — not the earlier pick", () => {
    const r = [rec(T0, "app.example.com", A, "l1"), rec(T0 + 10, "login.example.com")];
    expect(pick(r, T0 + 20, [login("l1")])).toBeNull();
  });
  it("row 27: a newer pick of a login set not to fill on page load fills nothing — not the earlier pick", () => {
    const r = [rec(T0, "app.example.com", A, "l1"), rec(T0 + 10, "app.example.com", A, "l2")];
    expect(pick(r, T0 + 20, [login("l1"), login("l2", false)])).toBeNull();
  });
  it("row 34: a newer pick whose login is not saved for this site fills nothing — not the earlier pick", () => {
    const r = [rec(T0, "app.example.com", A, "l1"), rec(T0 + 10, "app.example.com", A, "elsewhere")];
    expect(pick(r, T0 + 20, [login("l1")])).toBeNull();
  });
  it("row 36: records are ordered by heard time, not by when they were resolved", () => {
    // The later-heard pick wins even though the earlier launch was resolved after it.
    const r = [rec(T0 + 10, "app.example.com", A, "l2"), rec(T0, "app.example.com", A, "l1")];
    expect(pick(r, T0 + 20, [login("l1"), login("l2")])).toBe("l2");
  });
  it("row 33: another account's record arms nothing, even for a login the active account also holds", () => {
    expect(pick([rec(T0, "app.example.com", A, "l1")], T0 + 10, [login("l1")], site(), B)).toBeNull();
  });
  it("row 33: another account's newer record still withholds an older pick of the active one", () => {
    const r = [rec(T0, "app.example.com", B, "l1"), rec(T0 + 10, "app.example.com", A, "l1")];
    expect(pick(r, T0 + 20, [login("l1")], site(), B)).toBeNull();
  });
  it("row 37: a login saved for two addresses fills on the other one inside its two minutes", () => {
    // The tile opened example.net; a plain visit to example.com, where the same login is saved.
    const page: PageSite = { domains: new Set(["example.com"]), domainOf: site().domainOf };
    expect(pick([rec(T0, "example.net", A, "l1")], T0 + 10, [login("l1")], page)).toBe("l1");
  });
  it("counts a record by the page's equivalent domains", () => {
    expect(pick([rec(T0, "example.org", A, null)], T0 + 10, [login("l1")], site("example.org"))).toBeNull();
    expect(pick([rec(T0, "example.org", A, null), rec(T0 - 5, "app.example.com", A, "l1")], T0 + 10, [login("l1")])).toBe("l1");
  });
  it("a record for another site that found nothing does not withhold this one", () => {
    const r = [rec(T0, "app.example.com", A, "l1"), rec(T0 + 10, "example.org", A, null)];
    expect(pick(r, T0 + 20, [login("l1")])).toBe("l1");
  });
});

describe("kountIdWithholds — the PIN guard (Decision 5)", () => {
  const ID = "https://id.kount.com.au";
  const field = (type: string, autoCompleteType = "off", disabled = false) => ({ type, autoCompleteType, disabled });
  const frame = (url: string | null | undefined, ...fields: ReturnType<typeof field>[]): GuardPage => ({
    details: { url, fields },
  });
  it("row 15: withholds on Kount ID's PIN page", () => {
    expect(kountIdWithholds(ID, [frame(`${ID}/interaction/x/unlock`, field("password"))])).toBe(true);
  });
  it("row 16: withholds when the PIN page is one frame of another origin's page", () => {
    expect(kountIdWithholds(ID, [frame("https://app.example.com/", field("text")), frame(`${ID}/i/unlock`, field("password"))])).toBe(true);
  });
  it.each([
    ["the sign-in page", [field("email", "username"), field("password", "current-password")]],
    ["the password unlock page", [field("password", "current-password")]],
    ["a current-password token among others", [field("password", "section-x current-password webauthn")]],
    ["a disabled PIN field", [field("password", "off", true)]],
    ["no password field", [field("text")]],
  ])("row 17: does not withhold on %s", (_n, fields) => {
    expect(kountIdWithholds(ID, [frame(`${ID}/i/login`, ...fields)])).toBe(false);
  });
  it("row 18: withholds on a page mixing a current password and a PIN field", () => {
    expect(kountIdWithholds(ID, [frame(`${ID}/account`, field("password", "current-password"), field("password", "one-time-code"))])).toBe(true);
  });
  it.each([
    ["another origin", "https://app.example.com/pin"],
    ["Kount ID's host on another port", "https://id.kount.com.au:8443/i/unlock"],
    ["Kount ID's host over http", "http://id.kount.com.au/i/unlock"],
    ["a look-alike host", "https://id.kount.com.au.example.com/i/unlock"],
  ])("row 19: leaves a PIN-shaped field on %s to upstream", (_n, url) => {
    expect(kountIdWithholds(ID, [frame(url, field("password"))])).toBe(false);
  });
  it.each([["an address that does not parse", "::"], ["no address", undefined], ["about:blank", "about:blank"]])(
    "row 20: treats a frame with %s as not Kount ID's",
    (_n, url) => expect(kountIdWithholds(ID, [frame(url, field("password"))])).toBe(false),
  );
  it("withholds nothing when the origin it is given does not parse", () => {
    expect(kountIdWithholds("not an origin", [frame(`${ID}/i/unlock`, field("password"))])).toBe(false);
  });
  it("LaunchFill.withholds is the same rule", () => {
    expect(LaunchFill.withholds(ID, [frame(`${ID}/i/unlock`, field("password"))])).toBe(true);
  });
});

/** A session memory that keeps JSON copies and records every write. */
function memory() {
  const slots = new Map<string, string>();
  const saves: { key: string; value: unknown }[] = [];
  const removes: string[] = [];
  const m: SessionMemory = {
    get: async <T>(key: string) => (slots.has(key) ? JSON.parse(slots.get(key)!) : undefined) as T,
    save: async <T>(key: string, value: T) => {
      saves.push({ key, value: JSON.parse(JSON.stringify(value)) });
      slots.set(key, JSON.stringify(value));
    },
    remove: async (key: string) => {
      removes.push(key);
      slots.delete(key);
    },
  };
  return { m, slots, saves, removes };
}
const LOGIN = (id: string, over: Record<string, unknown> = {}) => ({ id, type: CipherType.Login, login: {}, ...over });

describe("LaunchRecords — the session store", () => {
  function bound(equivalents: string[] = []) {
    const mem = memory();
    const store = new LaunchRecords();
    store.bind(mem.m, siteRule({ getUrlEquivalentDomains: () => of(new Set(equivalents)) }));
    return { mem, store };
  }
  it("reads as empty, and selects nothing, before it is bound", async () => {
    const store = new LaunchRecords();
    expect(await store.read()).toEqual([]);
    expect(await store.heard(T0, "app.example.com", T0)).toBeNull();
    expect(await store.select("https://app.example.com/", A, T0, [LOGIN("l1")], true)).toBeUndefined();
  });
  it("keeps one list under one key, and only the four fields", async () => {
    const { mem, store } = bound();
    const key = await store.heard(T0, "app.example.com", T0);
    await store.resolved(key!, A, "l1");
    expect(mem.saves.map((s) => s.key)).toEqual([LAUNCH_RECORDS_KEY, LAUNCH_RECORDS_KEY]);
    expect(mem.saves[1].value).toEqual([{ heard: T0, host: "app.example.com", userId: A, loginId: "l1" }]);
  });
  it("selects the armed login by upstream's own site rule", async () => {
    const { store } = bound();
    const key = await store.heard(T0, "app.example.com", T0);
    await store.resolved(key!, A, "l1");
    const logins = [LOGIN("l0"), LOGIN("l1")];
    expect(await store.select("https://login.example.com/x", A, T0 + 10, logins, true)).toBe(logins[1]);
    expect(await store.select("https://example.org/", A, T0 + 10, [LOGIN("l0")], true)).toBeUndefined();
  });
  it("counts the page's equivalent domains", async () => {
    const { store } = bound(["example.net"]);
    await store.resolved((await store.heard(T0, "example.com", T0))!, A, "l1");
    await store.resolved((await store.heard(T0 + 5, "example.net", T0 + 5))!, A, null);
    expect(await store.select("https://example.com/", A, T0 + 10, [LOGIN("l1")], true)).toBeUndefined();
    const { store: plain } = bound();
    await plain.resolved((await plain.heard(T0, "example.com", T0))!, A, "l1");
    await plain.resolved((await plain.heard(T0 + 5, "example.net", T0 + 5))!, A, null);
    expect((await plain.select("https://example.com/", A, T0 + 10, [LOGIN("l1")], true))?.id).toBe("l1");
  });
  it.each([
    ["its own setting on", true, false, true],
    ["its own setting off", false, true, false],
    ["no setting of its own, the default on", null, true, true],
    ["no setting of its own, the default off", null, false, false],
  ])("reads a login's page-load rule as upstream does: %s", async (_n, own, fallback, fills) => {
    const { store } = bound();
    await store.resolved((await store.heard(T0, "app.example.com", T0))!, A, "l1");
    const got = await store.select("https://app.example.com/", A, T0 + 1, [LOGIN("l1", { login: { autofillOnPageLoad: own } })], fallback);
    expect(got?.id).toBe(fills ? "l1" : undefined);
  });
  it("selects only a login (no card or identity)", async () => {
    const { store } = bound();
    await store.resolved((await store.heard(T0, "app.example.com", T0))!, A, "l1");
    expect(await store.select("https://app.example.com/", A, T0 + 1, [{ id: "l1", type: CipherType.Card }], true)).toBeUndefined();
  });
  it("a clear removes every record, and a launch heard before it writes nothing after it", async () => {
    const { mem, store } = bound();
    const key = await store.heard(T0, "app.example.com", T0);
    await store.clear();
    await store.resolved(key!, A, "l1");
    expect(mem.removes).toEqual([LAUNCH_RECORDS_KEY]);
    expect(await store.read()).toEqual([]);
    expect(mem.saves).toHaveLength(1);
  });
  it("a select asked after a clear sees the clear", async () => {
    const { store } = bound();
    await store.resolved((await store.heard(T0, "app.example.com", T0))!, A, "l1");
    void store.clear();
    expect(await store.select("https://app.example.com/", A, T0 + 1, [LOGIN("l1")], true)).toBeUndefined();
  });
  it("reads a slot holding anything else as nothing", async () => {
    const { mem, store } = bound();
    await mem.m.save(LAUNCH_RECORDS_KEY, [{ heard: T0, host: "app.example.com", userId: A, loginId: "l1", url: "x" }, 7]);
    expect(await store.read()).toEqual([]);
    await mem.m.save(LAUNCH_RECORDS_KEY, "not a list");
    expect(await store.read()).toEqual([]);
  });
  it("row 29: survives a restart of the background — a new store on the same session memory selects the login", async () => {
    const { mem, store } = bound();
    await store.resolved((await store.heard(T0, "app.example.com", T0))!, A, "l1");
    const restarted = new LaunchRecords();
    restarted.bind(mem.m, siteRule({ getUrlEquivalentDomains: () => of(new Set<string>()) }));
    expect((await restarted.select("https://app.example.com/", A, T0 + 90_000, [LOGIN("l1")], true))?.id).toBe("l1");
  });
  // PR-REG-1401: the revision moves when a write, a completion or a clear is ASKED for, and at an account change.
  it("PR-REG-1401: the revision moves at once when a record is written, completed or cleared, or the account changes", async () => {
    const { store } = bound();
    const r0 = store.revision;
    const key = store.heard(T0, "app.example.com", T0);
    expect(store.revision).toBe(r0 + 1);
    const done = store.resolved((await key)!, A, "l1");
    expect(store.revision).toBe(r0 + 2);
    await done;
    store.accountChanged();
    expect(store.revision).toBe(r0 + 3);
    const cleared = store.clear();
    expect(store.revision).toBe(r0 + 4);
    await cleared;
    expect(store.revision).toBe(r0 + 4);
  });
  it("PR-REG-1401: decide returns the login, the arming record's heard time and the revision before its read", async () => {
    const { store } = bound();
    await store.resolved((await store.heard(T0, "app.example.com", T0))!, A, "l1");
    const revision = store.revision;
    const logins = [LOGIN("l1")];
    expect(await store.decide("https://app.example.com/", A, () => T0 + 10, logins, true)).toEqual({
      login: logins[0],
      heard: T0,
      revision,
    });
  });
  it("PR-REG-1401: decide reads the clock after its waits, not when it is called", async () => {
    const mem = memory();
    const store = new LaunchRecords();
    const domains = new Subject<Set<string>>();
    store.bind(mem.m, siteRule({ getUrlEquivalentDomains: () => domains }));
    await store.resolved((await store.heard(T0, "app.example.com", T0))!, A, "l1");
    const clock = { t: T0 + 10 };
    const decided = store.decide("https://app.example.com/", A, () => clock.t, [LOGIN("l1")], true);
    await flushPromises();
    clock.t = T0 + LAUNCH_FILL_WINDOW_MS;
    domains.next(new Set());
    expect(await decided).toBeUndefined();
  });
  it("PR-REG-1401: stillDecides holds only for the same revision, the same login and a live record, now", async () => {
    const { store } = bound();
    await store.resolved((await store.heard(T0, "app.example.com", T0))!, A, "l1");
    const d = await store.decide("https://app.example.com/", A, () => T0 + 10, [LOGIN("l1")], true);
    expect(store.stillDecides(d, "l1", T0 + LAUNCH_FILL_WINDOW_MS - 1)).toBe(true);
    expect(store.stillDecides(d, "l1", T0 + LAUNCH_FILL_WINDOW_MS)).toBe(false);
    expect(store.stillDecides(d, "l2", T0 + 10)).toBe(false);
    expect(store.stillDecides(undefined, "l1", T0 + 10)).toBe(false);
    store.accountChanged();
    expect(store.stillDecides(d, "l1", T0 + 10)).toBe(false);
  });
});

// Patch 0012 in upstream's own orchestrator (T2.3): the page-load path selects only through the launch records and the
// guard withholds; the shortcut, the menu and the cipher-type commands are upstream's. The fixture follows upstream's
// default-orchestrator.spec.ts.
describe("patch 0012 — upstream's orchestrator, run", () => {
  const URL_ = "https://jest-testing-website.com";
  const HOST = "jest-testing-website.com";
  const NOW = 1_700_000_000_000;
  const ID_UNLOCK = `${KOUNT_ID_ORIGIN}/interaction/x/unlock`;
  let lifecycleService: MockProxy<AutofillLifecycleService>;
  let autofillService: MockProxy<AutofillService>;
  let fillCipherPolicy: MockProxy<FillCipherPolicy>;
  let autofillSettingsService: MockProxy<AutofillSettingsServiceAbstraction>;
  let accountService: MockProxy<AccountService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let pageTransitionResolved$: Subject<PageTransitionResolved>;
  let autofillOnPageLoad$: BehaviorSubject<boolean>;
  let orchestrator: DefaultAutofillOrchestrator;
  const logService = mock<LogService>();
  // The orchestrator's clock: NOW unless a case moves it.
  const clock = { t: NOW };

  const cipher = (id: string, over: Partial<CipherView> = {}) =>
    ({ id, type: CipherType.Login, reprompt: CipherRepromptType.None, login: {}, localData: undefined, ...over }) as unknown as CipherView;
  const pd = (url: string, fields = [createAutofillFieldMock({ type: "password", autoCompleteType: "current-password" })], frameId = 0, tabUrl = url): PageDetail =>
    createPageDetailMock({ frameId, tab: createChromeTabMock({ id: 1, url: tabUrl }), details: createAutofillPageDetailsMock({ url, fields }) });
  const pin = () => [createAutofillFieldMock({ type: "password", autoCompleteType: "off" })];
  const showTab = (url: string) => {
    jest.spyOn(BrowserApi, "getTab").mockResolvedValue(createChromeTabMock({ id: 1, url }));
    jest.spyOn(BrowserApi, "getTabFromCurrentWindow").mockResolvedValue(createChromeTabMock({ id: 1, url }));
  };
  const transition = (page: PageDetail, frameUrl = page.details.url) =>
    pageTransitionResolved$.next({ tab: page.tab, tabId: 1, frameId: page.frameId, frameUrl });
  const arm = async (host: string, loginId: string | null, userId = "user-1", heard = NOW - 1000) =>
    launchRecords.resolved((await launchRecords.heard(heard, host, heard))!, userId, loginId);

  // The session memory of the case; `holdDomains` re-binds the store on it.
  let session: SessionMemory;

  beforeEach(() => {
    clock.t = NOW;
    session = memory().m;
    launchRecords.bind(session, siteRule({ getUrlEquivalentDomains: () => of(new Set<string>()) }));
    pageTransitionResolved$ = new Subject<PageTransitionResolved>();
    autofillOnPageLoad$ = new BehaviorSubject<boolean>(true);
    lifecycleService = mock<AutofillLifecycleService>();
    (lifecycleService as any).pageTransitionResolved$ = pageTransitionResolved$;
    (lifecycleService as any).automatedLoginStepReady$ = new Subject<AutomatedLoginStepReady>();
    (lifecycleService as any).liveTabs$ = new BehaviorSubject<ReadonlySet<number>>(new Set([1]));
    lifecycleService.tabRemoved$.mockImplementation((tabId: number) =>
      new Subject<number>().pipe(
        filter((id) => id === tabId),
        map((): void => undefined),
      ),
    );
    autofillService = mock<AutofillService>();
    autofillService.doAutoFill.mockResolvedValue({ outcome: AutofillOutcome.Filled });
    autofillService.isPasswordRepromptRequired.mockResolvedValue(false);
    fillCipherPolicy = mock<FillCipherPolicy>();
    fillCipherPolicy.ciphersForUrl.mockResolvedValue([cipher("c1"), cipher("c2")]);
    // Upstream's own fall-backs, which the page-load path must no longer read: each would offer a login.
    fillCipherPolicy.lastLaunchedForUrl.mockResolvedValue(cipher("c2", { localData: { lastLaunched: NOW } } as any));
    fillCipherPolicy.lastUsedForUrl.mockResolvedValue(cipher("c2"));
    fillCipherPolicy.nextCipherForUrl.mockResolvedValue(cipher("c2"));
    showTab(URL_);
    jest.spyOn(BrowserApi, "getFrameDetails").mockResolvedValue(mock<chrome.webNavigation.GetFrameResultDetails>({ url: URL_ }));
    autofillSettingsService = mock<AutofillSettingsServiceAbstraction>();
    autofillSettingsService.autofillOnPageLoad$ = autofillOnPageLoad$;
    (autofillSettingsService as any).autofillOnPageLoadDefault$ = of(true);
    accountService = mock<AccountService>();
    (accountService as any).activeAccount$ = new BehaviorSubject({ id: "user-1" });
    platformUtilsService = mock<PlatformUtilsService>();
    orchestrator = new DefaultAutofillOrchestrator(
      lifecycleService,
      autofillService,
      autofillSettingsService,
      accountService,
      platformUtilsService,
      jest.fn().mockResolvedValue(undefined),
      logService,
      fillCipherPolicy,
      () => clock.t,
    );
    orchestrator.init();
  });
  afterEach(() => {
    try {
      // PR-LOW-002: dispatch() catches and logs exceptions; fail any negative fill case that hit an unexpected error.
      expect(logService.error).not.toHaveBeenCalled();
    } finally {
      jest.clearAllMocks();
    }
  });

  const filled = () => autofillService.doAutoFill.mock.calls.map(([o]) => o.cipher.id);

  it("row 1: a plain visit with no launch fills nothing, with the page-load switch on", async () => {
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(autofillOnPageLoad$.value).toBe(true);
    expect(filled()).toEqual([]);
    expect(fillCipherPolicy.lastUsedForUrl).not.toHaveBeenCalled();
  });
  it("row 25: upstream's own launch time (the popup's Launch) arms nothing", async () => {
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(fillCipherPolicy.lastLaunchedForUrl).not.toHaveBeenCalled();
    expect(filled()).toEqual([]);
  });
  it("row 2: a tile launch armed inside two minutes fills its login, with upstream's page-load options", async () => {
    await arm(HOST, "c1");
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(filled()).toEqual(["c1"]);
    expect(autofillService.doAutoFill).toHaveBeenCalledWith(
      expect.objectContaining({ skipLastUsed: true, onlyEmptyFields: true, fillNewPassword: false, allowTotpAutofill: false }),
    );
    expect(fillCipherPolicy.ciphersForUrl).toHaveBeenCalledWith(URL_, "user-1", CipherUse.AutomaticFill);
  });
  it("row 3: a launch older than two minutes fills nothing, and upstream's fall-backs are not read", async () => {
    await arm(HOST, "c1", "user-1", NOW - LAUNCH_FILL_WINDOW_MS);
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(filled()).toEqual([]);
    expect(fillCipherPolicy.lastUsedForUrl).not.toHaveBeenCalled();
  });
  it("row 14: an armed login that asks for the master password again is not filled", async () => {
    fillCipherPolicy.ciphersForUrl.mockResolvedValue([cipher("c1", { reprompt: CipherRepromptType.Password })]);
    await arm(HOST, "c1");
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("row 15: Kount ID's PIN page in the tab, a matching login just launched: withheld", async () => {
    await arm(hostOf(KOUNT_ID_ORIGIN)!, "c1");
    showTab(ID_UNLOCK);
    const page = pd(ID_UNLOCK, pin());
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("row 16: Kount ID's PIN page framed in another origin's page: withheld", async () => {
    await arm(HOST, "c1");
    jest.spyOn(BrowserApi, "getFrameDetails").mockResolvedValue(mock<chrome.webNavigation.GetFrameResultDetails>({ url: ID_UNLOCK }));
    const page = pd(ID_UNLOCK, pin(), 7, URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(autofillService.collectPageDetailsFromTab$).toHaveBeenCalledWith(expect.objectContaining({ url: URL_ }), 7);
    expect(filled()).toEqual([]);
  });
  it("row 17: Kount ID's sign-in and password unlock pages still fill", async () => {
    await arm(hostOf(KOUNT_ID_ORIGIN)!, "c1");
    showTab(ID_UNLOCK);
    const page = pd(ID_UNLOCK);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(filled()).toEqual(["c1"]);
  });
  it("row 21: the shortcut on the PIN page with no launch is upstream's: it fills the next login", async () => {
    showTab(ID_UNLOCK);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([pd(ID_UNLOCK, pin())]));
    orchestrator.autofillActiveTabFromCommand(createChromeTabMock({ id: 1, url: ID_UNLOCK }));
    await flushPromises();
    await new Promise((r) => setTimeout(r, 600));
    await flushPromises();
    expect(fillCipherPolicy.nextCipherForUrl).toHaveBeenCalledWith(ID_UNLOCK, "user-1");
    expect(filled()).toEqual(["c2"]);
  });
  it("row 40: the active account changes after the login is chosen: nothing written", async () => {
    await arm(HOST, "c1");
    let calls = 0;
    (accountService as any).activeAccount$ = defer(() => of({ id: calls++ === 0 ? "user-1" : "user-2" }));
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(filled()).toEqual([]);
  });
  it("row 40's control: the same account throughout fills", async () => {
    await arm(HOST, "c1");
    (accountService as any).activeAccount$ = defer(() => of({ id: "user-1" }));
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(filled()).toEqual(["c1"]);
  });

  // PR-MED-1301 (and round 12's PR-HIGH-1201): the time a page-load fill is judged by is read after what it waits for.
  // The launch below was heard at NOW - 1000, so its two minutes end at DEADLINE.
  const DEADLINE = NOW - 1000 + LAUNCH_FILL_WINDOW_MS;
  /** A matcher answer held back, as the vault's lock holds it until the unlock. */
  const holdMatcher = () => {
    let release: (logins: CipherView[]) => void = () => undefined;
    fillCipherPolicy.ciphersForUrl.mockReturnValueOnce(new Promise<CipherView[]>((r) => (release = r)));
    return (logins: CipherView[]): void => release(logins);
  };
  /** The page's details held back, as a slow frame holds them. */
  const holdPage = (page: PageDetail): (() => void) => {
    const pages = new Subject<PageDetail[]>();
    autofillService.collectPageDetailsFromTab$.mockReturnValue(pages);
    return () => pages.next([page]);
  };
  it("PR-MED-1301: the logins arrive at an unlock after the launch's two minutes: nothing filled", async () => {
    await arm(HOST, "c1");
    const release = holdMatcher();
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    expect(filled()).toEqual([]);
    clock.t = DEADLINE;
    release([cipher("c1"), cipher("c2")]);
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-MED-1301's control: the logins arrive just inside the two minutes: the same account fills", async () => {
    await arm(HOST, "c1");
    const release = holdMatcher();
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
    clock.t = DEADLINE - 1;
    release([cipher("c1"), cipher("c2")]);
    await flushPromises();
    expect(filled()).toEqual(["c1"]);
  });
  it("PR-HIGH-1201: chosen in time, the page read after the two minutes: withheld at the guard", async () => {
    await arm(HOST, "c1");
    const page = pd(URL_);
    const deliver = holdPage(page);
    transition(page);
    await flushPromises();
    clock.t = DEADLINE;
    deliver();
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-HIGH-1201: a newer launch for the site heard while the page is read: withheld at the guard", async () => {
    await arm(HOST, "c1");
    const page = pd(URL_);
    const deliver = holdPage(page);
    transition(page);
    await flushPromises();
    await launchRecords.heard(NOW, HOST, NOW);
    deliver();
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-HIGH-1201: a sign-out clears the records while the page is read: withheld at the guard", async () => {
    await arm(HOST, "c1");
    const page = pd(URL_);
    const deliver = holdPage(page);
    transition(page);
    await flushPromises();
    await launchRecords.clear();
    deliver();
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-HIGH-1201's control: the page read just inside the two minutes, nothing newer: filled", async () => {
    await arm(HOST, "c1");
    const page = pd(URL_);
    const deliver = holdPage(page);
    transition(page);
    await flushPromises();
    clock.t = DEADLINE - 1;
    deliver();
    await flushPromises();
    expect(filled()).toEqual(["c1"]);
  });

  // PR-REG-1401: the guard's decision is taken after its waits and confirmed with nothing awaited before the commit.
  // The matcher's and the equivalent-domain read's first call is the plan's selection, the second the guard's
  // decision, the third its one re-run.
  const LOGINS = (): CipherView[] => [cipher("c1"), cipher("c2")];
  /** The guard's matcher call held (the second call), and then `more` further calls held after it. */
  const holdGuardMatcher = (more = 0): ((logins: CipherView[]) => void)[] => {
    fillCipherPolicy.ciphersForUrl.mockResolvedValueOnce(LOGINS());
    return Array.from({ length: more + 1 }, () => holdMatcher());
  };
  /** The equivalent-domain read held on each listed call (one releaser per call, in order); the others answer at once. */
  const holdDomainsOn = (...ns: number[]): (() => void)[] => {
    const held = ns.map(() => new Subject<Set<string>>());
    let calls = 0;
    launchRecords.bind(
      session,
      siteRule({
        getUrlEquivalentDomains: () => {
          const i = ns.indexOf(++calls);
          return i < 0 ? of(new Set<string>()) : held[i];
        },
      }),
    );
    return held.map((s) => (): void => s.next(new Set<string>()));
  };
  /** The guard's equivalent-domain read (the second call) held. */
  const holdDomains = (n: number): (() => void) => holdDomainsOn(n)[0];
  const visit = async (): Promise<void> => {
    const page = pd(URL_);
    autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
    transition(page);
    await flushPromises();
  };
  it("PR-REG-1401: the active account switched during the guard's matcher call: withheld", async () => {
    await arm(HOST, "c1");
    const [release] = holdGuardMatcher();
    await visit();
    expect(fillCipherPolicy.ciphersForUrl).toHaveBeenCalledTimes(2);
    (accountService as any).activeAccount$ = new BehaviorSubject({ id: "user-2" });
    launchRecords.accountChanged();
    release(LOGINS());
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-REG-1401: switched away and back during the guard's decision: decided once more, and the account fills", async () => {
    await arm(HOST, "c1");
    const release = holdDomains(2);
    await visit();
    launchRecords.accountChanged();
    launchRecords.accountChanged();
    release();
    await flushPromises();
    expect(fillCipherPolicy.ciphersForUrl).toHaveBeenCalledTimes(3);
    expect(filled()).toEqual(["c1"]);
  });
  it("PR-REG-1401: a launch for another site heard during the guard's decision: decided once more, and fills", async () => {
    await arm(HOST, "c1");
    const release = holdDomains(2);
    await visit();
    void launchRecords.heard(NOW, "other.example.org", NOW);
    release();
    await flushPromises();
    expect(fillCipherPolicy.ciphersForUrl).toHaveBeenCalledTimes(3);
    expect(filled()).toEqual(["c1"]);
  });
  it("PR-REG-1401: the revision moves again during the one re-run: withheld", async () => {
    await arm(HOST, "c1");
    const [first, second] = holdDomainsOn(2, 3);
    await visit();
    launchRecords.accountChanged();
    first();
    await flushPromises();
    launchRecords.accountChanged();
    second();
    await flushPromises();
    expect(fillCipherPolicy.ciphersForUrl).toHaveBeenCalledTimes(3);
    expect(filled()).toEqual([]);
  });
  it("PR-REG-1401: a switch away and back during the guard's matcher call comes before its decision: the account fills", async () => {
    await arm(HOST, "c1");
    const [release] = holdGuardMatcher();
    await visit();
    launchRecords.accountChanged();
    launchRecords.accountChanged();
    release(LOGINS());
    await flushPromises();
    expect(fillCipherPolicy.ciphersForUrl).toHaveBeenCalledTimes(2);
    expect(filled()).toEqual(["c1"]);
  });
  it("PR-REG-1401: a sign-out's clear during the guard's equivalent-domain read: withheld", async () => {
    await arm(HOST, "c1");
    const release = holdDomains(2);
    await visit();
    void launchRecords.clear();
    release();
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-REG-1401: a newer launch for the site heard during the guard's equivalent-domain read: withheld", async () => {
    await arm(HOST, "c1");
    const release = holdDomains(2);
    await visit();
    void launchRecords.heard(NOW, HOST, NOW);
    release();
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-REG-1401: the two minutes end during the guard's equivalent-domain read: withheld", async () => {
    await arm(HOST, "c1");
    const release = holdDomains(2);
    await visit();
    clock.t = DEADLINE;
    release();
    await flushPromises();
    expect(filled()).toEqual([]);
  });
  it("PR-REG-1401's control: the guard's equivalent-domain read answers inside the two minutes: the same account fills", async () => {
    await arm(HOST, "c1");
    const release = holdDomains(2);
    await visit();
    expect(filled()).toEqual([]);
    clock.t = DEADLINE - 1;
    release();
    await flushPromises();
    expect(filled()).toEqual(["c1"]);
  });

  // PR-MED-002 (browser-v2026.11.1): exercise the real DefaultFillCipherPolicy wired into DefaultAutofillOrchestrator
  // so any future AutomaticFill pre-filtering that hides a disabled login's id before launch precedence is caught.
  describe("with real DefaultFillCipherPolicy — cross-domain launch precedence", () => {
    let realCipherService: MockProxy<CipherService>;
    let realOrchestrator: DefaultAutofillOrchestrator;
    let realPageTransition$: Subject<PageTransitionResolved>;

    beforeEach(() => {
      realPageTransition$ = new Subject<PageTransitionResolved>();
      const realLifecycle = mock<AutofillLifecycleService>();
      (realLifecycle as any).pageTransitionResolved$ = realPageTransition$;
      (realLifecycle as any).automatedLoginStepReady$ = new Subject<AutomatedLoginStepReady>();
      (realLifecycle as any).liveTabs$ = new BehaviorSubject<ReadonlySet<number>>(new Set([1]));
      realLifecycle.tabRemoved$.mockImplementation((tabId: number) =>
        new Subject<number>().pipe(
          filter((id) => id === tabId),
          map((): void => undefined),
        ),
      );
      realCipherService = mock<CipherService>();
      realOrchestrator = new DefaultAutofillOrchestrator(
        realLifecycle,
        autofillService,
        autofillSettingsService,
        accountService,
        platformUtilsService,
        jest.fn().mockResolvedValue(undefined),
        logService,
        new DefaultFillCipherPolicy(realCipherService),
        () => clock.t,
      );
      realOrchestrator.init();
    });

    it("newer cross-domain launch of a disabled login still suppresses an older eligible login on the destination", async () => {
      realCipherService.getAllDecryptedForUrl.mockResolvedValue([
        cipher("c1", { login: { autofillOnPageLoad: true } } as any),
        cipher("c2", { login: { autofillOnPageLoad: false } } as any),
      ]);
      await arm(HOST, "c1", "user-1", NOW - 2000);
      await arm("other.example.net", "c2", "user-1", NOW - 1000);
      const page = pd(URL_);
      autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
      realPageTransition$.next({ tab: page.tab, tabId: 1, frameId: page.frameId, frameUrl: page.details.url });
      await flushPromises();
      expect(realCipherService.getAllDecryptedForUrl).toHaveBeenCalledWith(URL_, "user-1", undefined, undefined);
      expect(filled()).toEqual([]);
    });

    it("control: newer cross-domain launch of an eligible login fills it through DefaultFillCipherPolicy", async () => {
      realCipherService.getAllDecryptedForUrl.mockResolvedValue([
        cipher("c1", { login: { autofillOnPageLoad: true } } as any),
        cipher("c2", { login: { autofillOnPageLoad: true } } as any),
      ]);
      await arm(HOST, "c1", "user-1", NOW - 2000);
      await arm("other.example.net", "c2", "user-1", NOW - 1000);
      const page = pd(URL_);
      autofillService.collectPageDetailsFromTab$.mockReturnValue(of([page]));
      realPageTransition$.next({ tab: page.tab, tabId: 1, frameId: page.frameId, frameUrl: page.details.url });
      await flushPromises();
      expect(filled()).toEqual(["c2"]);
    });
  });
});

// Critical Constraint 4 and the patch's call sites, read from the applied tree: a rebase that drops or moves either call
// fails here, and the menu's and the shortcut's selection stay upstream's (row 21).
describe("patch 0012 — where the orchestrator calls the rules", () => {
  const source = readFileSync(join(__dirname, "..", "autofill", "orchestration", "default-orchestrator.ts"), "utf8");
  /** Where `needle` first occurs in `source` — and it MUST occur: an absent site (-1) would sort before anything. */
  const indexOf = (needle: string, from = 0): number => {
    const i = source.indexOf(needle, from);
    expect(i).toBeGreaterThan(-1);
    return i;
  };
  it("withholds a page-load fill through the guard, decides again, and confirms with nothing awaited before the commit", () => {
    const guard = indexOf("LaunchFill.withholds(KOUNT_ID_ORIGIN, pageDetails)");
    const check = indexOf("!launchRecords.stillDecides(launch, plan.cipher.id, this.now())");
    const commit = indexOf("const result = await this.commit({");
    expect(guard).toBeGreaterThan(indexOf("await this.resolveReprompt(plan.cipher"));
    expect(check).toBeGreaterThan(guard);
    expect(commit).toBeGreaterThan(check);
    expect(source.slice(guard - 200, guard + 200)).toMatch(/request\.kind === "pageLoad"/);
    expect(source.slice(check - 200, check)).toMatch(/request\.kind === "pageLoad"/);
    // PR-REG-1401: the account is read after the decision began, and a decision the revision overtook is taken again.
    const between = source.slice(guard, check);
    expect(between).toMatch(
      /launch = await this\.decideLaunchFill\(target\.url \?\? "", plan\.userId\);\s+if \(\(await this\.activeUserId\(\)\) !== plan\.userId\)/,
    );
    expect(between).toMatch(/launchRecords\.revision === launch\.revision/);
    // The one decision point: nothing is awaited between it and the commit call.
    expect(source.slice(check, commit)).not.toMatch(/\bawait\b/);
  });
  it("selects a page-load login only through the launch records' decision, which reads the clock after its waits", () => {
    const at = indexOf("if ((reason as FillReason) === FillReason.automatic) {");
    const branch = source.slice(at, indexOf("const isAutomatic = reason === FillReason.automatic;", at));
    expect(branch).toMatch(/return \(await this\.decideLaunchFill\(tabUrl, activeUserId\)\)\?\.login;/);
    const decide = indexOf("private async decideLaunchFill(");
    expect(source.slice(decide, decide + 600)).toMatch(
      /return launchRecords\.decide\(tabUrl, userId, \(\) => this\.now\(\), logins, pageLoadDefault\);/,
    );
    expect(indexOf("return this.fillCipherPolicy.nextCipherForUrl(tabUrl, activeUserId);")).toBeLessThan(at);
  });
  it("leaves the menu, the shortcut and upstream's last-launched rule for the commands", () => {
    expect(source).toContain("const lastLaunchedCipher = await this.fillCipherPolicy.lastLaunchedForUrl(");
    expect(source).toContain("FillReason.policyCommand");
  });
});

describe("the launch rules' and the store's source", () => {
  it.each(["launch-fill.ts", "launch-records.ts"])("%s opens no connection, logs nothing and touches no browser API", (file) => {
    const code = readFileSync(join(__dirname, file), "utf8");
    expect(code).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|connectNative|sendNativeMessage)\b/);
    expect(code).not.toMatch(/\b(sendMessage|postMessage|runtime\.connect)\b/);
    expect(code).not.toMatch(/\b(console|logService|LogService)\b|\.(log|info|warn|error|debug)\(/);
    expect(code).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|stateProvider)\b|\b(chrome|browser|BrowserApi)\s*\./);
  });
});
