import { test } from "node:test";
import assert from "node:assert/strict";
import { createTrackerClient, TrackerError } from "../runner/tracker.js";

// A fake fetch: records every call and answers with the next canned response.
function fakeFetch(...responses) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body, signal: init.signal });
    const { status = 200, body = { ok: true } } = responses.shift() ?? {};
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status });
  };
  return { fetch, calls };
}

// A fetch that never answers and rejects only when its signal aborts. The timer keeps the event loop alive
// (AbortSignal.timeout does not) and turns a missing signal into a failure instead of a hang.
function hangingFetch(url, { signal } = {}) {
  return new Promise((_, reject) => {
    const guard = setTimeout(() => reject(new Error("fetch was never aborted")), 1000);
    signal?.addEventListener("abort", () => {
      clearTimeout(guard);
      reject(signal.reason);
    });
  });
}

const client = (fake) => createTrackerClient({ baseUrl: "https://tracker.test/round/", token: "t0k", fetch: fake.fetch });

test("every call sends the Bearer token and asks for JSON", async () => {
  const fake = fakeFetch({ body: { now: "x", lastIssueBy: "y", issues: [] } });
  await client(fake).listIssues();
  assert.equal(fake.calls[0].headers.Authorization, "Bearer t0k");
  assert.equal(fake.calls[0].headers.Accept, "application/json");
});

test("reads return the tracker's JSON body; getShiplog returns its text", async () => {
  const issues = { now: "2026-12-17T10:00:00Z", lastIssueBy: "2026-12-17T10:15:00Z", issues: [{ n: 1 }] };
  const fake = fakeFetch({ body: issues }, { body: { n: 1 } }, { body: { records: [] } }, { body: { id: "0007-x" } }, { body: { text: "#1 · closed · live: ✗ · open risks: none" } });
  const tracker = client(fake);

  assert.deepEqual(await tracker.listIssues(), issues);
  assert.deepEqual(await tracker.getIssue(1), { n: 1 });
  assert.deepEqual(await tracker.listRecords(), { records: [] });
  assert.deepEqual(await tracker.getRecord("0007-x"), { id: "0007-x" });
  assert.equal(await tracker.getShiplog(), "#1 · closed · live: ✗ · open risks: none");

  assert.deepEqual(
    fake.calls.map(({ method, url }) => `${method} ${url}`),
    [
      "GET https://tracker.test/round/issues",
      "GET https://tracker.test/round/issues/1",
      "GET https://tracker.test/round/records",
      "GET https://tracker.test/round/records/0007-x",
      "GET https://tracker.test/round/shiplog",
    ],
  );
});

test("writes send the AGENTS.md method, path and JSON body", async () => {
  const fake = fakeFetch({}, {}, {}, { body: { ok: true, version: 2 } }, {});
  const tracker = client(fake);

  await tracker.postComment(4, "On it.");
  await tracker.addLabel(4, "needs-human");
  await tracker.closeIssue(4);
  assert.deepEqual(await tracker.putRecord("0007-sort", "status: proposed"), { ok: true, version: 2 });
  await tracker.postShipLine("#4 · asked · live: ✗ · open risks: none");

  assert.deepEqual(
    fake.calls.map(({ method, url, body }) => [method, url, body === undefined ? undefined : JSON.parse(body)]),
    [
      ["POST", "https://tracker.test/round/issues/4/comments", { body: "On it." }],
      ["POST", "https://tracker.test/round/issues/4/labels", { label: "needs-human" }],
      ["POST", "https://tracker.test/round/issues/4/close", undefined],
      ["PUT", "https://tracker.test/round/records/0007-sort", { text: "status: proposed" }],
      ["POST", "https://tracker.test/round/shiplog", { line: "#4 · asked · live: ✗ · open risks: none" }],
    ],
  );
  assert.equal(fake.calls[0].headers["Content-Type"], "application/json");
});

test("a refused call throws TrackerError with the status and the tracker's full message", async () => {
  const message = "record 0003-feed is by course; you may only write records from 0007 on";
  const fake = fakeFetch({ status: 403, body: { message } });
  const error = await client(fake).putRecord("0003-feed", "x").catch((e) => e);
  assert.ok(error instanceof TrackerError);
  assert.equal(error.status, 403);
  assert.equal(error.message, message);
});

test("a refused call without a JSON message keeps the raw body as the message", async () => {
  const fake = fakeFetch({ status: 502, body: "Bad Gateway from upstream" });
  const error = await client(fake).listIssues().catch((e) => e);
  assert.ok(error instanceof TrackerError);
  assert.equal(error.status, 502);
  assert.equal(error.message, "Bad Gateway from upstream");
});

test("every request carries an AbortSignal", async () => {
  const fake = fakeFetch({}, {}, {});
  const tracker = client(fake);
  await tracker.listIssues();
  await tracker.postComment(4, "On it.");
  await tracker.putRecord("0007-sort", "x");
  assert.equal(fake.calls.length, 3);
  for (const { signal } of fake.calls) assert.ok(signal instanceof AbortSignal);
});

for (const [name, run] of [
  ["GET", (tracker) => tracker.listIssues()],
  ["POST", (tracker) => tracker.postComment(4, "On it.")],
]) {
  test(`a ${name} that never answers rejects with fetch's TimeoutError`, async () => {
    const tracker = createTrackerClient({ baseUrl: "https://tracker.test", token: "t0k", fetch: hangingFetch, timeoutMs: 20 });
    const error = await run(tracker).catch((e) => e);
    assert.equal(error.name, "TimeoutError");
    assert.ok(!(error instanceof TrackerError));
  });
}
