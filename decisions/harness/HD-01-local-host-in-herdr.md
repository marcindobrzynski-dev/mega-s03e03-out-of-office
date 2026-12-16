---
status: accepted
---
# Runner and agent run locally, hosted in Herdr; the API runs on Cloudflare Workers

The agent must work unattended for a ~20-minute round. We run the runner and the agent on the owner's machine, in a persistent Herdr terminal (`hc run --bg --outlive-parent`), and deploy the API to the owner's Cloudflare account on Workers Free (a `workers.dev` https address on the standard port). The machine already has the CLIs and logins the agent needs, and a round is short; the price is that the machine must stay awake and online for the round.

## Considered Options
- **Cron Worker as poller + local agent** — picks issues up even if the PC sleeps, but cannot build without it; two moving parts and a shared queue for little gain.
- **Cloudflare Sandbox / Containers** — needs Workers Paid (min. 5 USD/month) and an API key in the cloud.
- **Deno Sandbox** — closed to new customers since Nov 2026; Deno Deploy sunsets in April 2027.
