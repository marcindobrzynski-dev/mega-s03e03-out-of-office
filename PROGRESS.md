# Progress — out-of-office runner

Pointer file. The route is `plans/2026-12-16_out-of-office-runner-plan.md`; decisions are `decisions/harness/`; the code is the source of truth.

## M1 — one issue by hand
- [x] 1. Verdict schema + `claude -p` dry run — navigated
- [ ] 2. Prompt building + skill wiring — delegated
- [ ] 3. Deploy the starter, record the live address — delegated

## M2 — loop and delivery
- [ ] 4. State function `issues + shiplog -> action` — navigated
- [ ] 5. Tracker client + ship line formatter — delegated
- [ ] 6. Delivery path: test, deploy, live check, commit — navigated
- [ ] 7. Fake tracker + end-to-end run — delegated

## M3 — the round
- [ ] 8. Start, open, claim — navigated

## Gate verdicts
- Plan: accepted — three milestones and roles as proposed; state derived from the tracker, no local queue; `GET /incidents` sort left for an issue; machine sleep is off.
- Slice 1: accepted — Zod 4.6.7 is the single schema source (`runner/verdict.js`, JSON Schema via `z.toJSONSchema`, `$schema` removed); flat object, `record`/`liveCheck` optional, cross-field rules in `.superRefine`; `liveCheck = { path, expectStatus, expectBodyIncludes, describe }`; unknown keys stripped. Dry run: `subtype: success`, verdict `shipped`, `validateVerdict: ok`; `npm test` 6/6.

## Open
- Push policy: may the runner push per-issue commits to `origin/main`?
- Slice 2: the agent picked `liveCheck.path` `/incidents/INC-1234` from the contract example; the prompt/skill must say liveChecks assert structure, not feed data (R3).
- Slice 6 (from slice 1 review): reject `liveCheck.path` starting with `//` or containing `\` and check the built URL's origin (W1); report cross-field errors even when the shape fails (W2); keep `PROD_ADMIN_TOKEN` out of `comment`/`record` (W3); timeout on `claude`; return `raw` when `claude` exits 1 with JSON stdout.
- Slice 8: `claude` login expired once during slice 1; decide `claude auth login` before the round vs `claude setup-token` + `CLAUDE_CODE_OAUTH_TOKEN`.

## Next
Slice 2 — prompt building + skill wiring (delegated).
