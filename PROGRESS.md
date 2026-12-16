# Progress — out-of-office runner

Pointer file. The route is `plans/2026-12-16_out-of-office-runner-plan.md`; decisions are `decisions/harness/`; the code is the source of truth.

## M1 — one issue by hand
- [ ] 1. Verdict schema + `claude -p` dry run — navigated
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

## Open
- Push policy: may the runner push per-issue commits to `origin/main`?

## Next
Slice 1 — verdict schema + `claude -p` dry run.
