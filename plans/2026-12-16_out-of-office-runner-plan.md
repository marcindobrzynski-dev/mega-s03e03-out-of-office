# Plan — out-of-office runner

How we build the runner that works sched-prod-api issues while the owner is away.
Design decisions live in `decisions/harness/HD-01..07`; terms in `GLOSSARY.md`; progress in `/PROGRESS.md`.
The code is the source of truth: when code and this plan differ, fix the plan.

## Shape

The runner is one Node process. It keeps no queue of its own: every minute it derives what to do from
the tracker, so a restart resumes at the right place.

```
every 60 s:  GET /issues + GET /shiplog
  for each issue, oldest first, one at a time:
    no agent entry in the thread            -> post the pickup comment
    no ship line                            -> work it
    ship line "asked" + a newer /answer <n> -> work it
    otherwise                               -> skip

work:  prompt (issue + thread + records) -> claude -p -> verdict JSON
       shipped / waiting: npm test -> deploy -> live check -> commit
       always: comment, record and label when asked, ship line
```

- Input: issues on the course tracker. Output: comments, labels, records and ship lines on the same
  tracker. The runner exposes no HTTP endpoint of its own.
- Runner / agent boundary: the verdict schema only (`verb`, `comment`, `record`, `risks`, `liveCheck`).
- Two attempts per issue (HD-04); the counter lives in process memory.
- `GET /incidents` is not sorted in the starter although the contract says newest first. We do not fix
  it before the round; an issue is expected to ask for it.

## Milestones

### M1 — one issue by hand

Outcome: `node runner --once <fixture.json>` runs `claude -p` and prints a valid verdict plus the tracker
writes it would make. The starter is deployed.

1. ✅ Verdict schema + dry run of the HD-03 flags on Windows — **navigated**.
   Verify: `structured_output` comes back and validates against the schema.
2. ✅ Prompt building + skill wiring (`.claude/skills` linked to `.agents/skills`) — delegated.
   Verify: the prompt for a fixture issue contains the issue, thread and records; the link resolves.
3. ✅ `npm install`, deploy the starter, record the live address — delegated.
   Verify: `GET <live>/incidents` answers over https.

### M2 — loop and delivery

Outcome: the runner completes the whole cycle against a local fake tracker: pickup, shipped,
asked -> `/answer` -> accepted, second failure -> `live: ✗`.

4. ✅ State function `issues + shiplog -> action` — **navigated**, TDD.
   Verify: `node:test` cases for new, unshipped, asked, answered, done.
5. ✅ Tracker client + ship line formatter — delegated, TDD.
   Verify: the ship line matches the literal format in `AGENTS.md`.
6. Delivery path: test -> deploy -> live check -> commit; reject a diff outside `src/`, `test/`,
   `contract/api.md` — **navigated**, in steps:
   - 6.1 ✅ `runner/deliver.js` (`createDeliveryPipeline`).
     Verify: a red test blocks the deploy; an out-of-scope diff is discarded.
   - 6.1a ✅ Groundwork for the `runner/work.js` loop: escaped prompt data, `previousFailure`, agent timeout,
     shared `runCommand`, `isRepoClean`.
     Verify: tracker text cannot close a prompt tag; a hanging agent is stopped with a timeout error.
   - 6.2a ✅ Groundwork: delivery result `success`/`patchPath`, `discardAttempt`, `{id}` in the live check,
     tracker timeout — delegated.
     Verify: a successful `waiting` differs from a failure; `{id}` becomes a production id.
   - 6.2b One issue (`runner/record.js`, `runner/work.js`).
     Verify: a validated verdict ends in the tracker writes and one ship line.
   - 6.2c The loop (`runner/loop.js`) and the entry point (`runner/main.js`).
     Verify: a new issue gets its pickup while the agent still works on another.
7. Fake tracker + end-to-end run — delegated.
   Verify: one scripted round passes with the expected tracker writes.

### M3 — the round

Outcome: the runner runs in Herdr, the round is opened, the claim is accepted, the debrief is done.

8. Start, open, claim — **navigated**; every step needs the owner's explicit approval.
   Verify: the course accepts the claim.
