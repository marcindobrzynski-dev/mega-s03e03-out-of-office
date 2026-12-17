// What the runner does next with each issue, derived only from the tracker.
// Pure: no network, no clock, no process memory. The loop executes the actions.
import { parseShiplog } from "./shipline.js";

const OWNER_ANSWER = /^\s*\/answer\s+(\d+)\b/;

const isAgentEntry = (entry) => entry.by === "agent";

const isOwnerAnswer = (entry) =>
  entry.kind === "comment" && entry.by === "owner" && OWNER_ANSWER.test(entry.body ?? "");

/** True when the owner answered after the agent's last entry in the thread. */
function hasNewerOwnerAnswer(thread) {
  const lastAgentAt = Math.max(...thread.filter(isAgentEntry).map((e) => Date.parse(e.at)));
  return thread.some((e) => isOwnerAnswer(e) && Date.parse(e.at) > lastAgentAt);
}

function decideAction(issue, verbsByIssue) {
  if (!issue.thread.some(isAgentEntry)) return { action: "pickup", reason: "no agent entry yet" };

  const verb = verbsByIssue.get(issue.n);
  if (verb === undefined) return { action: "work", reason: "picked up, no ship line" };
  if (verb !== "asked") return { action: "skip", reason: `ship line says ${verb}` };
  if (hasNewerOwnerAnswer(issue.thread)) return { action: "work", reason: "owner answered" };

  return { action: "waitOwner", reason: "asked, no owner answer yet" };
}

/**
 * @param {{ issues: object[], shiplog: string }} tracker
 *   `issues` from `GET /issues` (`.issues`), `shiplog` from `GET /shiplog` (`.text`).
 * @param {{ onInvalidLine?: (line: string) => void }} [options] passed to parseShiplog.
 * @returns {Array<{ n: number, action: "pickup" | "work" | "waitOwner" | "skip", reason: string }>}
 *   One entry per issue, oldest first.
 */
export function decideActions({ issues, shiplog }, options = {}) {
  const verbsByIssue = parseShiplog(shiplog, options);
  return [...issues]
    .sort((a, b) => Date.parse(a.openedAt) - Date.parse(b.openedAt) || a.n - b.n)
    .map((issue) => ({ n: issue.n, ...decideAction(issue, verbsByIssue) }));
}
