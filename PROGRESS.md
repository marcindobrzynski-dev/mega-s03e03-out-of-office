# Progress — out-of-office runner

Pointer file. The route is `plans/2026-12-16_out-of-office-runner-plan.md`; decisions are `decisions/harness/`; the code is the source of truth.

## M1 — one issue by hand
- [x] 1. Verdict schema + `claude -p` dry run — navigated
- [x] 2. Prompt building + skill wiring — delegated
- [x] 3. Deploy the starter, record the live address — delegated

## M2 — loop and delivery
- [x] 4. State function `issues + shiplog -> action` — navigated
- [x] 5. Tracker client + ship line formatter — delegated
- [ ] 6. Delivery path: test, deploy, live check, commit — navigated
  - [x] 6.1 `runner/deliver.js` delivery pipeline — navigated
  - [x] 6.1a Groundwork for the `runner/work.js` loop: escaped prompt data, `previousFailure`, agent timeout, shared `runCommand`, `isRepoClean` — navigated
  - [x] 6.2a Groundwork: `success`/`patchPath`, `discardAttempt`, `{id}` in the live check, tracker timeout — delegated
  - [ ] 6.2b One issue: `runner/record.js` + `runner/work.js` — navigated
  - [ ] 6.2c Loop and entry point: `runner/loop.js` + `runner/main.js` — navigated
- [ ] 7. Fake tracker + end-to-end run — delegated

## M3 — the round
- [ ] 8. Start, open, claim — navigated

## Gate verdicts
- Plan: accepted — three milestones and roles as proposed; state derived from the tracker, no local queue; `GET /incidents` sort left for an issue; machine sleep is off.
- Slice 1: accepted — Zod 4.6.7 is the single schema source (`runner/verdict.js`, JSON Schema via `z.toJSONSchema`, `$schema` removed); flat object, `record`/`liveCheck` optional, cross-field rules in `.superRefine`; `liveCheck = { path, expectStatus, expectBodyIncludes, describe }`; unknown keys stripped. Dry run: `subtype: success`, verdict `shipped`, `validateVerdict: ok`; `npm test` 6/6.
- Slice 2: accepted — `buildAgentPrompt({ issue, records })` in `runner/prompt.js`, sections as constants (persona, goal, working principles, skill pointer, data); no verbs or path literals in the prompt (schema/runner are the source); data in `<issue>`/`<records>`, records as `{ id, status, text }`; `.claude/skills` symlinked to `.agents/skills`; HD-03 adds `Skill` + `--setting-sources project` (without `Skill` no skills are visible). `npm test` 10/10; dry run on `issue-answered.json`: `shipped`, record 0007 `accepted`, structural liveCheck (R3 closed).
- Slice 3: accepted — starter deployed unchanged (`npm run deploy`, version `fa4531fd`). Live address: https://sched-prod-api-production.marcindobrzynski-dev.workers.dev. `GET /nope` → 404 JSON over https; `GET /incidents` → 500/1101 (no `FEED_URL` in production) — healthy `/incidents` unverified, moved to slice 8.
- Slice 4: accepted — `runner/state.js` `decideActions({ issues, shiplog }, { onInvalidLine })` -> `[{ n, action, reason }]` oldest first (`openedAt`, then `n`), `action` = `pickup | work | waitOwner | skip`; `runner/shipline.js` `parseShiplog` -> `Map<n, verb>`, newest line wins, unparseable lines to `onInvalidLine` (default stderr); `/answer` = owner comment matching `^\s*/answer\s+(\d+)\b`, newer than the agent's last entry; `closed` ignored, the ship line decides. TDD: red on missing modules, mutation (drop `by === "owner"`) caught; `npm test` 27/27.
- Slice 5: accepted — `runner/verbs.js` `VERBS` imported by `verdict.js` and `shipline.js` (no verdict -> shipline import); `formatShipLine({ n, verb, live, risks })` throws on input outside the format, `live: true` for asked/declined/closed, or a risk not `#<n> <reader>` / containing `;` or a line break; risks joined with `"; "` (a prediction: AGENTS.md shows no separator); `runner/tracker.js` `createTrackerClient({ baseUrl, token, fetch })`, no retries, refusal -> `TrackerError { status, message }` (full message, raw body fallback), network errors pass through; `listIssues`/`listRecords` return the whole body, `getShiplog` the text; env (`TRACKER_URL`, `TRACKER_TOKEN`) read in the slice 6 entry point. Mutations caught: ✓/✗ swap, `;` allowed in risks, no `Authorization`, no `!response.ok` throw; `npm test` 37/37.

- Slice 6.1: accepted — `runner/deliver.js` `createDeliveryPipeline({ repo, liveBaseUrl, run, fetch })` -> `deliver({ issue, verdict, attempt })` -> `{ live, reason }`, no tracker calls; order `changedPaths` -> `checkScope` (any path outside `src/`, `test/`, `contract/api.md` fails the whole attempt) -> `node --test` (2 min) -> deploy only when `src/` changed (`node node_modules/wrangler/bin/wrangler.js deploy --env production`, 2.5 min, no npm, no shell: `npm.cmd` without a shell is `EINVAL`) -> `runLiveCheck` (agent `liveCheck` + exact `/incidents` fields, skipped when `contract/api.md` changed; `buildLiveUrl` refuses another origin, W1 closed) -> commit `#<n> <verb>: <title>` + body `Files:`/`Live check:`; empty diff = live check only, no failure (restart after commit); failure -> `.runner-logs/attempts/<n>-<attempt>.{patch,md}`, `git restore --source=HEAD`, one redeploy of HEAD when a deploy started; `waiting` runs the whole path and is never live (also rejected by `formatShipLine`); timeouts via `AbortSignal.timeout`. Mutations caught: red test no longer blocks deploy, waiting returned live. `npm test` 55/55; real run in a worktree: deploy `b95adc0b`, `/incidents` 500, redeploy HEAD `c92cbc4a`, `live: false`.
- Slice 6.1a: accepted — `runCommand` (`runner/command.js`) is the only spawn in the runner: optional `input`, stdin always closed (EOF), resolves `{ code, signal, stdout, stderr }`; `runAgent` validates its result with a single throw, 10 min timeout, non-zero exit is an error even with JSON on stdout; `<` in prompt data escaped as `\u003c`, optional `previousFailure` section; `isRepoClean` and `previousFailure` get their caller in 6.2. Mutations caught: no `stdin.end`, exit code ignored. `npm test` 71/71. Real dry run on `issue-additive.json` after a new login: `subtype: success`, verdict `shipped`, `validateVerdict: ok`, 31 s. Not verified: a real deploy, see Open.
- Slice 6.2 architecture: accepted — `main.js` -> `loop.js` (`createLoop(deps)` -> `tick()`, next tick by `setTimeout` 30 s after the previous one ends, one work slot checked before the tracker is read) -> `work.js` (`workIssue(issue, deps)`, plain function, two attempts) -> `record.js` (`prepareRecord({ issue, records, text })` -> `{ id, text }`: one record per issue found by its `issue:` field, new number = highest on the tracker + 1, at least `0007`). Second failure = `declined · live: ✗` + ❌ comment with the reason. `claude` failure stops the runner (HD-08). Push after every commit on `round-test`, never `main` (HD-02). `waiting` is only a verb: the loop skips it and prints nothing. Write order: `asked` = record, label, comment, ship line; other verbs = ship line, comment, close (`closed` only), so a crash after `/answer` cannot leave the issue waiting forever; an `accepted` record is saved once, before the deploy; writes that fail after a deploy are retried without the agent. `main.js` removes `TRACKER_TOKEN` from `process.env` after reading it (child processes inherit env).
- Slice 6.2a: accepted — `createDeliveryPipeline` returns `{ deliver, discardAttempt }`; `deliver` -> `{ success, live, reason, patchPath }` (`waiting` = success, not live); `discardAttempt` saves the patch and restores HEAD without a deploy, rejects when cleanup fails; `{id}` in `liveCheck.path` = first id from live `/incidents`, empty list fails; tracker calls time out after 15 s with fetch's `TimeoutError`. The navigator removed a test that only asserted schema description text. Mutations caught: waiting as a failure, `{id}` not replaced, no `signal`. `npm test` 87/87; no real deploy.

## Open
- Slice 6.2b (from 6.2a): a timed-out POST may have been stored, so a retry can duplicate a comment; `deliver` can leave a dirty tree when `git status` or cleanup fails, so check `isRepoClean` before each attempt.
- Unverified (from 6.2a): the live check is one request right after the deploy; if Cloudflare briefly serves the old version, a good change fails. Watch the next real deploy.
- Known limits (from 6.2a): `{id}` works only in `liveCheck.path`, not in `expectBodyIncludes`; a staged rename makes `git add` of the old path fail (the agent has no shell, so not expected).
- Tests missing (from the 6.1a review): `runCommand` with a missing executable and with a child that exits before reading a large input (both checked by hand); any `<` in a nested issue field is escaped.
- Slice 6.2b: what `work.js` does when `formatShipLine` throws on a model risk after the deploy (strip the risk vs post without risks). Deferred by the lead: no risk pattern in the verdict schema until the round shows how several risks are separated.
- Deferred (owner: not a production app): `reason` may carry a 2000-char tail of a Cloudflare error page, incl. the caller's IP — filter before posting it to the tracker if that changes.
- Unverified: a Windows timeout kills only the direct `node` child; wrangler's own children may survive.
- Unverified (from 6.1a): `runCommand` now always closes the child's stdin, so `wrangler deploy` gets EOF; check it on the next approved real deploy.
- Slice 8 (unverified until the round): the real tracker answers refusals as JSON `message`; how the course parser splits several risks.
- Loop (slice 6.2c): pickups must not wait for a running `claude -p` (5-minute pickup rule); print `waitOwner` as `❓ waiting for you: #N` (HD-07).
- Slice 4 edge: an issue with a ship line but no agent thread entry gets `pickup` (plan order); should not happen since the runner comments first.
- Slice 6.2 (from slice 1 review; W1 closed in 6.1): report cross-field errors even when the shape fails (W2); keep `PROD_ADMIN_TOKEN` out of `comment`/`record` (W3); timeout on `claude` (in 6.1a). `claude` exit 1 with JSON stdout stays an error (decided in 6.1a) and stops the runner (HD-08).
- Slice 6.2 (from slice 2): a structural liveCheck like `"team"` fails on an empty feed; confirm the `Skill` call via `stream-json`; agent leaks skill jargon ("P2") into requester comments.
- Slice 6/8: `FEED_URL` is a top-level var not inherited by `env.production`; choose `[env.production.vars]` vs `--var FEED_URL:<url>` when the round hands the feed URL.
- Slice 8: `claude` login expired during slice 1 and again on 2026-12-26 (exit 1, JSON with `is_error: true`); decide `claude auth login` before the round vs `claude setup-token` + `CLAUDE_CODE_OAUTH_TOKEN`.

## Next
Brief for slice 6.2b — one issue: `runner/record.js` (`prepareRecord`) and `runner/work.js` (`workIssue`: prompt -> agent -> validate -> record -> `deliver` -> tracker writes -> ship line, two attempts) (navigated).
