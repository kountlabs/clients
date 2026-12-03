// The pick hook (plan Decision 7, T1.3; T0.11 (A) and T0.11b (A); the extension-fill plan, Design Decisions 3, 4 and
// 10). When a Kount Protect tile launch is ACCEPTED — Protect's launch route answers 303 to an address on another
// origin — the hook writes a launch record and resolves the launch to a login, which arms upstream's page-load fill for
// two minutes (patch 0012, launch-fill.ts). What a launch says (Decision 3, the contract Protect keeps):
//   - exactly one `a` that is a uuid — a shared pick: the one login of that account's `kp:acct:` collection, as before;
//     never an own login, whatever happens;
//   - no `a` at all — no shared login: the person's own login for the opened address (Decision 4), only for an account
//     on the Kount vault; with the vault locked it waits in memory for the unlock, two minutes from the launch at most;
//   - anything else — no signal. The hook reads `a` and nothing else of the query.
// The newest launch for a site decides, even one that found no login (Decision 10, point 3).
//
// What Protect's route answers (apps/kount-protect/src/tiles/routes.ts at main 965ee4dc7): with no live session a 303
// on its OWN origin to /auth/login, carrying the launch's query (`signInHref`) — not a signal; a refused token a 400
// page and a tile that is gone a 404 page — no redirect at all; after the token and the tile check out, a 303 to the
// vendor — the one signal. After a sign-in, the callback sends the browser on to the new session's own launch link
// (bulk-access-and-polish D5), whose vendor 303 is heard once like any other (E7).
//
// It calls one existing method that writes (`cipherService.updateLastLaunchedDate`, upstream's own bookkeeping), opens
// no connection, keeps nothing on disk — its launch records live in the session store of launch-records.ts and hold
// only the heard time, the opened host, an account id and a login id — and logs nothing: no URL, token, id or name. It
// never fills anything itself. Its spec holds the file to that.
import { firstValueFrom, map, Observable } from "rxjs";

import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherType } from "@bitwarden/common/vault/enums";

import { EnvironmentAddresses, isKountEnvironment } from "./kount-environment";
import { hostOf, LAUNCH_FILL_WINDOW_MS } from "./launch-fill";
import { DomainSettings, HeardKey, launchRecords, SessionMemory, siteRule } from "./launch-records";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LAUNCH_PATH = /^\/tiles\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/launch$/i;
/** A launch heard before the background finished starting is resolved only this long after it was heard. */
const PENDING_MS = 30000;
/** At most this many launches are held — while the background starts, and again while they wait for an unlock. */
const PENDING_MAX = 20;

/** A shared pick names its account (`accountUuid`); a launch with no shared login names none (null). */
export type PickSignal = { accountUuid: string | null; target: string };

/** The parts of `webRequest.onBeforeRedirect`'s details the hook reads. */
export type RedirectDetails = { url: string; redirectUrl: string; statusCode: number; type: string };

function parse(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * Accept: a main-frame 303 from Protect's own origin, path /tiles/<uuid>/launch, whose target is an http(s) address on
 * ANOTHER origin, with exactly one `a` that is a uuid (a shared pick) or no `a` at all (no shared login). Two `a`, or an
 * `a` that is not a uuid, a sign-in bounce (303 to Protect's own /auth/login, with or without the launch's query), a
 * refused launch (400) and a tile that is gone (404) are not signals — the last two are no redirect at all. Every other
 * query parameter is ignored. Anything else: null.
 */
export function readPickSignal(details: RedirectDetails, protectOrigin: string): PickSignal | null {
  if (details.type !== "main_frame" || details.statusCode !== 303) return null;
  const from = parse(details.url);
  if (from == null || from.origin !== protectOrigin || !LAUNCH_PATH.test(from.pathname)) return null;
  const a = from.searchParams.getAll("a");
  if (a.length > 1 || (a.length === 1 && !UUID.test(a[0]))) return null;
  const to = parse(details.redirectUrl);
  if (to == null || (to.protocol !== "https:" && to.protocol !== "http:") || to.origin === protectOrigin) return null;
  return { accountUuid: a.length === 1 ? a[0].toLowerCase() : null, target: to.href };
}

/** The collection External ID Protect gives an account: `kp:acct:` + the first 13 characters of its uuid, lower case. */
export function accountTag(accountUuid: string): string {
  return `kp:acct:${accountUuid.slice(0, 13).toLowerCase()}`;
}

/**
 * Choose: one candidate — it. Several — keep those matching the target address when that is known and leaves at least
 * one; then the most recently used, ties broken by the lowest id. None — null.
 */
export function chooseLogin(
  candidates: string[],
  matching: string[] | null,
  lastUsed: Record<string, number | undefined>,
): string | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  let pool = candidates;
  if (matching != null) {
    const kept = candidates.filter((id) => matching.includes(id));
    if (kept.length > 0) pool = kept;
  }
  return [...pool].sort((x, y) => (lastUsed[y] ?? 0) - (lastUsed[x] ?? 0) || (x < y ? -1 : x > y ? 1 : 0))[0];
}

/** Where a launch's launch record is written and completed (launch-records.ts in the background). */
export interface LaunchRecordWriter {
  heard(at: number, host: string, now: number): Promise<HeardKey | null>;
  resolved(key: HeardKey, userId: string, loginId: string | null): Promise<void>;
  clear(): Promise<void>;
  /** The active account changed: patch 0012's pending decisions are stale (the store's revision moves). */
  accountChanged(): void;
}

/** What the hook reads and the one thing it does, injected so that the spec needs no browser to run. */
export interface PickDeps {
  activeUserId(): Promise<UserId | null>;
  status(userId: UserId): Promise<AuthenticationStatus>;
  collections(userId: UserId): Promise<{ id: string; externalId?: string | null }[]>;
  ciphers(
    userId: UserId,
  ): Promise<Record<string, { id: string; type: number; collectionIds?: string[]; deletedDate?: string | null }>>;
  /** The ids of the logins the extension's own URL matching finds for `url` (only asked when unlocked). */
  matchingIds(url: string, userId: UserId): Promise<string[]>;
  /** The same, kept to the person's individual vault: logins in no organisation (only asked when unlocked). */
  ownMatchingIds(url: string, userId: UserId): Promise<string[]>;
  /** Whether the account's own environment is a Kount environment (kount-environment.ts, the one test). */
  isKount(userId: UserId): Promise<boolean>;
  lastUsed(userId: UserId): Promise<Record<string, number | undefined>>;
  mark(id: string, userId: UserId): Promise<void>;
  records: LaunchRecordWriter;
  /** Every account's status, as it changes: the unlock a waiting launch waits for, and any logout. */
  statuses?: Observable<Record<string, AuthenticationStatus>>;
  /** The active account's id, as it changes: leaving an account drops the launches that wait for it. */
  active?: Observable<UserId | null>;
}

/** A launch's outcome: resolved for an account (a login, or null for "no login"), waiting for an unlock, or nothing. */
export type Resolution = { userId: UserId; loginId: string | null } | { waitFor: UserId } | null;

async function markFor(chosen: string | null, userId: UserId, deps: PickDeps): Promise<Resolution> {
  if (chosen == null) return { userId, loginId: null };
  // The account must still be the active one when the mark is written (a switch mid-resolve acts for no one).
  if ((await deps.activeUserId()) !== userId) return null;
  await deps.mark(chosen, userId);
  return { userId, loginId: chosen };
}

/** An own-login launch for an unlocked account: its individual-vault logins for the target, the most recently used. */
async function resolveOwn(target: string, userId: UserId, deps: PickDeps): Promise<Resolution> {
  const own = await deps.ownMatchingIds(target, userId);
  return markFor(chooseLogin(own, null, await deps.lastUsed(userId)), userId, deps);
}

/** Resolve a launch for the ACTIVE account only (Decisions 3 and 4). */
export async function resolveLaunch(signal: PickSignal, deps: PickDeps): Promise<Resolution> {
  const userId = await deps.activeUserId();
  if (userId == null) return null;
  const status = await deps.status(userId);
  if (status === AuthenticationStatus.LoggedOut) return null;

  if (signal.accountUuid == null) {
    // No shared login: only an account on the Kount vault supplies an own login; matching needs the vault unlocked.
    if (!(await deps.isKount(userId))) return { userId, loginId: null };
    if (status !== AuthenticationStatus.Unlocked) return { waitFor: userId };
    return resolveOwn(signal.target, userId, deps);
  }

  const tag = accountTag(signal.accountUuid);
  const tagged = (await deps.collections(userId)).filter((c) => c.externalId === tag);
  if (tagged.length !== 1) return { userId, loginId: null };
  const collectionId = tagged[0].id;

  const candidates = Object.values(await deps.ciphers(userId))
    .filter((c) => c.type === CipherType.Login && !c.deletedDate && (c.collectionIds ?? []).includes(collectionId))
    .map((c) => c.id);
  if (candidates.length === 0) return { userId, loginId: null };

  const matching =
    candidates.length > 1 && status === AuthenticationStatus.Unlocked
      ? await deps.matchingIds(signal.target, userId)
      : null;
  return markFor(chooseLogin(candidates, matching, await deps.lastUsed(userId)), userId, deps);
}

/** A shared pick's outcome as before: the id marked, or null when the hook marks nothing. */
export async function resolvePick(signal: PickSignal, deps: PickDeps): Promise<string | null> {
  const r = await resolveLaunch(signal, deps);
  return r != null && "loginId" in r ? r.loginId : null;
}

/** The services the hook reads, as MainBackground holds them. */
export type PickServices = {
  accountService: { activeAccount$: Observable<{ id: UserId } | null> };
  authService: {
    authStatusFor$(userId: UserId): Observable<AuthenticationStatus>;
    authStatuses$: Observable<Record<string, AuthenticationStatus>>;
  };
  collectionService: {
    encryptedCollections$(userId: UserId): Observable<{ id: string; externalId?: string }[] | null>;
  };
  cipherService: {
    ciphers$(userId: UserId): Observable<Record<string, any>>;
    localData$(userId: UserId): Observable<Record<string, { lastUsedDate?: number }>>;
    getAllDecryptedForUrl(url: string, userId: UserId): Promise<{ id: string; organizationId?: string | null }[]>;
    updateLastLaunchedDate(id: string, userId: UserId): Promise<void>;
  };
  environmentService: { getEnvironment$(userId: UserId): Observable<EnvironmentAddresses> };
  /** The session store and the equivalent domains (launch-records.ts), bound here for patch 0012 to read. */
  memoryStorageService: SessionMemory;
  domainSettingsService: DomainSettings;
};

export function depsFrom(s: PickServices): PickDeps {
  launchRecords.bind(s.memoryStorageService, siteRule(s.domainSettingsService));
  const active = s.accountService.activeAccount$.pipe(map((a) => a?.id ?? null));
  return {
    activeUserId: () => firstValueFrom(active),
    status: (userId) => firstValueFrom(s.authService.authStatusFor$(userId)),
    collections: async (userId) => (await firstValueFrom(s.collectionService.encryptedCollections$(userId))) ?? [],
    ciphers: async (userId) => (await firstValueFrom(s.cipherService.ciphers$(userId))) ?? {},
    matchingIds: async (url, userId) => (await s.cipherService.getAllDecryptedForUrl(url, userId)).map((c) => c.id),
    ownMatchingIds: async (url, userId) =>
      (await s.cipherService.getAllDecryptedForUrl(url, userId)).filter((c) => c.organizationId == null).map((c) => c.id),
    isKount: async (userId) => isKountEnvironment(await firstValueFrom(s.environmentService.getEnvironment$(userId))),
    lastUsed: async (userId) => {
      const local = (await firstValueFrom(s.cipherService.localData$(userId))) ?? {};
      return Object.fromEntries(Object.entries(local).map(([id, d]) => [id, d?.lastUsedDate]));
    },
    mark: (id, userId) => s.cipherService.updateLastLaunchedDate(id, userId),
    records: launchRecords,
    statuses: s.authService.authStatuses$,
    active,
  };
}

type WebRequestLike = {
  onBeforeRedirect: {
    addListener(cb: (details: RedirectDetails) => void, filter: { urls: string[]; types?: string[] }): void;
  };
};

/** A launch held in memory, with its number: a waiting launch keeps the number it was heard with. */
type Held = { id: number; signal: PickSignal; at: number };
type Waiting = Held & { key: HeardKey | null; userId: UserId };
/**
 * Runs `run(id)` once, `ms` milliseconds from now. `run` is the hook's one handler for every launch, and `id` is a
 * number: what is scheduled holds no launch and no address.
 */
export type Later = (id: number, ms: number, run: (id: number) => void) => unknown;

export class ProtectPickBackground {
  private pending: Held[] = [];
  private waiting: Waiting[] = [];
  private deps: PickDeps | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private lastId = 0;
  /** Counts changes of the active account; a launch resolved across a change does not wait. */
  private switches = 0;
  /** Lets go of the held or waiting launch with this number, if it is still there: its two minutes have ended. */
  private readonly letGo = (id: number): void => {
    this.pending = this.pending.filter((p) => p.id !== id);
    this.waiting = this.waiting.filter((w) => w.id !== id);
  };

  private constructor(
    /** Protect's origin as the bootstrap passed it — the page marker takes it from here (patch 0007). */
    readonly protectOrigin: string,
    private readonly now: () => number,
    private readonly later: Later,
  ) {}

  /**
   * Register the listener — call it synchronously at the top of the background script, so a launch that wakes a
   * sleeping service worker is heard. Signals that arrive before `attach` are held; each gets its launch record at the
   * attach, with the time it was heard, and is resolved if it was heard at most 30 seconds before. The origin is the
   * build constant KOUNT_PROTECT_ORIGIN, passed by the bootstrap (patch 0007) — its one use in the bundle. A held or
   * waiting launch keeps its full address in memory until it resolves, is pushed out by the bound, is dropped at a
   * logout or an account switch, or its two minutes end — `later` lets it go then, by number, with no later event
   * needed.
   */
  static listen(
    webRequest: WebRequestLike | undefined,
    protectOrigin: string,
    now: () => number = Date.now,
    later: Later = (id, ms, run) => setTimeout(run, ms, id),
  ): ProtectPickBackground {
    const hook = new ProtectPickBackground(protectOrigin, now, later);
    const origin = parse(protectOrigin);
    if (webRequest?.onBeforeRedirect != null && origin != null) {
      // The filter names the host without a port (a match pattern's port support differs between browsers);
      // readPickSignal compares the whole origin.
      webRequest.onBeforeRedirect.addListener((details) => hook.heard(details), {
        urls: [`${origin.protocol}//${origin.hostname}/tiles/*`],
        types: ["main_frame"],
      });
    }
    return hook;
  }

  heard(details: RedirectDetails): void {
    const signal = readPickSignal(details, this.protectOrigin);
    if (signal == null) return;
    const now = this.now();
    this.pending = this.pending.filter((p) => now - p.at < LAUNCH_FILL_WINDOW_MS).slice(-(PENDING_MAX - 1));
    const id = ++this.lastId;
    this.pending.push({ id, signal, at: now });
    // One deadline per launch, at two minutes from the time it was heard; a launch that goes on to wait keeps it.
    this.later(id, LAUNCH_FILL_WINDOW_MS, this.letGo);
    this.drain();
  }

  attach(services: PickServices | PickDeps): void {
    this.deps = "mark" in services ? services : depsFrom(services);
    this.deps.statuses?.subscribe(this.watchStatuses());
    this.deps.active?.subscribe(this.watchActive());
    this.drain();
  }

  /** Settled for the spec: resolves once every signal heard so far has been handled. */
  idle(): Promise<unknown> {
    return this.chain;
  }

  /** For the spec: how many launches the hook holds in memory, each with its full address (held, then waiting). */
  held(): number {
    return this.pending.length + this.waiting.length;
  }

  private drain(): void {
    const deps = this.deps;
    if (deps == null) return;
    const now = this.now();
    const ready = this.pending.splice(0).filter((p) => now - p.at < LAUNCH_FILL_WINDOW_MS);
    for (const p of ready) {
      // The record at once, when the launch is heard, before any resolution: only its host is kept, and the full
      // address only passes to the matcher. The store writes in call order, so records follow the order heard.
      const host = hostOf(p.signal.target);
      const key = host == null ? Promise.resolve(null) : deps.records.heard(p.at, host, now).catch((): null => null);
      // Then the resolutions one at a time, in the order heard: the later launch's mark is the later write.
      // A launch held longer than that keeps its record, unresolved: it fills nothing and still stands in front of any
      // earlier pick for its site.
      this.enqueue(async () => {
        if (now - p.at > PENDING_MS) return void (await key);
        const switches = this.switches;
        await this.settle(p, await key, await resolveLaunch(p.signal, deps), deps, switches);
      });
    }
  }

  private async settle(p: Held, key: HeardKey | null, r: Resolution, deps: PickDeps, switches: number): Promise<void> {
    if (r == null) return;
    if ("waitFor" in r) {
      // Not after its two minutes, and not across an account switch: the account it waits for may no longer be active.
      if (this.now() - p.at >= LAUNCH_FILL_WINDOW_MS || this.switches !== switches) return;
      const w: Waiting = { ...p, key, userId: r.waitFor };
      this.waiting = [...this.waiting.slice(-(PENDING_MAX - 1)), w];
      return;
    }
    if (key != null) await deps.records.resolved(key, r.userId, r.loginId);
  }

  /** A launch that waited is tested again at its account's unlock, inside its two minutes, for the active account. */
  private async unlocked(userId: UserId, deps: PickDeps): Promise<void> {
    const due = this.waiting.filter((w) => w.userId === userId);
    this.waiting = this.waiting.filter((w) => w.userId !== userId);
    for (const w of due) {
      if (this.now() - w.at >= LAUNCH_FILL_WINDOW_MS) continue;
      const switches = this.switches;
      if ((await deps.activeUserId()) !== userId) continue;
      const r = await resolveLaunch(w.signal, deps);
      // Bound to its account: resolved again for another, waiting again, or across a switch, it fills nothing.
      if (r == null || "waitFor" in r || r.userId !== userId || this.switches !== switches) continue;
      if (w.key != null) await deps.records.resolved(w.key, r.userId, r.loginId);
    }
  }

  /** Any logout clears every record and every waiting launch; an unlock resolves what waits for that account. */
  private watchStatuses(): (statuses: Record<string, AuthenticationStatus>) => void {
    let previous: Record<string, AuthenticationStatus> | null = null;
    return (statuses) => {
      const before = previous;
      previous = { ...statuses };
      const deps = this.deps;
      if (before == null || deps == null) return;
      const loggedOut = Object.keys(before).some(
        (id) =>
          before[id] !== AuthenticationStatus.LoggedOut &&
          (statuses[id] == null || statuses[id] === AuthenticationStatus.LoggedOut),
      );
      if (loggedOut) {
        this.waiting = [];
        void deps.records.clear().catch((): null => null);
        return;
      }
      for (const id of Object.keys(statuses)) {
        if (statuses[id] === AuthenticationStatus.Unlocked && before[id] !== AuthenticationStatus.Unlocked) {
          this.enqueue(() => this.unlocked(id as UserId, deps));
        }
      }
    };
  }

  /**
   * Leaving an account drops the launches that wait for it (must-handle row 31): a switch back before its unlock does
   * not bring them back. Their records stay unresolved, so they still withhold for their site (Decision 10, point 3).
   */
  private watchActive(): (userId: UserId | null) => void {
    let previous: { userId: UserId | null } | null = null;
    return (userId) => {
      const before = previous;
      previous = { userId };
      if (before == null || before.userId === userId) return;
      this.switches++;
      this.waiting = this.waiting.filter((w) => w.userId !== before.userId);
      // A page-load fill decided under the account left must not commit (patch 0012's synchronous check).
      this.deps?.records.accountChanged();
    };
  }

  private enqueue(work: () => Promise<void>): void {
    this.chain = this.chain.then(work).catch((): null => null);
  }
}
