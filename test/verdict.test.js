import { test } from "node:test";
import assert from "node:assert/strict";
import { validateVerdict } from "../runner/verdict.js";

const liveCheck = {
  path: "/incidents/inc-1",
  expectStatus: 200,
  expectBodyIncludes: ['"id":"inc-1"'],
  describe: "GET /incidents/{id} returns the one incident",
};

const base = { comment: "Done.", risks: [] };

test("a valid verdict passes", () => {
  const result = validateVerdict({ ...base, verb: "declined" });
  assert.equal(result.ok, true);
  assert.equal(result.verdict.verb, "declined");
});

test("asked without record is rejected, naming record", () => {
  const result = validateVerdict({ ...base, verb: "asked" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.startsWith("record")), result.errors.join("; "));
});

test("asked with record passes", () => {
  const result = validateVerdict({ ...base, verb: "asked", record: "---\nid: 0007\n---" });
  assert.equal(result.ok, true);
});

test("shipped or waiting without liveCheck is rejected", () => {
  for (const verb of ["shipped", "waiting"]) {
    const result = validateVerdict({ ...base, verb });
    assert.equal(result.ok, false, verb);
    assert.ok(result.errors.some((e) => e.startsWith("liveCheck")), result.errors.join("; "));
  }
});

test("shipped or waiting with liveCheck passes", () => {
  for (const verb of ["shipped", "waiting"]) {
    const result = validateVerdict({ ...base, verb, liveCheck });
    assert.equal(result.ok, true, verb);
  }
});

test("wrong shape is rejected; unknown keys are stripped, not an error", () => {
  const bad = validateVerdict({ verb: "foo", risks: [] });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.startsWith("verb")), bad.errors.join("; "));
  assert.ok(bad.errors.some((e) => e.startsWith("comment")), bad.errors.join("; "));

  const extra = validateVerdict({ ...base, verb: "closed", extra: "x" });
  assert.equal(extra.ok, true);
  assert.equal("extra" in extra.verdict, false);
});
