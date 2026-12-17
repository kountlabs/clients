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

## browser-v2026.11.2+kount.1 — release

The rebase on upstream `browser-v2026.11.2` = `61d70e5541e3db02d7a426dceede0a4a4f25c8d0` (published 2026-12-17; README
§ The rebase, Flow 4; the upstream watch's issue #1984); manifest version `2026.11.2.1`.
Upstream `browser-v2026.11.2` is a hotfix release (version bump + cipher decrypt fixes in `cipher.service.ts` outside
`updateLastLaunchedDate`); the queue is the same twelve patches and nothing the Kount build does changed:
- re-cut, upstream moved lines only:
  - `0001-brand-manifest`: `version` `"2026.11.2"` context line in `apps/browser/src/manifest.json` and `manifest.v3.json`.
- unchanged, applying as they were: `0002`–`0012` (upstream changed `libs/common/src/vault/services/cipher.service.ts` outside `0008`'s hunk).
- the licence texts at the new tag are byte-equal to the old tag's (`build/notice/licence-pins.tsv`, two rows added).
- store kit source tag links updated to `browser-v2026.11.2+kount.1` (`store/listing-text.md`, `store/addons-mozilla-org.md`, `store/chrome-web-store.md`).

Turned from `candidate` into `release` on 2026-12-18, in the rebase's own pull request, after all automated checks ran
green on the candidate tree (README § The release recipe, step 1):
- `apply.sh --check`: 12 patches, 13 overlay files, 27 assets (`APPLY_CHECK_OK`).
- `build.sh --test`: store build `2026.11.2.1` (`chrome`, `edge`, `firefox`), Jest spec 305 / 305 in 4 suites
  (`protect-pick.background.spec.ts` 106, `launch-fill.spec.ts` 97, `protect-marker.spec.ts` 66, `kount-sign-in.spec.ts` 36).
- `check-artefacts.sh` on store build: 3 packages checked, 0 problems (251 product-name hits in 14 allowed classes);
  `store/check-kit.mjs` on store build: `KIT_OK build=yes`.
- `build.sh --proofs --label kount` + `check-artefacts.sh --proofs`: 3 packages checked, 0 problems.
- Browser proofs on the local Kount vault image (`vaultwarden-kount:kext-extension-fill`, covering manual checklist item 5):
  Chromium (`Chrome/156.0.8078.80`) 39 / 39, Edge (`Edg/157.0.4341.46`) 39 / 39, Firefox (`Firefox 153.9.0`) 35 / 35.
- Offline tests: `lanes.test.mjs` 481 / 481, `apply-guard.test.mjs` 40 / 40, `check-artefacts.test.mjs` 581 / 581,
  `check-proofs.test.mjs` 30 / 30, `run-proofs.test.mjs` 31 / 31, `store/check-kit.test.mjs` 120 / 120,
  `watch.sh --check-record` `RECORD_OK rows=9`.
- Manual checklist items still owed by the operator: item 1 (Firefox's E1 locked-vault single login), item 2 (a real
  Kount ID sign-in in each browser against production's vault), item 3 (post-publish store-install check), and item 6's
  Firefox locked-vault own-login check.

## browser-v2026.11.1+kount.1 — release

The rebase on upstream `browser-v2026.11.1` = `18917c0e7b189e7231d073c6b28e4a3de3d212cb` (published 2026-12-10; README
§ The rebase, Flow 4; the upstream watch's issue #1984); manifest version `2026.11.1.1`.
The queue is the same twelve patches; two operator decisions (2026-12-13) and three upstream shifts at `browser-v2026.11.1`:
- re-cut, upstream moved lines or refactored:
  - `0001-brand-manifest`: `version` `"2026.11.1"`; kept upstream's Firefox `strict_min_version` bump to `"141.0"` (PR #24780 dropped `core-js` polyfills in Firefox, requiring native `Symbol.dispose`; above Mozilla's `140.0` consent floor), updating `FIREFOX_MIN_VERSION` in `build/check-artefacts.mjs`, tests, and docs.
  - `0002-brand-messages`: re-run by `build/tools/brand-messages.mjs` (155 lines changed, 5 site rewrites, 10 lines keeping another product's name, 3 added messages) with hand-set `extName` and `extDesc` restored.
  - `0003-english-only`: excluded upstream's new `popup/images/premium` copy pattern (Bitwarden Premium TOTP upgrade-nudge PNGs carrying Amazon/Facebook/Gmail logos — unreachable on Kount's vault, which serves every user as premium; operator decision, 2026-12-13).
  - `0004-first-install`: shifted imports in `runtime.background.ts`.
  - `0005-preset-sso-primary`: context shift in `login.component.html` (upstream added comment and `[readonly]` on email input); updated `SsoUrlService` import in `overlay/…/kount/kount-sign-in.spec.ts` (`@bitwarden/common/auth/sso-login`).
  - `0008-launch-clears-sorted-cache`: upstream simplified `updateLastLaunchedDate` in `cipher.service.ts`; `this.clearSortedCiphers()` stays right after `localDataState(userId).update(…)`.
  - `0009-brand-logo`: added `libs/assets/src/svg/svgs/bitwarden-icon.ts` (now bundled via upstream's import-confirmation screen) with Kount Protect's mark (`build/tools/kount-mark.cjs`).
  - `0012-fill-on-launch-only` (E17 — upstream moved `autofill-orchestrator.ts` to `apps/browser/src/autofill/orchestration/default-orchestrator.ts` and replaced `CipherService` with `FillCipherPolicy`, PR #24615): routed `decideLaunchFill` through `this.fillCipherPolicy.ciphersForUrl(tabUrl, userId, CipherUse.AutomaticFill)` (operator decision, 2026-12-13); narrowed `autofill.service.ts` and `abstractions/autofill.service.ts` to import from `orchestration/types` and `orchestration/utils` directly rather than the `orchestration` barrel so unminified content scripts never bundle the orchestrator or `FillCipherPolicy`; updated `overlay/…/kount/launch-fill.spec.ts`.
- unchanged, applying as they were: `0006`, `0007`, `0010`, `0011`.
- upstream lazy-loaded the popup app chunk (`popup/main.ts` → `assets/popup/app.js`): updated `SITE_OWNERS.sso`, `ABOUT_OUTPUT`, and the Webmapper `ALLOWED` rule in `build/check-artefacts.mjs` (plus tests and README).
- upstream added auto-submit on PIN completion (`tryPinWhenComplete`): updated `conformance/browser/lib.cjs` (`unlockWithPin`) so browser proofs handle automatic navigation off the lock screen.
- the licence texts at the new tag are byte-equal to the old tag's (`build/notice/licence-pins.tsv`, two rows added).

Turned from `candidate` into `release` on 2026-12-13, in the rebase's own pull request (PR #2467), after the automated
checks ran green on the candidate tree (README § The release recipe, step 1, and the daily pickup Stage 1 contract):
- candidate tree before promotion in `b9b733bf0`: `apply.sh --check` 12 patches, the spec 303 / 303 in 4 suites, store build
  artefact check 0 problems (3 packages, 14 allowed classes, `store/check-kit.mjs` `KIT_OK build=yes`), proofs build
  artefact check 0 problems (3 packages), browser proofs Chromium 39 / 39, Edge 39 / 39, Firefox 35 / 35 on the local
  Kount vault image (`vaultwarden-kount:kext-extension-fill`, covering manual checklist item 5), and all offline tests
  (`lanes.test.mjs` 481 / 481, `apply-guard.test.mjs` 40 / 40, `check-artefacts.test.mjs` 581 / 581,
  `check-proofs.test.mjs` 30 / 30, `run-proofs.test.mjs` 31 / 31, `store/check-kit.test.mjs` 120 / 120,
  `watch.sh --check-record` `RECORD_OK rows=7`).
- post-peer-review updates (adding 2 real `DefaultFillCipherPolicy` integration cases, `logService.error` assertions,
  checked source-index helper in `launch-fill.spec.ts`, bounded `unlockWithPin` fallback in `lib.cjs`, store-kit tag
  and doc updates): re-verified with `build.sh --test` (4 / 4 suites, 305 / 305 tests), `check-artefacts.sh --release`
  (3 packages checked, 0 problems), `store/check-kit.mjs` (`KIT_OK build=yes`), `store/check-kit.test.mjs` (120 / 120),
  `watch.sh --check-record` (`RECORD_OK rows=7`), and Chromium proofs re-run on the revised `lib.cjs` (39 / 39 on
  `vaultwarden-kount:kext-extension-fill`; Edge and Firefox unchanged on the same proofs packages).
- manual checklist items still owed by the operator (verified before/after store submission):
  item 1 (Firefox E1 locked-vault single login), item 2 (real Kount ID sign-in in each browser against production's
  vault), item 3 (post-publish store-install check), and item 6's Firefox locked-vault own-login check.
- separate follow-up outside `apps/kount-extension/` (coordinated with `2026.11.1.1` going live on addons.mozilla.org):
  bump `FIREFOX_MIN` from `140` to `141` in `apps/kount-protect/src/render/pages/tiles.ts` (plus its tests,
  `apps/kount-protect/README.md`, and `infra/kount-protect/README.md`).

Release record (2026-12-13, on the operator's word in chat — "publish 2026.11.1.1" — after the green dry run): build
lane run [49053548174](https://github.com/kountlabs/kount-platform/actions/runs/49053548174) (`publish=true`, from
`main` `a7a78fd95`, the merge of PR #2467); the packages' sha256 — `kount-protect-chrome.zip`
`b0413bf177f4654326567288a7cac84531f72d49d43deb532135e7f97b266621`, `kount-protect-edge.zip`
`5ff09d3b8e90b351aaf5bfbf654a2fc80427e6cc79691c9f941ca36b88823a4e`, `kount-protect-firefox.zip`
`5b6f7e35c5d92e2a4a77c39a920b3c28868a0ed6667cd1132337787f8ec88d53` (the source archive
`2d4b007f1f4e45ae3cd09994088e94d937a2e68308d719d97f03d117b885d745`); the source at
`https://github.com/kountlabs/clients/tree/browser-v2026.11.1+kount.1`, branch `kount/browser-v2026.11.1`, commit
`7559370` (tag object `eeadb71e`; its tree equal to the source archive), pushed before any upload; publish lane dry run
[49056718295](https://github.com/kountlabs/kount-platform/actions/runs/49056718295), then the upload
[49057715355](https://github.com/kountlabs/kount-platform/actions/runs/49057715355) (`dry_run=false`): Chrome Web
Store accepted (`2026-12-13`), Edge Add-ons not offered (skipped), and addons.mozilla.org accepted (`2026-12-13`).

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

The proofs' Firefox image moved again, to Firefox ESR `153.9.0esr-1~deb12u1` (2026-12-12,
`.cursor/plans/plan-platform-kadence-global-todo-follow-ups.md` T1.1): Debian stopped serving `153.8.0esr-1~deb12u1`.
Proofs only: no package changes and nothing is released. The image builds and reports Firefox 153.9.0. The browser
proofs passed on it in the build lane (2026-12-12, that plan's T4.0): run
[48915462121](https://github.com/kountlabs/kount-platform/actions/runs/48915462121) from `main` `3d0e52582`
(`publish=false`, so no package was kept), "Browser proofs (firefox): 35 of 35 passed."

Release record (2026-12-03, the plan's T4.2–T4.6, the composer on the operator's word in chat — "publish 2026.11.0.2"
— after the green dry run): build lane run
[47038354237](https://github.com/kountlabs/kount-platform/actions/runs/47038354237) (`publish=true`, from `main`
`5df106b65`, the merge of PR #2246; an earlier run, 47027311956, failed only on the withdrawn Firefox pin); the packages'
sha256 — `kount-protect-chrome.zip` `cc77637cc69f24d562950422c050f46f8c4b415a8e8e7cd8862681f96b70c189`,
`kount-protect-edge.zip` `ee4a3f9db8558b073100b212835dadbed32ff28b3974266bea0bd63d55bf10dc`, `kount-protect-firefox.zip`
`0bedb13792b67a153472491868f218df6ed3d0683d487534b40c4b8587c35430` (the source archive
`3882883ae7b9c1e0405605bc0c473e81e09d9e56325d713b4ed91f562b9c53ab`); the source at
`https://github.com/kountlabs/clients/tree/browser-v2026.11.0+kount.2`, branch `kount/browser-v2026.11.0`, commit
`27781cb` (the branch moved from `20bab83`; tag object `709a034d`; its tree equal to the source archive), pushed before
any upload; publish lane dry run [47043124424](https://github.com/kountlabs/kount-platform/actions/runs/47043124424), then
the upload [47048182746](https://github.com/kountlabs/kount-platform/actions/runs/47048182746) (`dry_run=false`): the
Chrome Web Store accepted, Edge not offered (skipped), and addons.mozilla.org refused with HTTP 403 — its Add-on
Distribution Agreement had to be accepted again — so the run ended red for it. Firefox was finished by hand from the
same build (README § When a store's upload fails part way): the agreement accepted, the build's
`kount-protect-firefox.zip` uploaded (`SHA256SUMS` OK, `check-artefacts.sh --release` 0 problems, AMO's validation 0
errors), with the source archive, as version 6801689 on 2026-12-03; AMO approved it and offered `2026.11.0.2` the same
day.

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
The Chrome Web Store's approval: its update check offered `2026.11.0.1` when read on 2026-12-03 (the extension fill
plan's T4.1); the approval date itself was not read.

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
