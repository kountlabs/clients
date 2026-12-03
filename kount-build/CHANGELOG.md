# Changelog — the Kount Protect browser extension

Each build takes the next `+kount.<n>` of its upstream tag (plan Decision 4): the label `<upstream tag>+kount.<n>`, the
manifest `version` `<upstream version>.<n>` (`browser-v2026.10.2+kount.1` → `2026.10.2.1`), the public fork's branch
`kount/<upstream tag>` and tag `<upstream tag>+kount.<n>`. A rebase on a new upstream tag starts again at `+kount.1`; a
rollback build (an older lock rebuilt) takes the next number of the release it replaces, because every store refuses a
lower version.

The TOP entry is what is built. Its heading reads exactly `## <upstream tag>+kount.<n> — candidate` or `— release`,
where `<upstream tag>` is `upstream.lock`'s (`build/changelog.mjs` is its one reader; `build/build.sh` stamps the version
into both manifests from it, and `build/check-artefacts.sh` holds every package to it). A **rollback build** names the
release it replaces and the older lock it rebuilds:
`## <the replaced release's tag>+kount.<next n> — release, rollback to <upstream.lock's older tag>` — for example, with
`browser-v2026.11.0+kount.1` withdrawn and the lock moved back to `browser-v2026.10.2`,
`## browser-v2026.11.0+kount.2 — release, rollback to browser-v2026.10.2` builds the 2026.10.2 source as version
`2026.11.0.2`. The tag after `rollback to` must be the lock's and older than the heading's; its fork branch is
`kount/<that older tag>`, tagged with the heading's label. A `candidate` entry is never kept as a release artefact or uploaded:
`check-artefacts.sh --release` refuses it, and so will the build lane's `publish=true` and the publish lane. Only the
legal check's recorded outcome (plan T3.1) lets T3.6 turn the first candidate into a release. A missing or malformed
entry is refused by every build, and so is a top entry whose store version is not strictly above every earlier `release`
entry's (every store refuses an equal or lower version); earlier `candidate` entries do not count, and every `## `
heading below the top must be an entry.

## browser-v2026.11.0+kount.2 — release

The fill on launch only (`.cursor/plans/plan-platform-kount-protect-operator-items-2026-12-02-extension-fill.md`, Stage C
of the Kount Protect operator items of 2026-12-02; README § The launch-only fill and the PIN guard); the same upstream
`browser-v2026.11.0` = `28b247ac34877882aaef4faea082a9f3bb201114`; manifest version `2026.11.0.2`. The queue is twelve
patches:
- new, 0012 (`fill-on-launch-only`, owning `apps/browser/src/autofill/background/autofill-orchestrator.ts`): a page-load
  fill takes only a login a Kount Protect tile launch armed in the last two minutes — no last-launched or last-used
  fallback (Design Decision 1); for a page-load request it withholds the fill from every frame when a frame on Kount ID's
  origin holds a password field without the `current-password` token (a PIN; Design Decision 5), when the active
  account is no longer the one the login was chosen under (must-handle row 40), or when the records' decision, taken
  again just before the commit and confirmed synchronously with nothing awaited before it, no longer chooses that login
  — the records keep a revision, moved at every launch heard, resolved or cleared and at every change of active
  account, and the commit needs it unchanged, the record inside its two minutes and the same login; the clock is read
  after the decision's waits, so a wait for the vault's unlock never extends the two minutes (round 14 PR-REG-1401,
  round 13 PR-MED-1301, round 12 PR-HIGH-1201). The in-field
  menu, the shortcut and the popup keep upstream's lines.
- the pick hook (`overlay/…/kount/protect-pick.background.ts`): a launch with no `a` is read as "no shared login" and
  marks the person's own login for the opened address — an individual-vault login, on the Kount vault only, waiting for
  an unlock for two minutes at most and only while its account stays the active one — a switch away drops it (Design
  Decisions 3 and 4; round 13 PR-MED-1303); a launch's full address is let go of when it resolves, is pushed out by the
  bound, at a logout or a switch, and at the latest when its two minutes end, with no later event needed — what is
  scheduled holds only the launch's number (round 12 PR-MED-1202, round 13 PR-REG-1302) — except that a resolution
  stalled by a lock or logout before the matcher keeps the launches queued behind it until it returns (accepted, round
  14 PR-MED-1402; README § The pick hook); every accepted launch writes a launch record when it
  is heard — the heard time and the opened host, then the account and the login it resolved to — in the extension's
  session memory, never on disk; a record counts for two minutes and is deleted at the next launch, at any logout or
  with the browser session (Design Decision 10).
- new overlay files: `launch-fill.ts` (the two-minute window, the selection rule and the PIN guard as pure rules),
  `launch-records.ts` (the session store) and `launch-fill.spec.ts`; `build-constants.ts` gains `KOUNT_ID_ORIGIN`
  (production `https://id.kount.com.au`; a proofs build `http://127.0.0.1:8183`, `build/build.sh`), read back by
  `build/check-artefacts.mjs` from its one use site in `background.js`.
- no new permission: the session memory is upstream's `memoryStorageService` under the `storage` permission both
  manifests already declare (README § What upstream does at `browser-v2026.11.0`).
- the store kit's texts (`store/listing-text.md`'s fill bullet, the reviewers' steps, the privacy statement and the
  permission justifications) and the staff notice give the new rule.

Checks on the candidate tree (2026-12-03, the plan's T2.4, again after review round 14): the spec 303 / 303 in 4 files
(the pick hook 106, the launch-only fill 95, the page marker 66, the sign-in 36); the store build's artefact check 0
problems, on packages stamped `2026.11.0.2` from this entry; the browser proofs are the plan's Phase 3.

Checks on the final tree (2026-12-03, the plan's T3.5, locally — the CI lane has no Docker): `apply.sh --check` 12
patches; the spec 303 / 303 in 4 files; the store build's artefact check 0 problems (3 packages) and the proofs build's
0 problems (3 packages); the browser proofs Chromium 39 / 39, Edge 39 / 39, Firefox 35 / 35 on the local Kount vault
image (`vaultwarden-kount:kext-extension-fill`, `1.37.5+kount.3`), again after review round 19's proof fixes; and with
the PIN guard's call removed in a scratch build, exactly the two PIN proofs failing (Chromium 37 / 39, Firefox 33 / 35).
Item 7 (Access's password page) is not in this build: its HTML is awaited (`docs/access-password-menu-2026-12.md`).
The manual checklist's item 1 (Firefox's E1, by hand on the proofs build) passed on 2026-12-03, run by the agent on the
proofs build against the local Kount vault image (Firefox ESR 153.7.0): with the vault locked, the `single` tile opened
the vendor page and filled nothing; after the unlock the page filled `single` after one reload, 23.4 s after the click.
Turned from `candidate` into `release` in PR-B's own pull request on that result (review round 19 PR-MED-1905). The
checklist's items 2 and 3 are at the plan's T6.2.

The proofs' Firefox image is now Firefox ESR `153.8.0esr-1~deb12u1` (2026-12-03, the plan's T4.1a): Debian stopped
serving `153.7.0esr-1~deb12u1` and the build lane's first run for this release (47027311956) failed preparing the proofs
containers. The build itself is unchanged. On a proofs build of the bumped tree against the local Kount vault image:
`BROWSER Firefox 153.8.0`, Firefox 35 / 35; Chromium's and Edge's images did not change and were not re-run.

## browser-v2026.11.0+kount.1 — release

The rebase on upstream `browser-v2026.11.0` = `28b247ac34877882aaef4faea082a9f3bb201114` (published 2026-11-19; README
§ The rebase, Flow 4; the upstream watch's issue #1984); manifest version `2026.11.0.1`.
The queue is the same eleven patches; nothing the Kount build does changed:
- re-cut, upstream moved lines only: 0001 (the two manifests' `version` line beside `short_name`), 0004 (a new upstream
  import beside the Kount one in `runtime.background.ts`), 0009 (upstream re-ordered the `<svg>` attributes of the
  importer's logo; the plain document keeps upstream's new attribute order).
- re-cut by the brand tool: 0002 (`build/tools/brand-messages.mjs`, then the two hand-set messages `extName` and
  `extDesc` as before) — upstream added two translator notes naming "Bitwarden Send" and merged the two "lock and unlock
  together" messages into one; each takes the product name by the tool's rule.
- unchanged, applying as they were: 0003, 0005–0008, 0010, 0011 (upstream changed `cipher.service.ts` and
  `tw-theme.css` outside the patched hunks).
- the name scan: upstream's "Save login" bar script (`notification/bar.js`, unminified) now carries eleven comments from
  the SDK's generated bindings that name Bitwarden; they are sorted into a new allowed class scoped to that file
  (`build/check-artefacts.mjs` `ALLOWED`, 14 classes) — comments nobody is shown.
- the licence texts at the new tag are byte-equal to the old tag's (`build/notice/licence-pins.tsv`, two rows added).

Turned from `candidate` into `release` on 2026-11-20, in the rebase's own pull request, after the checks ran green on
the candidate tree (README § The release recipe, step 1): the spec 158 / 158, the store and proofs builds' artefact
checks 0 problems, the browser proofs Chromium 25 / 25, Edge 25 / 25, Firefox 23 / 23 on the local Kount vault image.
Release record (2026-11-21, the sign-in, lock and look plan's T1.R, on the operator's word in chat — "publish
2026.11.0.1" — after the green dry run): build lane run
[44744039708](https://github.com/kountlabs/kount-platform/actions/runs/44744039708) (`publish=true`, from `main`
`c04d9d375955ec6aef4b9fae9ebb00ce54c2ebe4`, the merge of PR #1985); the packages' sha256 — `kount-protect-chrome.zip`
`d4196211224dbf771c024df82ddcbecacfc3a9bdcba2bafa34bc1292d64084a2`, `kount-protect-edge.zip`
`4c6a617d8d285b2833f1a93af2d4edf3086de2a62f1c8d879601b34ec025cacf`, `kount-protect-firefox.zip`
`05634f4510f618403c6521f49e17d8980829cb929bba87d4d368bddbee5498cf` (the source archive
`e8786ef858f2fd3cf4e3ab83523eeee3c88a4e783fa260566f60d67adba2657e`); the source at
`https://github.com/kountlabs/clients/tree/browser-v2026.11.0+kount.1`, branch `kount/browser-v2026.11.0`, commit
`20bab830edf00086858bd0c5e76caa7fddef5449` (one root commit equal to the source archive), pushed before any upload;
publish lane dry run [44748969902](https://github.com/kountlabs/kount-platform/actions/runs/44748969902), then the upload
[44843846941](https://github.com/kountlabs/kount-platform/actions/runs/44843846941) (`dry_run=false`): the Chrome Web
Store `PENDING_REVIEW`, addons.mozilla.org version 2026.11.0.1 created with the source archive, Edge not offered
(skipped). The manual checklist's item 2 (a real "Sign in with Kount ID" with no e-mail, back to an unlocked vault)
PASSED in Chrome and Firefox on these packages against production's vault `1.37.5+kount.3` (the operator, 2026-11-21).

## browser-v2026.10.2+kount.2 — release

The second Kount build of upstream `browser-v2026.10.2` (`.cursor/plans/plan-platform-kount-protect-sign-in-lock-and-look.md`
Phase 1, release group PR-A); manifest version `2026.10.2.2`. The lock does not move (T1.0: no stable tag above it).
- the page marker (Decisions 5, 6): `content/kount-protect-marker.js`, registered by the background for Protect's
  host and run in Protect tabs already open — `data-kp-ext` on Protect's exact origin only (`v1`, then `signed-out`, `locked`
  or `unlocked`, and `quick-unlock`); 0003 (the bundle entry, its `tsconfig.build.json` line) and 0007 (the
  registration beside the pick hook) re-cut; the overlay's `kount-environment.ts` and `protect-marker*`. No manifest
  change, no new permission.
- the Kount look, B · Navy header (Decision 9): the new 0011.
- the sign-in (Decision 1; T1.2 chose (a) after the rehearsal `docs/sso-rehearsal-2026-11-18.md`): in a Kount
  environment "Sign in with Kount ID" with no e-mail box (the fixed identifier `kount`) and the link "Use e-mail and
  master password"; the hand-off and the return re-checked against the environment in force; any other server keeps
  upstream's screen. 0005 re-cut (four upstream files), 0002 re-cut (three added messages), the overlay's
  `kount-sign-in.ts`.

Turned from `candidate` into `release` on 2026-11-19, in release group PR-A's pull request (PR #1952), with T1.3–T1.7
green on the final tree (README § The release recipe, step 1). Its accepted residuals are in README § Accepted residuals.
Never submitted: the rebase `browser-v2026.11.0+kount.1` (above) carries the same patches and was released in its place
(the operator's choice, 2026-11-21 — one store review instead of two, inside the 7-day rule for upstream
`browser-v2026.11.0`).

## browser-v2026.10.2+kount.1 — release

The first Kount release entry (plan T3.6), built for the stores and not yet published (T4.2). Turned from `candidate`
into `release` on 2026-11-12, after the legal check's
outcome was recorded (plan T3.1; `docs/licence-facts.md` § Outcome of the legal check). Upstream `bitwarden/clients`
`browser-v2026.10.2` = `a540dcdb74db44fd90d20d721ef91a7225d5a34f`, still the newest stable browser release when T3.6
re-read the tags on 2026-11-12, so the lock did not move; manifest version `2026.10.2.1`. The patch queue — the README's
patch table:
- the brand: 0001–0003, 0009, 0010 and the icons. The About line is the approved attribution wording; Firefox's lowest
  version is 140.0; Chrome and Edge no longer request the side panel.
- the presets: 0004–0006.
- the pick hook: 0007, with the overlay's `apps/browser/src/kount/`.
- the launch cache patch: 0008.

The GPL-3.0 notices and the source archive (plan T3.9) ship with the packages.

Release record (T4.1, 2026-11-14, the composer on the operator's word): build lane run
[43509758714](https://github.com/kountlabs/kount-platform/actions/runs/43509758714) (`publish=true`, from `main`
`4b12cadb1b0c317b8bc2b63d4b980abc6edcd467`); the packages' sha256 — `kount-protect-chrome.zip`
`78d90a91505e5a1ea189dfda5dedb7a647af1bd142e0c972a538cd02117553ec`, `kount-protect-edge.zip`
`2811582066ee1de0c40099c5d39fc798032e9bfb5ea6d22f82311ea114b09b4f`, `kount-protect-firefox.zip`
`042fce4f763124f8dbe4565827215a68b6eda619ba7470eb70597ef4bd7e9f46` (the source archive
`323bcc822501f38b563a8acd806366d6eac90102517ee9083a865fc2b731fc52`); the source at
`https://github.com/kountlabs/clients/tree/browser-v2026.10.2+kount.1`, branch `kount/browser-v2026.10.2`, commit
`cea92fa4803b14c3deb4dfa3aa27010e6c946690` (one root commit equal to the source archive).
