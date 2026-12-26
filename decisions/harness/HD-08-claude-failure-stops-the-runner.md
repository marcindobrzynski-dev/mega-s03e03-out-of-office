---
status: accepted
---
# When `claude` itself fails, the runner stops and the owner fixes it

The runner does not start when `claude` is not logged in. When `claude` cannot start or exits non-zero during the round, the runner discards the unfinished change, prints the reason and exits; it does not count this as one of the two attempts (HD-04). The owner fixes the cause and starts the runner again, and it resumes from the tracker. A timeout or an invalid verdict is still an ordinary failed attempt. We accept the price: while the runner is down nobody posts pickups, so a slow restart can miss the 5-minute pickup rule.

## Considered Options
- **Pause the work, keep posting pickups, retry every tick** — protects the pickup rule, but adds a paused state to the loop and needs the owner anyway.
- **Stop only when the login has expired** — needs a reliable way to tell an expired login from other errors; how `claude auth status` behaves after expiry is unverified.
- **Count it as a failed attempt** — an expired login would burn both attempts on every issue.
