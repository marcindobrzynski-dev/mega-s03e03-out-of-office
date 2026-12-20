import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLiveUrl, createDeliveryPipeline, findOutOfScope } from "../runner/deliver.js";

const LIVE = "https://api.test";
const INCIDENT = { id: "INC-1", service: "booking-api", summary: "down", status: "open", openedAt: "2026-12-16T10:00:00.000Z" };
const ISSUE = { n: 4, title: "Sort incidents newest first" };

const verdict = (overrides = {}) => ({
  verb: "shipped",
  comment: "done",
  risks: [],
  liveCheck: { path: "/incidents", expectStatus: 200, expectBodyIncludes: ["INC-1"], describe: "incidents answer" },
  ...overrides,
});

// `git status --porcelain=v1 -uall -z` output for the given entries, e.g. [" M src/index.js"].
const porcelain = (...entries) => entries.map((e) => `${e}\0`).join("");

/**
 * A fake `run`: records every command as "git status", "test", "deploy" ...
 * `answers` maps such a label to `{ code, stdout }` or to a function returning it.
 */
function fakeRun(answers = {}) {
  const calls = [];
  const run = async (cmd, args) => {
    const label = labelOf(cmd, args);
    calls.push(label);
    const answer = answers[label];
    const value = typeof answer === "function" ? answer() : answer;
    return { code: 0, stdout: "", stderr: "", ...value };
  };
  return { run, calls };
}

function labelOf(cmd, args) {
  if (cmd === "git") return `git ${args[0]}`;
  if (args[0] === "--test") return "test";
  if (args.includes("deploy")) return "deploy";
  return [cmd, ...args].join(" ");
}

// A fake fetch for the live address: `/incidents` answers with the contract's shape unless overridden.
function fakeFetch(routes = {}) {
  const urls = [];
  const fetch = async (url) => {
    urls.push(String(url));
    const { pathname } = new URL(url);
    const { status = 200, body = { incidents: [INCIDENT] } } = routes[pathname] ?? {};
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { fetch, urls };
}

async function pipeline({ run, fetch }) {
  const repo = await mkdtemp(join(tmpdir(), "deliver-"));
  const deliver = createDeliveryPipeline({ repo, liveBaseUrl: LIVE, run, fetch });
  return { deliver, repo };
}

test("findOutOfScope keeps only paths outside src/, test/ and contract/api.md", () => {
  assert.deepEqual(
    findOutOfScope(["src/index.js", "test/a.test.js", "contract/api.md", "contract/other.md", "package.json", "srcx/a.js"]),
    ["contract/other.md", "package.json", "srcx/a.js"],
  );
});

test("buildLiveUrl joins the path to the live address and refuses another origin", () => {
  assert.equal(buildLiveUrl(LIVE, "/incidents?since=2026-12-16"), "https://api.test/incidents?since=2026-12-16");
  assert.throws(() => buildLiveUrl(LIVE, "//evil.test/x"), /path/);
  assert.throws(() => buildLiveUrl(LIVE, "/\\evil.test"), /path/);
  assert.throws(() => buildLiveUrl(LIVE, "incidents"), /path/);
});

test("a src change runs test, deploy, live check, commit in that order and is live", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js", "?? test/sort.test.js") } });
  const live = fakeFetch();
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.live, true, result.reason);
  assert.deepEqual(git.calls, ["git status", "test", "deploy", "git add", "git commit"]);
  assert.deepEqual(live.urls, ["https://api.test/incidents", "https://api.test/incidents"]);
});

test("the commit message names the issue, its verb, the files and the live check", async () => {
  const commits = [];
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
  const run = async (cmd, args, opts) => {
    if (cmd === "git" && args[0] === "commit") commits.push(args);
    return git.run(cmd, args, opts);
  };
  const { deliver } = await pipeline({ run, fetch: fakeFetch().fetch });

  await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.deepEqual(commits[0], [
    "commit", "-m", "#4 shipped: Sort incidents newest first",
    "-m", "Files: src/index.js\nLive check: incidents answer",
  ]);
});

test("a red test blocks the deploy, saves the patch and discards the change", async () => {
  const git = fakeRun({
    "git status": { stdout: porcelain(" M src/index.js") },
    test: { code: 1, stdout: "not ok 1 - sorts" },
    "git diff": { stdout: "diff --git a/src/index.js b/src/index.js\n" },
  });
  const { deliver, repo } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.live, false);
  assert.match(result.reason, /test/);
  assert.ok(!git.calls.includes("deploy"), "deploy must not run after a red test");
  assert.deepEqual(git.calls, ["git status", "test", "git add", "git diff", "git restore"]);
  assert.equal(await readFile(join(repo, ".runner-logs/attempts/4-1.patch"), "utf8"), "diff --git a/src/index.js b/src/index.js\n");
  assert.match(await readFile(join(repo, ".runner-logs/attempts/4-1.md"), "utf8"), /not ok 1 - sorts/);
});

test("an out-of-scope file discards the whole diff before any test", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js", " M package.json") } });
  const { deliver, repo } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 2 });

  assert.equal(result.live, false);
  assert.match(result.reason, /package\.json/);
  assert.deepEqual(git.calls, ["git status", "git add", "git diff", "git restore"]);
  assert.deepEqual((await readdir(join(repo, ".runner-logs/attempts"))).sort(), ["4-2.md", "4-2.patch"]);
});

test("a test-only change is checked live but not deployed", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain("?? test/sort.test.js") } });
  const live = fakeFetch();
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.live, true, result.reason);
  assert.deepEqual(git.calls, ["git status", "test", "git add", "git commit"]);
  assert.equal(live.urls.length, 2);
});

test("a failed live check after a deploy discards and redeploys HEAD exactly once", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
  const live = fakeFetch({ "/incidents": { status: 500, body: "boom" } });
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.live, false);
  assert.match(result.reason, /500/);
  assert.deepEqual(git.calls, ["git status", "test", "deploy", "git add", "git diff", "git restore", "deploy"]);
});

test("a failed redeploy of HEAD is reported, not retried", async () => {
  let deploys = 0;
  const git = fakeRun({
    "git status": { stdout: porcelain(" M src/index.js") },
    deploy: () => ({ code: ++deploys === 1 ? 0 : 1, stderr: "cloudflare down" }),
  });
  const live = fakeFetch({ "/incidents": { status: 500, body: "boom" } });
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(deploys, 2);
  assert.match(result.reason, /redeploy/i);
});

test("the live body must include every expected substring", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
  const live = fakeFetch();
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({
    issue: ISSUE,
    verdict: verdict({ liveCheck: { path: "/incidents", expectStatus: 200, expectBodyIncludes: ["INC-1", "INC-2"], describe: "both" } }),
    attempt: 1,
  });

  assert.equal(result.live, false);
  assert.match(result.reason, /INC-2/);
});

test("/incidents with a field outside the contract fails the live check", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
  const live = fakeFetch({ "/incidents": { body: { incidents: [{ ...INCIDENT, severity: "high" }] } } });
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({
    issue: ISSUE,
    verdict: verdict({ liveCheck: { path: "/incidents", expectStatus: 200, expectBodyIncludes: [], describe: "x" } }),
    attempt: 1,
  });

  assert.equal(result.live, false);
  assert.match(result.reason, /contract/);
});

test("a contract change skips the /incidents field check", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js", " M contract/api.md") } });
  const live = fakeFetch({ "/incidents": { body: { incidents: [{ ...INCIDENT, severity: "high" }] } } });
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({
    issue: ISSUE,
    verdict: verdict({ liveCheck: { path: "/incidents", expectStatus: 200, expectBodyIncludes: ["severity"], describe: "x" } }),
    attempt: 1,
  });

  assert.equal(result.live, true, result.reason);
  assert.equal(live.urls.length, 1);
});

test("waiting passes the whole path but is never live", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
  const { deliver } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict({ verb: "waiting" }), attempt: 1 });

  assert.equal(result.live, false);
  assert.match(result.reason, /waiting/);
  assert.deepEqual(git.calls, ["git status", "test", "deploy", "git add", "git commit"]);
});

test("a liveCheck path to another origin fails without any fetch", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain("?? test/sort.test.js") } });
  const live = fakeFetch();
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({
    issue: ISSUE,
    verdict: verdict({ liveCheck: { path: "//evil.test/x", expectStatus: 200, expectBodyIncludes: [], describe: "x" } }),
    attempt: 1,
  });

  assert.equal(result.live, false);
  assert.deepEqual(live.urls, []);
});

test("an empty diff skips test, deploy and commit but still checks live", async () => {
  const git = fakeRun({ "git status": { stdout: "" } });
  const live = fakeFetch();
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.live, true, result.reason);
  assert.match(result.reason, /no change/);
  assert.deepEqual(git.calls, ["git status"]);
  assert.equal(live.urls.length, 2);
});

test("an empty diff with a failing live check is not live and redeploys nothing", async () => {
  const git = fakeRun({ "git status": { stdout: "" } });
  const live = fakeFetch({ "/incidents": { status: 500, body: "boom" } });
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.live, false);
  assert.deepEqual(git.calls, ["git status"]);
});

test("a command that times out fails the attempt", async () => {
  const run = async (cmd, args) => {
    if (labelOf(cmd, args) === "git status") return { code: 0, stdout: porcelain(" M src/index.js"), stderr: "" };
    if (labelOf(cmd, args) === "test") throw new Error("test timed out after 120000 ms");
    return { code: 0, stdout: "", stderr: "" };
  };
  const { deliver } = await pipeline({ run, fetch: fakeFetch().fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.live, false);
  assert.match(result.reason, /timed out/);
});
