---
status: accepted
---
# A deterministic runner does every network step; the agent only judges and edits files

The runner (a Node script) polls `GET /issues` every minute, posts the pickup comment at once, injects the issue's context into the agent's prompt, validates the agent's verdict, runs the tests, deploys, checks the live address, writes comments, labels, records and ship lines, and commits and pushes one commit per issue. The agent holds no tracker token, no Cloudflare or GitHub credentials and never sees `PROD_ADMIN_TOKEN`. Determinism goes where the contract is strict (pickup within 5 minutes, ship line format); the model goes where judgement and code are needed.

## Consequences
- The ship line format can never drift: the runner builds it from the verdict.
- The production admin token is removed from `.dev.vars.example` before the first push and is never loaded by the runner.
