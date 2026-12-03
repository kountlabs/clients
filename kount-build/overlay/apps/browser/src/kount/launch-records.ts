// The launch records' store (the extension-fill plan, Design Decision 10, point 2): one list in the extension's session
// memory — upstream's `memoryStorageService`, which is the browser's session storage area in Chrome and Edge (it
// survives a restart of the background worker, is never written to disk and ends with the browser session) and the
// persistent background page's own memory in Firefox. No new permission: the storage permission is already declared.
// The pick hook writes it; patch 0012 reads it through `decide` and confirms the decision with `stillDecides`, with no
// wait between that and the fill's commit. Before the bootstrap binds it, it reads as empty, so nothing fills. It opens
// no connection and logs nothing.
import { firstValueFrom, Observable } from "rxjs";

import { Utils } from "@bitwarden/common/platform/misc/utils";
import { CipherType } from "@bitwarden/common/vault/enums";

import {
  asRecord,
  isLive,
  LaunchRecord,
  PageLogin,
  selectLaunchRecord,
  withHeard,
  withResolved,
} from "./launch-fill";

/** The one key the records are kept under. */
export const LAUNCH_RECORDS_KEY = "kountLaunchRecords";

/** The part of upstream's AbstractStorageService the store uses. */
export type SessionMemory = {
  get<T>(key: string): Promise<T>;
  save<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
};

/** A heard launch's handle: its record's heard time, and the clear it was heard after. */
export type HeardKey = { heard: number; epoch: number };

/** The page's site by upstream's default address rule, bound at the bootstrap (`Utils.getDomain`, equivalent domains). */
export type SiteRule = {
  domainOf(address: string): string | null;
  equivalentDomains(address: string): Promise<ReadonlySet<string>>;
};

/** The part of upstream's DomainSettingsService the site rule reads. */
export type DomainSettings = { getUrlEquivalentDomains(url: string): Observable<Set<string>> };

/** Upstream's own rule for a site: the base domain (`Utils.getDomain`) and the account's equivalent domains. */
export function siteRule(domains: DomainSettings): SiteRule {
  return {
    domainOf: (address) => Utils.getDomain(address) ?? null,
    equivalentDomains: async (address) => (await firstValueFrom(domains.getUrlEquivalentDomains(address))) ?? new Set(),
  };
}

/** A login as upstream's decrypted view carries the parts the rule reads. */
export type CandidateLogin = {
  id: string;
  type?: number;
  login?: { autofillOnPageLoad?: boolean | null } | null;
};

/**
 * A page-load decision (patch 0012): the login, the heard time of the record that armed it, and the store's revision
 * taken before the records were read.
 */
export type LaunchDecision<C> = { login: C; heard: number; revision: number };

export class LaunchRecords {
  private memory: SessionMemory | null = null;
  private site: SiteRule | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  /** Bumped by every clear, so a launch heard before a logout never writes after it. */
  private epoch = 0;
  /**
   * Bumped the moment a write, a completion or a clear is ASKED for (not when it lands), and at every change of the
   * active account (the pick hook reports it): a decision read before a bump may be stale.
   */
  private rev = 0;

  bind(memory: SessionMemory, site: SiteRule): void {
    this.memory = memory;
    this.site = site;
  }

  /** The store's revision now (synchronous). */
  get revision(): number {
    return this.rev;
  }

  /** The active account changed: every decision read before now is stale. */
  accountChanged(): void {
    this.rev++;
  }

  /** The kept records, read in turn behind every write and clear asked for before. */
  read(): Promise<LaunchRecord[]> {
    return this.serial(() => this.load());
  }

  /** The kept records, each read back whole; anything else in the slot reads as nothing. */
  private async load(): Promise<LaunchRecord[]> {
    if (this.memory == null) {
      return [];
    }
    let value: unknown;
    try {
      value = await this.memory.get<unknown>(LAUNCH_RECORDS_KEY);
    } catch {
      return [];
    }
    return Array.isArray(value) ? value.map(asRecord).filter((r): r is LaunchRecord => r != null) : [];
  }

  /** Write a launch's record when it is heard; resolves to its handle, or null when nothing could be written. */
  heard(at: number, host: string, now: number): Promise<HeardKey | null> {
    this.rev++;
    return this.serial(async () => {
      if (this.memory == null) {
        return null;
      }
      const epoch = this.epoch;
      const next = withHeard(await this.load(), at, host, now);
      await this.memory.save(LAUNCH_RECORDS_KEY, next.records);
      return { heard: next.heard, epoch };
    });
  }

  /** Complete a heard launch's record with the account it was resolved for and its login, or null for "no login". */
  resolved(key: HeardKey, userId: string, loginId: string | null): Promise<void> {
    this.rev++;
    return this.serial(async () => {
      if (this.memory == null || key.epoch !== this.epoch) {
        return;
      }
      const next = withResolved(await this.load(), key.heard, userId, loginId);
      if (next != null) {
        await this.memory.save(LAUNCH_RECORDS_KEY, next);
      }
    });
  }

  /** At any logout: every record goes, and nothing heard before it writes after it. */
  clear(): Promise<void> {
    this.epoch++;
    this.rev++;
    return this.serial(async () => {
      if (this.memory != null) {
        await this.memory.remove(LAUNCH_RECORDS_KEY);
      }
    });
  }

  /** {@link decide}'s login alone, for a caller that does not commit a fill on it. */
  async select<C extends CandidateLogin>(
    pageUrl: string,
    activeUserId: string,
    now: number | (() => number),
    logins: readonly C[],
    fillOnPageLoadDefault: boolean,
  ): Promise<C | undefined> {
    const clock = typeof now === "number" ? () => now : now;
    return (await this.decide(pageUrl, activeUserId, clock, logins, fillOnPageLoadDefault))?.login;
  }

  /**
   * Patch 0012's page-load decision: the login a tile launch armed for this page, or undefined (Design Decision 1),
   * with the heard time of the record that armed it and the revision taken before the records were read. `logins` are
   * upstream's own matches for the page (`getAllDecryptedForUrl`); `fillOnPageLoadDefault` is upstream's per-item
   * default, read the way upstream's page-load filter reads it (cipher.service.ts `getCipherForUrl`). The clock is read
   * after every wait, so no wait counts as time inside the two minutes.
   */
  async decide<C extends CandidateLogin>(
    pageUrl: string,
    activeUserId: string,
    clock: () => number,
    logins: readonly C[],
    fillOnPageLoadDefault: boolean,
  ): Promise<LaunchDecision<C> | undefined> {
    const site = this.site;
    if (site == null) {
      return undefined;
    }
    // The revision before the read: a write asked for before it is in the read (the store reads in turn behind it, so
    // a fill after a logout sees the logout); one asked for after it moves the revision.
    const revision = this.rev;
    const records = await this.read();
    if (records.length === 0) {
      return undefined;
    }
    const own = site.domainOf(pageUrl);
    const domains = new Set(await site.equivalentDomains(pageUrl));
    if (own != null) {
      domains.add(own);
    }
    const pageLogins: PageLogin[] = logins
      .filter((c) => c.type === CipherType.Login && c.login != null)
      .map((c) => ({
        id: c.id,
        fillsOnPageLoad:
          c.login!.autofillOnPageLoad === true ||
          (c.login!.autofillOnPageLoad == null && fillOnPageLoadDefault !== false),
      }));
    const record = selectLaunchRecord({
      records,
      now: clock(),
      activeUserId,
      page: { domains, domainOf: (host) => site.domainOf(`https://${host}`) },
      logins: pageLogins,
    });
    const login = record == null ? undefined : logins.find((c) => c.id === record.loginId);
    return login == null || record == null ? undefined : { login, heard: record.heard, revision };
  }

  /**
   * Synchronous, for the moment just before a page-load fill commits: nothing was asked of the store and the active
   * account did not change since `decision` was read, its record is still inside its two minutes at `now`, and it chose
   * `loginId`. Anything else, or no decision, withholds.
   */
  stillDecides(decision: LaunchDecision<CandidateLogin> | undefined, loginId: string, now: number): boolean {
    return (
      decision != null &&
      decision.revision === this.rev &&
      decision.login.id === loginId &&
      isLive({ heard: decision.heard, host: "-" }, now)
    );
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work);
    this.chain = run.catch((): null => null);
    return run;
  }
}

/** The one store the background holds: the pick hook writes it, patch 0012 reads it. */
export const launchRecords = new LaunchRecords();
