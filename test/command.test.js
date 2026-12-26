import { test } from "node:test";
import assert from "node:assert/strict";
import { isRepoClean, runCommand } from "../runner/command.js";

/** A fake `run`: records every call and answers with `answer` over a clean exit. */
function fakeRun(answer = {}) {
  const calls = [];
  const run = async (cmd, args, options) => {
    calls.push({ cmd, args, options });
    return { code: 0, stdout: "", stderr: "", ...answer };
  };
  return { run, calls };
}

/** Runs `script` in a real Node child through the real `runCommand`. */
function runNode(script, options) {
  return runCommand(process.execPath, ["-e", script], options);
}

test("a repo with no change is clean, asked through git status in cwd", async () => {
  const { run, calls } = fakeRun({ stdout: "" });

  assert.equal(await isRepoClean("/repo", run), true);
  assert.deepEqual(calls, [{ cmd: "git", args: ["status", "--porcelain=v1", "-uall"], options: { cwd: "/repo" } }]);
});

test("a repo with a changed file is not clean", async () => {
  const { run } = fakeRun({ stdout: " M src/x.js\n" });

  assert.equal(await isRepoClean("/repo", run), false);
});

test("a failing git status throws instead of reporting clean or dirty", async () => {
  const { run } = fakeRun({ code: 128, stderr: "fatal: not a git repository" });

  await assert.rejects(isRepoClean("/repo", run), (err) => {
    assert.match(err.message, /git status failed/);
    assert.match(err.message, /not a git repository/);
    return true;
  });
});

test("input reaches the child's stdin intact, non-ASCII text included", async () => {
  const input = "zażółć <issue>";
  const result = await runNode("process.stdin.pipe(process.stdout)", { input, timeoutMs: 3000 });

  assert.deepEqual(result, { code: 0, signal: null, stdout: input, stderr: "" });
});

test("without input a child that reads stdin to the end gets EOF", async () => {
  const script = 'process.stdin.resume().on("end", () => console.log("eof"))';
  const { code, stdout } = await runNode(script, { timeoutMs: 3000 });

  assert.equal(code, 0);
  assert.equal(stdout, "eof\n");
});

test("a hanging child rejects once the timeout passes", async () => {
  await assert.rejects(runNode("setInterval(() => {}, 1000)", { timeoutMs: 300 }), /timed out after 300 ms/);
});

test("a non-zero exit resolves with its code and both outputs", async () => {
  const script = 'console.log("out"); console.error("err"); process.exitCode = 3';
  const { code, stdout, stderr } = await runNode(script, { timeoutMs: 3000 });

  assert.equal(code, 3);
  assert.equal(stdout, "out\n");
  assert.equal(stderr, "err\n");
});
