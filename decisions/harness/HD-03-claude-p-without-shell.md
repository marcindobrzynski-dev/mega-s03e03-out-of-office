---
status: accepted
---
# The agent is `claude -p` with file tools only, and no extra sandbox

Each attempt runs `claude -p --model claude-opus-5-5 --effort medium --output-format json --json-schema <verdict> --tools "Read,Edit,Write,Glob,Grep" --permission-mode acceptEdits --strict-mcp-config --no-session-persistence` in the repo, and the runner reads `structured_output`. Without Bash the agent has no shell and no network; `acceptEdits` approves writes only inside the working directory; the runner rejects any diff outside `src/`, `test/` and `contract/api.md`. Not `--bare`: it ignores the owner's subscription login.

## Considered Options
- **Pi (`pi --mode json` or the SDK)** — workable, but no output schema, and Pi has no sandbox either.
- **Claude Code's Bash sandbox** — not available on native Windows and never covers Edit/Write.
- **Docker around `claude -p`** — real isolation, but OAuth and networking inside the container cost more than they buy while the agent has no shell. Revisit if the agent ever gets Bash.
