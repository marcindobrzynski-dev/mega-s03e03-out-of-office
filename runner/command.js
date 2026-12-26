// Child processes without a shell. Shared by the agent call, the delivery pipeline and the entry point.
import { spawn } from "node:child_process";
import { tail } from "./helpers.js";

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Runs a command without a shell. `input` is written to stdin; stdin is always closed.
 * Resolves `{ code, signal, stdout, stderr }` whatever the exit code; `code` is null when a signal killed the child.
 * Rejects when the command cannot start or runs past `timeoutMs` (spawn kills it through the signal).
 */
export function runCommand(cmd, args, { cwd, input, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, shell: false, windowsHide: true, signal: AbortSignal.timeout(timeoutMs) });

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));

    // An abort emits "error" (AbortError, cause TimeoutError) before "close"; the first settle wins.
    child.on("error", (err) => {
      if (err.name === "AbortError") {
        return reject(new Error(`${cmd} ${args[0] ?? ""} timed out after ${timeoutMs} ms`));
      }

      reject(new Error(`${cmd} failed to start: ${err.message}`));
    });

    child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));

    child.stdin.on("error", () => {}); // a child that exits early surfaces through "close"
    child.stdin.end(input, "utf8"); // no input: the child gets EOF at once
  });
}

/** True when `git status` shows no change in `cwd`. Throws when git itself fails: a broken repo is not a dirty one. */
export async function isRepoClean(cwd, run = runCommand) {
  const { code, stdout, stderr } = await run("git", ["status", "--porcelain=v1", "-uall"], { cwd });

  if (code !== 0) throw new Error(`git status failed: ${tail(stderr)}`);

  return stdout === "";
}
