// Delivery path for a validated shipped/waiting verdict:
// scope check -> node --test -> deploy (src/ changed only) -> live check -> commit.
// A failure saves the agent's diff to .runner-logs/attempts, discards it, and redeploys HEAD once
// when a deploy had started. This module never talks to the tracker.
//
// Precondition: the working tree is clean when the agent starts, so every changed path is the agent's.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const ALLOWED_DIRS = ["src/", "test/"];
const ALLOWED_FILES = ["contract/api.md"];
const CONTRACT = "contract/api.md";
const INCIDENT_FIELDS = ["id", "openedAt", "service", "status", "summary"]; // contract/api.md, sorted

const TEST_TIMEOUT_MS = 120_000;
const DEPLOY_TIMEOUT_MS = 150_000;
const FETCH_TIMEOUT_MS = 15_000;

const ATTEMPTS_DIR = ".runner-logs/attempts";
const TAIL = 2000;

/** Paths an agent may not change. */
export function findOutOfScope(paths) {
  return paths.filter((p) => !ALLOWED_FILES.includes(p) && !ALLOWED_DIRS.some((dir) => p.startsWith(dir)));
}

/** The liveCheck URL on the live address; throws when the path could leave its origin. */
export function buildLiveUrl(liveBaseUrl, path) {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error(`liveCheck path ${JSON.stringify(path)} is not a path on the live address`);
  }

  const base = new URL(liveBaseUrl);
  const url = new URL(path, base);

  if (url.origin !== base.origin) {
    throw new Error(`liveCheck path ${JSON.stringify(path)} leaves ${base.origin}`);
  }

  return url.href;
}

/**
 * @param {{ repo: string, liveBaseUrl: string, run?: typeof runCommand, fetch?: typeof globalThis.fetch }} deps
 * @returns {(input: { issue: { n: number, title: string }, verdict: object, attempt: number }) => Promise<{ live: boolean, reason: string }>}
 */
export function createDeliveryPipeline({ repo, liveBaseUrl, run = runCommand, fetch = globalThis.fetch }) {
  const wrangler = join(repo, "node_modules", "wrangler", "bin", "wrangler.js");
  const sh = (cmd, args, timeoutMs) => run(cmd, args, { cwd: repo, timeoutMs });

  async function changedPaths() {
    const { code, stdout, stderr } = await sh("git", ["status", "--porcelain=v1", "-uall", "-z"]);

    if (code !== 0) throw new Error(`git status failed: ${tail(stderr)}`);

    return parsePorcelainZ(stdout);
  }

  function checkScope(paths) {
    const outOfScope = findOutOfScope(paths);

    if (outOfScope.length > 0) {
      throw new Error(`changed outside src/, test/, contract/api.md: ${outOfScope.join(", ")}`);
    }
  }

  async function runTests() {
    const { code, stdout, stderr } = await sh(process.execPath, ["--test"], TEST_TIMEOUT_MS);

    if (code !== 0) throw new Error(`node --test failed (exit ${code}):\n${tail(stdout + stderr)}`);
  }

  async function deploy() {
    const args = [wrangler, "deploy", "--env", "production"];
    const { code, stdout, stderr } = await sh(process.execPath, args, DEPLOY_TIMEOUT_MS);

    if (code !== 0) throw new Error(`deploy failed (exit ${code}):\n${tail(stdout + stderr)}`);
  }

  async function runLiveCheck(liveCheck, contractChanged) {
    const liveUrl = buildLiveUrl(liveBaseUrl, liveCheck.path);
    const response = await fetch(liveUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const body = await response.text();

    if (response.status !== liveCheck.expectStatus) {
      throw new Error(`live check ${liveCheck.path} answered ${response.status}, expected ${liveCheck.expectStatus}: ${tail(body)}`);
    }

    const missing = liveCheck.expectBodyIncludes.filter((s) => !body.includes(s));

    if (missing.length > 0) {
      throw new Error(`live check ${liveCheck.path} body lacks ${missing.map((s) => JSON.stringify(s)).join(", ")}`);
    }

    if (!contractChanged) await checkIncidentFields();
  }

  // Regression guard: /incidents still carries exactly the contract's fields.
  async function checkIncidentFields() {
    const response = await fetch(buildLiveUrl(liveBaseUrl, "/incidents"), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const body = await response.text();

    if (response.status !== 200) throw new Error(`contract check: /incidents answered ${response.status}: ${tail(body)}`);

    let incidents;
    try {
      ({ incidents } = JSON.parse(body));
    } catch {
      throw new Error(`contract check: /incidents is not JSON: ${tail(body)}`);
    }

    if (!Array.isArray(incidents)) throw new Error("contract check: /incidents has no incidents array");

    const expected = INCIDENT_FIELDS.join(",");
    const bad = incidents.find((i) => Object.keys(i ?? {}).sort().join(",") !== expected);

    if (bad !== undefined) {
      throw new Error(`contract check: incident fields ${Object.keys(bad ?? {}).sort().join(",")} differ from ${expected}`);
    }
  }

  async function commit({ issue, verdict }, paths) {
    await git(["add", "-A", "--", ...paths]);

    const subject = `#${issue.n} ${verdict.verb}: ${issue.title}`;
    const body = `Files: ${paths.join(", ")}\nLive check: ${verdict.liveCheck.describe}`;

    await git(["commit", "-m", subject, "-m", body]);
  }

  async function savePatch({ issue, attempt }, paths, reason) {
    await git(["add", "-A", "--", ...paths]);
    const { stdout: patch } = await git(["diff", "--cached", "--binary", "--", ...paths]);

    const dir = join(repo, ATTEMPTS_DIR);
    const name = `${issue.n}-${attempt}`;
    const note = `# Issue #${issue.n}, attempt ${attempt}\n\nFailed: ${reason}\n\nChanged: ${paths.join(", ")}\n`;

    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${name}.patch`), patch, "utf8");
    await writeFile(join(dir, `${name}.md`), note, "utf8");
  }

  async function discard(paths) {
    await git(["restore", "--source=HEAD", "--staged", "--worktree", "--", ...paths]);
  }

  async function git(args) {
    const result = await sh("git", args);

    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${tail(result.stderr)}`);

    return result;
  }

  async function fail(attemptInfo, paths, deployStarted, reason) {
    try {
      if (paths.length > 0) {
        await savePatch(attemptInfo, paths, reason);
        await discard(paths);
      }
    } catch (err) {
      return { live: false, reason: `${reason}\ncleanup failed: ${err.message}` };
    }

    if (!deployStarted) return { live: false, reason };

    try {
      await deploy();
      return { live: false, reason: `${reason}\nredeployed HEAD` };
    } catch (err) {
      return { live: false, reason: `${reason}\nredeploy of HEAD failed, production may run the failed change: ${err.message}` };
    }
  }

  return async function deliver({ issue, verdict, attempt }) {
    let paths = [];
    let deployStarted = false;

    try {
      paths = await changedPaths();

      // Nothing to build, e.g. a restart after the commit but before the ship line: prove it live, change nothing.
      if (paths.length === 0) {
        await runLiveCheck(verdict.liveCheck, false);
        return outcome(verdict, "no change to deliver, live check passed");
      }

      checkScope(paths);

      await runTests();

      if (paths.some((p) => p.startsWith("src/"))) {
        deployStarted = true;
        await deploy();
      }

      await runLiveCheck(verdict.liveCheck, paths.includes(CONTRACT));
      await commit({ issue, verdict }, paths);
    } catch (err) {
      return fail({ issue, attempt }, paths, deployStarted, err.message);
    }

    return outcome(verdict, "tests passed, live check passed, committed");
  };
}

// A waiting change is deployed and checked but held back, so it is never live (AGENTS.md).
function outcome(verdict, reason) {
  if (verdict.verb === "waiting") {
    return { live: false, reason: `waiting: ${reason}; held back until its condition is met` };
  }

  return { live: true, reason };
}

/** `git status --porcelain=v1 -z`: "XY path\0", renames and copies add "\0origPath". Returns current paths. */
function parsePorcelainZ(stdout) {
  const entries = stdout.split("\0").filter(Boolean);
  const paths = [];

  for (let i = 0; i < entries.length; i++) {
    const status = entries[i].slice(0, 2);
    paths.push(entries[i].slice(3));

    if (status[0] === "R" || status[0] === "C") paths.push(entries[++i]); // the source path changed too
  }

  return paths;
}

function tail(text) {
  return text.length > TAIL ? `…${text.slice(-TAIL)}` : text;
}

/**
 * Runs a command without a shell. Resolves `{ code, stdout, stderr }` whatever the exit code;
 * rejects when the command cannot start or runs past `timeoutMs` (spawn kills it through the signal).
 */
function runCommand(cmd, args, { cwd, timeoutMs = TEST_TIMEOUT_MS } = {}) {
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

    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
