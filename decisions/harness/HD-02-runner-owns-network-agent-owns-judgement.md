---
status: accepted
---
# A deterministic runner does every network step; the agent only judges and edits files

The runner (a Node script) polls `GET /issues` every minute, posts the pickup comment at once, injects the issue's context into the agent's prompt, validates the agent's verdict, runs the tests, deploys, checks the live address, writes comments, labels, records and ship lines, and commits and pushes one commit per issue. The agent holds no tracker token, no Cloudflare or GitHub credentials and never sees `PROD_ADMIN_TOKEN`. Determinism goes where the contract is strict (pickup within 5 minutes, ship line format); the model goes where judgement and code are needed.

## Consequences
- The runner commits and pushes on the `round-test` branch and refuses to start on `main`. A failed push is logged and does not fail the issue.
- The ship line format can never drift: the runner builds it from the verdict.
- The production admin token stays in `.dev.vars.example` as the starter shipped it (already pushed in `b1aac9a`; the owner accepts this because the token expires after one day). The runner never loads it, and the agent's prompt never contains it.
