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

const byId = (path) => verdict({ liveCheck: { path, expectStatus: 200, expectBodyIncludes: [], describe: "one incident" } });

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
  const { deliver, discardAttempt } = createDeliveryPipeline({ repo, liveBaseUrl: LIVE, run, fetch });
  return { deliver, discardAttempt, repo };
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

test("waiting is a success that is not live", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
  const { deliver } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict({ verb: "waiting" }), attempt: 1 });

  assert.equal(result.success, true, result.reason);
  assert.equal(result.live, false);
  assert.equal(result.patchPath, undefined);
});

test("a shipped change and an empty diff with a passing live check are successes without a patch", async () => {
  for (const stdout of [porcelain(" M src/index.js"), ""]) {
    const git = fakeRun({ "git status": { stdout } });
    const { deliver } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

    const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

    assert.equal(result.success, true, result.reason);
    assert.equal(result.live, true);
    assert.equal(result.patchPath, undefined);
  }
});

test("a failed delivery is no success and names its patch", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") }, test: { code: 1 } });
  const { deliver, repo } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 3 });

  assert.equal(result.success, false);
  assert.equal(result.patchPath, ".runner-logs/attempts/4-3.patch");
  await readFile(join(repo, result.patchPath));
});

test("a failed redeploy of HEAD is no success and names its patch", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") }, deploy: { code: 1 } });
  const { deliver } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.success, false);
  assert.equal(result.patchPath, ".runner-logs/attempts/4-1.patch");
});

test("a failure with an empty diff has no patch", async () => {
  const git = fakeRun({ "git status": { stdout: "" } });
  const live = fakeFetch({ "/incidents": { status: 500, body: "boom" } });
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

  assert.equal(result.success, false);
  assert.equal(result.patchPath, undefined);
});

test("a failed cleanup names the patch only when it was written", async () => {
  const cases = [
    { broken: "git restore", patchPath: ".runner-logs/attempts/4-1.patch" },
    { broken: "git diff", patchPath: undefined },
  ];

  for (const { broken, patchPath } of cases) {
    const git = fakeRun({
      "git status": { stdout: porcelain(" M src/index.js") },
      test: { code: 1 },
      [broken]: { code: 128, stderr: "index.lock exists" },
    });
    const { deliver } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

    const result = await deliver({ issue: ISSUE, verdict: verdict(), attempt: 1 });

    assert.equal(result.success, false);
    assert.match(result.reason, /cleanup failed: .*index\.lock/);
    assert.equal(result.patchPath, patchPath, broken);
  }
});

test("discardAttempt saves every changed path, in scope or not, and restores HEAD", async () => {
  const commands = [];
  const git = fakeRun({
    "git status": { stdout: porcelain(" M src/index.js", "?? notes.md") },
    "git diff": { stdout: "the diff\n" },
  });
  const run = async (cmd, args, opts) => {
    commands.push(args);
    return git.run(cmd, args, opts);
  };
  const { discardAttempt, repo } = await pipeline({ run, fetch: fakeFetch().fetch });

  const result = await discardAttempt({ issue: ISSUE, attempt: 2, reason: "agent timed out" });

  assert.deepEqual(result, { patchPath: ".runner-logs/attempts/4-2.patch" });
  assert.deepEqual(git.calls, ["git status", "git add", "git diff", "git restore"]);
  assert.deepEqual(commands.at(-1), ["restore", "--source=HEAD", "--staged", "--worktree", "--", "src/index.js", "notes.md"]);
  assert.equal(await readFile(join(repo, result.patchPath), "utf8"), "the diff\n");
  assert.match(await readFile(join(repo, ".runner-logs/attempts/4-2.md"), "utf8"), /Failed: agent timed out\n\nChanged: src\/index\.js, notes\.md/);
});

test("discardAttempt with no change writes nothing and runs only git status", async () => {
  const git = fakeRun({ "git status": { stdout: "" } });
  const { discardAttempt, repo } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

  const result = await discardAttempt({ issue: ISSUE, attempt: 1, reason: "invalid verdict" });

  assert.equal(result.patchPath, undefined);
  assert.deepEqual(git.calls, ["git status"]);
  assert.deepEqual(await readdir(repo), []);
});

test("discardAttempt rejects when git fails, because the tree may still be dirty", async () => {
  for (const broken of ["git status", "git restore"]) {
    const git = fakeRun({
      "git status": { stdout: porcelain(" M src/index.js") },
      [broken]: { code: 128, stdout: porcelain(" M src/index.js"), stderr: "index.lock exists" },
    });
    const { discardAttempt } = await pipeline({ run: git.run, fetch: fakeFetch().fetch });

    await assert.rejects(discardAttempt({ issue: ISSUE, attempt: 1, reason: "x" }), new RegExp(`${broken} failed: index\\.lock`));
  }
});

test("{id} in the liveCheck path becomes the first production incident id, encoded", async () => {
  const cases = [
    { id: "INC-1", encoded: "INC-1" },
    { id: "a/b c?$&", encoded: "a%2Fb%20c%3F%24%26" },
  ];

  for (const { id, encoded } of cases) {
    const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
    const live = fakeFetch({ "/incidents": { body: { incidents: [{ ...INCIDENT, id }, { ...INCIDENT, id: "INC-2" }] } } });
    const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

    const result = await deliver({ issue: ISSUE, verdict: byId("/incidents/{id}?again={id}"), attempt: 1 });

    assert.equal(result.success, true, result.reason);
    assert.deepEqual(live.urls, [
      `${LIVE}/incidents`,
      `${LIVE}/incidents/${encoded}?again=${encoded}`,
      `${LIVE}/incidents`,
    ]);
  }
});

test("a failed live check names the resolved path", async () => {
  const cases = [
    { answer: { status: 404, body: "{}" }, includes: [], reason: /live check \/incidents\/INC-1 answered 404/ },
    { answer: { body: "{}" }, includes: ["booking"], reason: /live check \/incidents\/INC-1 body lacks "booking"/ },
  ];

  for (const { answer, includes, reason } of cases) {
    const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
    const live = fakeFetch({ "/incidents/INC-1": answer });
    const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });
    const input = byId("/incidents/{id}");
    input.liveCheck.expectBodyIncludes = includes;

    const result = await deliver({ issue: ISSUE, verdict: input, attempt: 1 });

    assert.equal(result.success, false);
    assert.match(result.reason, reason);
  }
});

test("{id} without a usable production incident fails the delivery", async () => {
  const cases = [
    { answer: { body: { incidents: [] } }, reason: /no incident/ },
    { answer: { body: { incidents: [{ ...INCIDENT, id: "" }] } }, reason: /first incident has no usable id/ },
    { answer: { body: { incidents: [{ ...INCIDENT, id: 7 }] } }, reason: /first incident has no usable id/ },
    { answer: { body: { incidents: [null] } }, reason: /first incident has no usable id/ },
    { answer: { body: {} }, reason: /no incidents array/ },
    { answer: { body: "<html>" }, reason: /not JSON/ },
    { answer: { status: 502, body: "bad gateway" }, reason: /\/incidents answered 502/ },
  ];

  for (const { answer, reason } of cases) {
    const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
    const live = fakeFetch({ "/incidents": answer });
    const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

    const result = await deliver({ issue: ISSUE, verdict: byId("/incidents/{id}"), attempt: 1 });

    assert.equal(result.success, false);
    assert.match(result.reason, reason);
    assert.match(result.reason, /live check \/incidents\/\{id\}/);
    assert.deepEqual(live.urls, [`${LIVE}/incidents`]);
  }
});

test("a liveCheck path without {id} makes no extra request", async () => {
  const git = fakeRun({ "git status": { stdout: porcelain(" M src/index.js") } });
  const live = fakeFetch();
  const { deliver } = await pipeline({ run: git.run, fetch: live.fetch });

  const result = await deliver({ issue: ISSUE, verdict: byId("/incidents/INC-1"), attempt: 1 });

  assert.equal(result.success, true, result.reason);
  assert.deepEqual(live.urls, [`${LIVE}/incidents/INC-1`, `${LIVE}/incidents`]);
});
