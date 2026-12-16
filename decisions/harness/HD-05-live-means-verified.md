---
status: accepted
---
# `live: ✓` only after the tests pass and the live address answers as expected

Before a deploy the runner runs `npm test` (`node:test` with a mocked feed); a red test means no deploy. After the deploy it sends the agent's `liveCheck` to the live address and re-checks that `GET /incidents` still carries exactly the contract's fields. Only when both pass does the ship line say `live: ✓`. The ship line keeps the contract's `✓`/`✗`; the ✅/❌ marks appear only in comments, because the course reads ship lines literally.
