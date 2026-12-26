import { test } from "node:test";
import assert from "node:assert/strict";
import { agentArgs, runAgent } from "../runner/agent.js";

/** A fake `run`: records every call and answers with `answer` over a clean exit. */
function fakeRun(answer = {}) {
  const calls = [];
  const run = async (cmd, args, options) => {
    calls.push({ cmd, args, options });
    return { code: 0, signal: null, stdout: "", stderr: "", ...answer };
  };
  return { run, calls };
}

test("valid JSON gives the verdict and the raw answer, with the prompt sent as input", async () => {
  const raw = { is_error: false, structured_output: { verb: "shipped" } };
  const { run, calls } = fakeRun({ stdout: JSON.stringify(raw) });

  assert.deepEqual(await runAgent("the prompt", { cwd: "/repo", run }), { verdict: raw.structured_output, raw });
  assert.deepEqual(calls, [
    { cmd: "claude", args: agentArgs(), options: { cwd: "/repo", input: "the prompt", timeoutMs: 600_000 } },
  ]);
});

test("JSON without structured_output gives an undefined verdict and does not throw", async () => {
  const raw = { is_error: true, subtype: "error_max_structured_output_retries" };
  const { run } = fakeRun({ stdout: JSON.stringify(raw) });

  assert.deepEqual(await runAgent("the prompt", { cwd: "/repo", run }), { verdict: undefined, raw });
});

test("a non-zero exit rejects even with valid JSON on stdout", async () => {
  const stdout = JSON.stringify({ structured_output: { verb: "shipped" } });
  const { run } = fakeRun({ code: 1, stdout, stderr: "credit limit reached" });

  await assert.rejects(runAgent("the prompt", { cwd: "/repo", run }), (err) => {
    assert.match(err.message, /exited with 1/);
    assert.ok(err.message.includes("credit limit reached"));
    assert.ok(err.message.includes(stdout));
    return true;
  });
});

test("an exit by signal rejects with the signal name", async () => {
  const { run } = fakeRun({ code: null, signal: "SIGTERM" });

  await assert.rejects(runAgent("the prompt", { cwd: "/repo", run }), /exited with SIGTERM/);
});

test("a clean exit with non-JSON stdout rejects with both outputs", async () => {
  const { run } = fakeRun({ stdout: "plain words", stderr: "a warning" });

  await assert.rejects(runAgent("the prompt", { cwd: "/repo", run }), (err) => {
    assert.match(err.message, /stdout is not JSON/);
    assert.ok(err.message.includes("a warning"));
    assert.ok(err.message.includes("plain words"));
    return true;
  });
});

test("a rejection from run passes through unchanged", async () => {
  const timeout = new Error("claude -p timed out after 600000 ms");
  const run = async () => {
    throw timeout;
  };

  await assert.rejects(runAgent("the prompt", { cwd: "/repo", run }), (err) => err === timeout);
});
