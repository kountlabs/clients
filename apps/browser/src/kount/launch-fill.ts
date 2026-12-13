// The launch-only fill (Kount Protect operator items 2026-12-02, Stage C — the extension-fill plan, Design Decisions 1,
// 5 and 10). Pure rules, no imports: the pick hook writes the launch records (protect-pick.background.ts), the session
// store keeps them (launch-records.ts), and patch 0012 asks these rules in upstream's orchestration/default-orchestrator.ts.
//
// - A page-load fill takes only a login a Kount Protect tile launch armed in the last two minutes (Decision 1).
// - The newest launch record that counts for the page decides, even when it found no login (Decision 10, point 3).
// - On Kount ID's origin, a page-load fill goes ahead only into real password fields (Decision 5).

/** How long after a tile launch is heard its login may fill on page load (the operator, 2026-12-03: two minutes). */
export const LAUNCH_FILL_WINDOW_MS = 120000;

/** At most this many launch records are kept; the oldest go first. */
export const LAUNCH_RECORDS_MAX = 50;

/**
 * One tile launch (Decision 10, points 1 and 2): when it was heard and the host of the address it opened — never its
 * path, query or fragment. Once resolved it also names the vault account it was resolved for and the login it marked,
 * or `null` for "no login". Nothing else is ever kept.
 */
export type LaunchRecord = {
  heard: number;
  host: string;
  userId?: string;
  loginId?: string | null;
};

/** A login the extension's own address matching finds for the page, and whether upstream's page-load rule may fill it. */
export type PageLogin = { id: string; fillsOnPageLoad: boolean };

/** The page as the selection rule reads it. */
export type PageSite = {
  /** The page's base domain and its equivalent domains (upstream's default address rule). */
  domains: ReadonlySet<string>;
  /** The base domain of a recorded host, by the same rule; null when it has none. */
  domainOf(host: string): string | null;
};

/** The host of an http(s) address, lower case, with no port — or null. The only part of an address a record keeps. */
export function hostOf(address: string): string | null {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.hostname === "") {
    return null;
  }
  return u.hostname.toLowerCase();
}

/** A record still inside its two minutes at `now`: every deadline is the heard time plus two minutes (point 5). */
export function isLive(record: LaunchRecord, now: number): boolean {
  return now - record.heard < LAUNCH_FILL_WINDOW_MS;
}

/** A record of exactly the four kept fields, or null: anything else read back from the store is dropped. */
export function asRecord(value: unknown): LaunchRecord | null {
  if (value == null || typeof value !== "object") {
    return null;
  }
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  if (keys.some((k) => k !== "heard" && k !== "host" && k !== "userId" && k !== "loginId")) {
    return null;
  }
  if (typeof v.heard !== "number" || !Number.isFinite(v.heard) || typeof v.host !== "string" || v.host === "") {
    return null;
  }
  const record: LaunchRecord = { heard: v.heard, host: v.host };
  const userId = v.userId;
  const loginId = v.loginId;
  if (userId === undefined) {
    return loginId === undefined ? record : null;
  }
  if (typeof userId !== "string") {
    return null;
  }
  if (loginId === null) {
    return { ...record, userId, loginId: null };
  }
  return typeof loginId === "string" ? { ...record, userId, loginId } : null;
}

/**
 * Add a launch heard at `heard` for `host`. Its heard time is made unique (one millisecond after the newest record if
 * it would tie or fall behind it), so it names the record when it is resolved. Records past their two minutes go, and
 * the oldest go first beyond {@link LAUNCH_RECORDS_MAX}: only ever an older record than one kept.
 */
export function withHeard(
  records: readonly LaunchRecord[],
  heard: number,
  host: string,
  now: number,
): { records: LaunchRecord[]; heard: number } {
  const newest = records.reduce((m, r) => Math.max(m, r.heard), -Infinity);
  const at = heard > newest ? heard : newest + 1;
  const kept = [...records.filter((r) => isLive(r, now)), { heard: at, host }]
    .sort((x, y) => x.heard - y.heard)
    .slice(-LAUNCH_RECORDS_MAX);
  return { records: kept, heard: at };
}

/**
 * Resolve the unresolved record heard at `heard` for `userId`, with its login or `null`. A record that is gone (run out,
 * cleared at a logout) or already resolved is not written again.
 */
export function withResolved(
  records: readonly LaunchRecord[],
  heard: number,
  userId: string,
  loginId: string | null,
): LaunchRecord[] | null {
  const i = records.findIndex((r) => r.heard === heard && r.userId === undefined);
  if (i < 0) {
    return null;
  }
  const next = [...records];
  next[i] = { heard: records[i].heard, host: records[i].host, userId, loginId };
  return next;
}

/**
 * The selection rule (Decision 10, points 3–5). Of the live records that count for the page — the opened host is the
 * page's site, or the record's login is one that matches the page — only the newest by heard time decides. It arms the
 * fill only when it is resolved, for the active account, to a login that matches the page and that upstream's
 * page-load rule may fill. Anything else fills nothing, never an older record's login. Returns that login's id or null.
 */
export function selectLaunchFill(input: LaunchSelectionInput): string | null {
  return selectLaunchRecord(input)?.loginId ?? null;
}

/** What the selection rule reads. */
export type LaunchSelectionInput = {
  records: readonly LaunchRecord[];
  now: number;
  activeUserId: string;
  page: PageSite;
  logins: readonly PageLogin[];
};

/** The same rule, returning the record that arms the fill (its heard time sets the deadline), or null. */
export function selectLaunchRecord(input: LaunchSelectionInput): (LaunchRecord & { loginId: string }) | null {
  const { records, now, activeUserId, page, logins } = input;
  let newest: LaunchRecord | null = null;
  for (const r of records) {
    if (!isLive(r, now)) {
      continue;
    }
    const domain = page.domainOf(r.host);
    const counts =
      (domain != null && page.domains.has(domain)) ||
      (typeof r.loginId === "string" && logins.some((l) => l.id === r.loginId));
    if (counts && (newest == null || r.heard > newest.heard)) {
      newest = r;
    }
  }
  if (newest == null || newest.userId !== activeUserId || typeof newest.loginId !== "string") {
    return null;
  }
  const loginId = newest.loginId;
  const login = logins.find((l) => l.id === loginId);
  return login != null && login.fillsOnPageLoad ? { ...newest, loginId } : null;
}

/** The parts of a collected page the guard reads (upstream's PageDetail / AutofillPageDetails / AutofillField). */
export type GuardPage = {
  details?: {
    url?: string | null;
    fields?: readonly { type?: string | null; disabled?: boolean | null; autoCompleteType?: string | null }[] | null;
  } | null;
};

function originOf(address: string | null | undefined): string | null {
  if (typeof address !== "string") {
    return null;
  }
  try {
    const u = new URL(address);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * The PIN guard (Decision 5): true — withhold this page-load fill from every frame — when any collected frame whose own
 * address is on Kount ID's origin holds an enabled password field without the `current-password` autocomplete token.
 * It can only withhold; a frame whose address does not parse is not Kount ID's.
 */
export function kountIdWithholds(kountIdOrigin: string, pages: readonly GuardPage[]): boolean {
  const origin = originOf(kountIdOrigin);
  if (origin == null) {
    return false;
  }
  return pages.some(
    (page) =>
      originOf(page?.details?.url) === origin &&
      (page.details?.fields ?? []).some(
        (f) =>
          (f?.type ?? "").toLowerCase() === "password" &&
          f.disabled !== true &&
          !(f.autoCompleteType ?? "").toLowerCase().split(/\s+/).includes("current-password"),
      ),
  );
}

/**
 * The two calls patch 0012 makes, as static methods: the class's property names survive minification, so the artefact
 * checker can read Kount ID's origin back from its one use site, `LaunchFill.withholds("<origin>",…)`.
 */
export class LaunchFill {
  static withholds(kountIdOrigin: string, pages: readonly GuardPage[]): boolean {
    return kountIdWithholds(kountIdOrigin, pages);
  }
}
