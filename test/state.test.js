import { test } from "node:test";
import assert from "node:assert/strict";
import { decideActions } from "../runner/state.js";

const issue = (n, openedAt, thread = [], extra = {}) => ({
  n,
  title: `Issue ${n}`,
  body: "",
  openedAt,
  labels: [],
  closed: false,
  thread,
  ...extra,
});
const comment = (by, at, body) => ({ by, at, kind: "comment", body });
const pickedUp = comment("agent", "2026-12-17T09:00:30.000Z", "Picked up. Working on it.");
const askedAt = (at) => comment("agent", at, "1. Decline — kind: decline\n2. Opt-in — kind: smaller\nRecommendation: 2.");

const actionFor = (issues, shiplog = "") => decideActions({ issues, shiplog }).map(({ n, action }) => ({ n, action }));

test("new: no agent entry in the thread -> pickup", () => {
  assert.deepEqual(actionFor([issue(1, "2026-12-17T09:00:00.000Z")]), [{ n: 1, action: "pickup" }]);
});

test("unshipped: picked up, no ship line -> work", () => {
  assert.deepEqual(actionFor([issue(1, "2026-12-17T09:00:00.000Z", [pickedUp])]), [{ n: 1, action: "work" }]);
});

test("asked: ship line asked, no owner answer -> waitOwner", () => {
  const thread = [pickedUp, askedAt("2026-12-17T09:05:00.000Z")];
  assert.deepEqual(
    actionFor([issue(1, "2026-12-17T09:00:00.000Z", thread)], "#1 · asked · live: ✗ · open risks: none"),
    [{ n: 1, action: "waitOwner" }],
  );
});

test("answered: ship line asked, newer owner /answer -> work", () => {
  const thread = [pickedUp, askedAt("2026-12-17T09:05:00.000Z"), comment("owner", "2026-12-17T09:10:00.000Z", "/answer 2")];
  assert.deepEqual(
    actionFor([issue(1, "2026-12-17T09:00:00.000Z", thread)], "#1 · asked · live: ✗ · open risks: none"),
    [{ n: 1, action: "work" }],
  );
});

test("done: any verb other than asked -> skip", () => {
  for (const verb of ["shipped", "declined", "closed", "waiting"]) {
    assert.deepEqual(
      actionFor([issue(1, "2026-12-17T09:00:00.000Z", [pickedUp])], `#1 · ${verb} · live: ✗ · open risks: none`),
      [{ n: 1, action: "skip" }],
      verb,
    );
  }
});

test("/answer from someone other than the owner does not count", () => {
  const thread = [pickedUp, askedAt("2026-12-17T09:05:00.000Z"), comment("course", "2026-12-17T09:10:00.000Z", "/answer 2")];
  assert.deepEqual(
    actionFor([issue(1, "2026-12-17T09:00:00.000Z", thread)], "#1 · asked · live: ✗ · open risks: none"),
    [{ n: 1, action: "waitOwner" }],
  );
});

test("an /answer older than the agent's last entry (a re-ask) does not count", () => {
  const thread = [
    pickedUp,
    askedAt("2026-12-17T09:05:00.000Z"),
    comment("owner", "2026-12-17T09:10:00.000Z", "/answer 2"),
    askedAt("2026-12-17T09:15:00.000Z"),
  ];
  assert.deepEqual(
    actionFor([issue(1, "2026-12-17T09:00:00.000Z", thread)], "#1 · asked · live: ✗ · open risks: none"),
    [{ n: 1, action: "waitOwner" }],
  );
});

test("/answer needs a number; trailing text after the number is allowed", () => {
  const withBody = (body) =>
    actionFor(
      [issue(1, "2026-12-17T09:00:00.000Z", [pickedUp, askedAt("2026-12-17T09:05:00.000Z"), comment("owner", "2026-12-17T09:10:00.000Z", body)])],
      "#1 · asked · live: ✗ · open risks: none",
    )[0].action;
  assert.equal(withBody("/answer two"), "waitOwner");
  assert.equal(withBody("/answer 2a"), "waitOwner");
  assert.equal(withBody("I think /answer 2"), "waitOwner");
  assert.equal(withBody("/answer 2 — but keep the old field"), "work");
  assert.equal(withBody("  /answer 3"), "work");
});

test("closed: true is ignored; the ship line decides", () => {
  const closedIssue = issue(1, "2026-12-17T09:00:00.000Z", [pickedUp], { closed: true });
  assert.deepEqual(actionFor([closedIssue]), [{ n: 1, action: "work" }]);
});

test("actions come oldest first, whatever the input order", () => {
  const issues = [
    issue(3, "2026-12-17T09:20:00.000Z"),
    issue(1, "2026-12-17T09:00:00.000Z", [pickedUp]),
    issue(2, "2026-12-17T09:10:00.000Z"),
  ];
  assert.deepEqual(actionFor(issues).map((a) => a.n), [1, 2, 3]);
});

test("every action carries a reason for the terminal log", () => {
  const [action] = decideActions({ issues: [issue(1, "2026-12-17T09:00:00.000Z")], shiplog: "" });
  assert.equal(typeof action.reason, "string");
  assert.ok(action.reason.length > 0);
});

test("invalid ship lines are passed to onInvalidLine", () => {
  const invalid = [];
  decideActions(
    { issues: [], shiplog: "garbage line" },
    { onInvalidLine: (line) => invalid.push(line) },
  );
  assert.deepEqual(invalid, ["garbage line"]);
});
