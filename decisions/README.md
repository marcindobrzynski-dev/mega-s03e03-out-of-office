# decisions/

Two kinds of decisions live around this repo. Keep them apart: they have different owners and different ids.

| Kind | Where | Id | Who writes | Template |
|---|---|---|---|---|
| **Product decision records** — what sched-prod-api does for its readers | on the course tracker (`/records`) | `NNNN-slug`, from `0007` | the agent, signed by the owner | `TEMPLATE.md` |
| **Harness decisions** — how the agent and its runner work | `harness/` in this folder | `HD-NN-slug` | the owner with their harness | one paragraph + optional sections |

`TEMPLATE.md` belongs to the product and stays as the starter shipped it.

## Harness decisions

| Id | Decision | From grilling |
|---|---|---|
| [HD-01](harness/HD-01-local-host-in-herdr.md) | Runner and agent run on the owner's machine, hosted in Herdr; the API runs on Cloudflare Workers | Q1, Q1′, Q2, Q12d |
| [HD-02](harness/HD-02-runner-owns-network-agent-owns-judgement.md) | A deterministic runner does every network step; the agent only judges and edits files | Q3, Q5, Q11, Q6 |
| [HD-03](harness/HD-03-claude-p-without-shell.md) | The agent is `claude -p` (Opus 5.5, medium) with file tools only and no extra sandbox | Q12a–c, Q12b, Q15 |
| [HD-04](harness/HD-04-fifo-queue-and-two-attempts.md) | One FIFO queue, instant pickup, waiting issues do not block, two attempts per issue | Q7, Q10, Q10′ |
| [HD-05](harness/HD-05-live-means-verified.md) | `live: ✓` only after tests pass and the live address answers as expected | Q9, Q9′, Q13 |
| [HD-06](harness/HD-06-skill-as-principles.md) | The triage skill is written as principles; hard limits live in the runner | Q4, S1–S6, S6′ |
| [HD-07](harness/HD-07-owner-signals-stay-local.md) | The owner is signalled only in the runner's terminal | Q14 |
| [HD-08](harness/HD-08-claude-failure-stops-the-runner.md) | When `claude` itself fails, the runner stops and the owner fixes it | slice 6.2 brief, D2 |
